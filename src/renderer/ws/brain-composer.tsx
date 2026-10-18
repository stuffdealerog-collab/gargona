// The Brain composer (DESIGN §4.11): r16 field with lilac focus (what is typed goes to Claude),
// scope chips («Выделено: 2 клипа ✕», «Кадр 0:12 ✕», attached files, a skill, queued messages),
// + attach · @ mention · / skills, the model / effort / access picker, ↑ send or ■ stop with the
// «Esc — остановить» hint. Enter sends, Shift+Enter adds a line, ↑ in an empty field edits the last
// message, Ctrl+Enter runs a waiting plan. The root keeps the .composer class (other panels focus
// `.composer textarea`, App's Esc chain checks `.closest(".composer")`).
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type KeyboardEvent } from "react";
import { Button, Chip, Icon, IconButton, Kbd, Menu, MenuButton, SendButton, WaitElapsed, toast, useLang, type IconName, type MenuEntry } from "../../renderer-next";
import { brainSend, brainStop, brainUnqueue, getBrain, useBrain, type ModelInfo } from "../brain";
import { getState, projectDuration, rpc, setPrefs, useStore } from "../store";
import { bm } from "./brain.messages";
import { clock, seconds, skillName, tr } from "./brain-steps";

export const SKILLS = ["director", "motion-design", "editing-craft", "sound", "references"] as const;
export type SkillTopic = (typeof SKILLS)[number];
const SKILL_HINT: Record<SkillTopic, string> = { director: "skill.director.hint", "motion-design": "skill.motion.hint", "editing-craft": "skill.editing.hint", sound: "skill.sound.hint", references: "skill.references.hint" };
export const skillHint = (t: SkillTopic) => tr(bm, SKILL_HINT[t]);

interface Mention {
  kind: "clip" | "media" | "time" | "selection" | "shot" | "reference";
  id?: string;
  name: string;
  time?: number;
}

/** Height of one composer line and the 8-line cap (§4.11). */
const LINE = 22;
const MAX_LINES = 8;

export interface ComposerProps {
  /** a plan is waiting for «Запустить»: Ctrl+Enter in an empty field runs it */
  onRunPlan?: (() => void) | null;
  /** open the Claude connection sheet (when Claude Code is not set up) */
  onSetup: () => void;
}

export function Composer({ onRunPlan, onSetup }: ComposerProps) {
  const lang = useLang();
  const running = useBrain((s) => s.running);
  const sending = useBrain((s) => s.sending);
  const cliPath = useBrain((s) => s.cliPath);
  const checked = useBrain((s) => s.checked);
  const queue = useBrain((s) => s.queue);
  const selection = useStore((s) => s.selection);
  const playhead = useStore((s) => s.playhead);
  const project = useStore((s) => s.project);
  const composerDraft = useStore((s) => s.composerDraft);
  const [draft, setDraft] = useState("");
  const [include, setInclude] = useState({ selection: true, playhead: true });
  const [files, setFiles] = useState<{ mediaId: string; name: string }[]>([]);
  const [skill, setSkill] = useState<SkillTopic | null>(null);
  const [mentions, setMentions] = useState<Mention[]>([]);
  const [focused, setFocused] = useState(false);
  const [importing, setImporting] = useState(false);
  const [menu, setMenu] = useState<"mention" | "skills" | null>(null);
  const [phIndex, setPhIndex] = useState(0);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const atRef = useRef<HTMLButtonElement>(null);
  const slashRef = useRef<HTMLButtonElement>(null);
  const trigger = useRef<{ char: "@" | "/"; pos: number } | null>(null);
  const caret = useRef(0);
  const sendingRef = useRef(false);

  // Text pushed in from elsewhere (Create menu, Board, notes): fill and focus.
  useEffect(() => {
    if (!composerDraft) return;
    setDraft(composerDraft.text);
    requestAnimationFrame(() => {
      const ta = taRef.current;
      ta?.focus();
      ta?.setSelectionRange(ta.value.length, ta.value.length);
    });
  }, [composerDraft?.nonce]); // eslint-disable-line react-hooks/exhaustive-deps

  // The field grows with its text up to 8 lines, without a layout jump.
  useLayoutEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    // An empty field is one line tall whatever the placeholder says (no jump when it rotates).
    if (!draft) return;
    ta.style.height = `${Math.min(ta.scrollHeight, MAX_LINES * LINE + 20)}px`;
  }, [draft]);

  const hasClips = !!project && project.tracks.some((t) => t.clips.length > 0);
  const duration = project ? projectDuration(project) : 0;
  const examples = useMemo(
    () => (hasClips ? [bm.t("empty.p3"), bm.t("empty.p1"), bm.t("empty.p4"), bm.t("empty.p2")] : [bm.t("empty.q1"), bm.t("empty.q3"), bm.t("empty.q2")]),
    [hasClips, lang], // eslint-disable-line react-hooks/exhaustive-deps
  );
  // While empty and unfocused, the placeholder shows one real example; it changes only when the field is
  // left again (a blur), never on a timer: at rest nothing moves (note 27 Х3).
  const rotating = !focused && !draft && !running && !!cliPath;
  const wasFocused = useRef(focused);
  useEffect(() => {
    if (wasFocused.current && !focused) setPhIndex((i) => i + 1);
    wasFocused.current = focused;
  }, [focused]);
  const base = !cliPath && checked ? bm.t("c.phSetup") : running ? bm.t("c.phRunning") : hasClips ? bm.t("c.ph") : bm.t("c.phEmpty");
  const placeholder = rotating && phIndex % (examples.length + 1) !== 0 ? `${examples[(phIndex % (examples.length + 1)) - 1]}…` : base;

  const reset = () => {
    setInclude({ selection: true, playhead: true });
    setFiles([]);
    setSkill(null);
    setMentions([]);
  };

  const submit = async () => {
    const p = draft.trim();
    if (!p || sendingRef.current) return;
    if (!running && sending) return;
    sendingRef.current = true;
    const extra: Record<string, any> = {};
    if (files.length) extra.attachments = files.map((f) => ({ mediaId: f.mediaId, name: f.name }));
    const used = mentions.filter((m) => p.includes(`@${m.name}`));
    if (used.length) extra.mentions = used;
    if (skill) extra.skill = { topic: skill, rule: `Read gargona_guide("${skill}") and follow it for this request.` };
    const chips = [...files.map((f) => f.name), ...(skill ? [bm.t("skill.chip", { name: skillName(skill) })] : [])];
    setDraft("");
    try {
      const r = await brainSend(p, { include, extra: Object.keys(extra).length ? extra : undefined, chips });
      if (r.queued) toast({ text: bm.t("queued"), tone: "agent", icon: "clock" });
    } finally {
      sendingRef.current = false;
      reset();
    }
  };

  const insert = (text: string) => {
    const ta = taRef.current;
    let v = draft;
    let at = Math.min(caret.current, v.length);
    const tg = trigger.current;
    if (tg && v[tg.pos - 1] === tg.char) {
      v = v.slice(0, tg.pos - 1) + v.slice(tg.pos);
      at = tg.pos - 1;
    }
    trigger.current = null;
    const before = v.slice(0, at);
    const pad = before && !/\s$/.test(before) ? " " : "";
    const next = `${before}${pad}${text} ${v.slice(at)}`;
    setDraft(next);
    const pos = before.length + pad.length + text.length + 1;
    requestAnimationFrame(() => {
      ta?.focus();
      ta?.setSelectionRange(pos, pos);
    });
  };

  const onChange = (e: ChangeEvent<HTMLTextAreaElement>) => {
    const v = e.target.value;
    const pos = e.target.selectionStart ?? v.length;
    caret.current = pos;
    if (v.length === draft.length + 1) {
      const ch = v[pos - 1];
      if (ch === "@" && (pos === 1 || /\s/.test(v[pos - 2] || ""))) {
        trigger.current = { char: "@", pos };
        setMenu("mention");
      } else if (ch === "/" && v.trim() === "/") {
        trigger.current = { char: "/", pos };
        setMenu("skills");
      }
    }
    setDraft(v);
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    // Ctrl+Enter only, never Ctrl+Shift+Enter (note 27 §2.4: that chord stays free; both spend credits)
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && !draft.trim() && onRunPlan) {
      e.preventDefault();
      onRunPlan();
      return;
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void submit();
      return;
    }
    if (e.key === "ArrowUp" && !draft && !e.shiftKey) {
      // ↑ in an empty composer brings the last request back for editing.
      const last = [...getBrain().messages].reverse().find((m) => m.role === "user" && m.text && !m.auto);
      if (last?.text) {
        e.preventDefault();
        setDraft(last.text);
        requestAnimationFrame(() => taRef.current?.setSelectionRange(last.text!.length, last.text!.length));
      }
    }
  };

  const attach = async () => {
    const paths = await window.gargona.dialog.openMedia().catch(() => [] as string[]);
    if (!paths?.length) return;
    setImporting(true);
    try {
      const added = await rpc<{ id: string; name: string }[]>("media.import", { paths });
      if (added?.length) {
        setFiles((f) => [...f, ...added.filter((a) => !f.some((x) => x.mediaId === a.id)).map((a) => ({ mediaId: a.id, name: a.name }))]);
        toast({ text: bm.t("c.attached", { n: added.length }), tone: "ok" });
      }
    } finally {
      setImporting(false);
      taRef.current?.focus();
    }
  };

  // ── @ mentions: the frame under the playhead, the selection, clips and media by name ──
  const mentionItems: MenuEntry[] = useMemo(() => {
    const out: MenuEntry[] = [];
    const add = (m: Mention, icon: IconName, hint?: string) =>
      out.push({
        id: `${m.kind}:${m.id ?? m.name}`,
        label: m.kind === "time" ? bm.t("c.mentionPlayhead", { time: m.name }) : m.kind === "selection" ? bm.t("c.mentionSelection") : m.name,
        textValue: m.name,
        icon,
        hint,
        onSelect: () => {
          setMentions((list) => (list.some((x) => x.kind === m.kind && x.id === m.id && x.name === m.name) ? list : [...list, m]));
          insert(`@${m.name}`);
        },
      });
    if (!project) return [{ id: "none", label: bm.t("c.mentionNone"), disabled: true }];
    out.push({ type: "group", label: bm.t("c.mentionGroupNow") });
    add({ kind: "time", name: clock(playhead), time: playhead }, "gaze");
    if (selection.length) add({ kind: "selection", name: bm.t("c.mentionSelection") }, "cursor", String(selection.length));
    const clips = project.tracks.flatMap((t) => t.clips.map((c) => ({ c, t }))).sort((a, b) => a.c.start - b.c.start);
    const seen = new Set<string>();
    const uniq = clips.filter(({ c }) => (seen.has(c.name) ? false : (seen.add(c.name), true))).slice(0, 10);
    if (uniq.length) {
      out.push({ type: "group", label: bm.t("c.mentionGroupClips") });
      for (const { c, t } of uniq) add({ kind: "clip", id: c.id, name: c.name }, t.kind === "audio" ? "trackAudio" : t.kind === "text" ? "trackText" : "trackVideo", clock(c.start));
    }
    const media = project.media.filter((m) => !seen.has(m.name)).slice(0, 8);
    if (media.length) {
      out.push({ type: "group", label: bm.t("c.mentionGroupMedia") });
      for (const m of media) add({ kind: "media", id: m.id, name: m.name }, m.kind === "motion" ? "headMotion" : m.kind === "image" ? "image" : m.hasVideo ? "film" : "music");
    }
    const shots = (project.storyboard?.shots || []).filter((s) => s.title).slice(0, 8);
    if (shots.length) {
      out.push({ type: "group", label: bm.t("c.mentionGroupShots") });
      for (const s of shots) add({ kind: "shot", id: s.id, name: s.title }, "storyboard", seconds(s.duration));
    }
    const refs = (project.references || [])
      .map((r) => ({ id: r.id, name: r.title || (r.path ? r.path.split(/[\\/]/).pop() : "") || (r.url ? r.url.replace(/^https?:\/\/(www\.)?/, "").slice(0, 40) : "") || (r.text || "").slice(0, 40) }))
      .filter((r) => r.name)
      .slice(0, 6);
    if (refs.length) {
      out.push({ type: "group", label: bm.t("c.mentionGroupRefs") });
      for (const r of refs) add({ kind: "reference", id: r.id, name: r.name }, "references");
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, selection, menu === "mention" ? playhead : 0, lang, draft]);

  const skillItems: MenuEntry[] = SKILLS.map((topic) => ({
    id: topic,
    label: skillName(topic),
    textValue: skillName(topic),
    icon: "learn",
    hint: skillHint(topic),
    checked: skill === topic,
    onSelect: () => {
      const tg = trigger.current;
      if (tg && draft[tg.pos - 1] === "/") setDraft(draft.slice(0, tg.pos - 1) + draft.slice(tg.pos));
      trigger.current = null;
      setSkill(topic);
      requestAnimationFrame(() => taRef.current?.focus());
    },
  }));

  const showFrame = include.playhead && duration > 0;
  const showSel = include.selection && selection.length > 0;
  const chips = showFrame || showSel || files.length > 0 || !!skill || queue.length > 0;
  const canSend = !!draft.trim() && !(sending && !running);

  return (
    <div className="composer gb-composer" data-running={running || undefined} data-focus={focused || undefined}>
      {chips && (
        <div className="gb-chips">
          {showSel && (
            <Chip kind="scope" icon="cursor" onRemove={() => setInclude({ ...include, selection: false })} removeLabel={bm.t("c.selX")}>
              {bm.t("c.sel", { n: selection.length })}
            </Chip>
          )}
          {showFrame && (
            <Chip kind="scope" icon="gaze" onRemove={() => setInclude({ ...include, playhead: false })} removeLabel={bm.t("c.frameX")}>
              {bm.t("c.frame", { time: clock(playhead) })}
            </Chip>
          )}
          {files.map((f) => (
            <Chip key={f.mediaId} kind="scope" icon="attach" onRemove={() => setFiles(files.filter((x) => x.mediaId !== f.mediaId))} removeLabel={bm.t("c.fileX")}>
              {f.name}
            </Chip>
          ))}
          {skill && (
            <Chip kind="scope" icon="learn" className="gb-chip-skill" onRemove={() => setSkill(null)} removeLabel={bm.t("c.skillX")}>
              {bm.t("skill.chip", { name: skillName(skill) })}
            </Chip>
          )}
          {queue.map((q) => (
            <span key={q.id} title={q.text} className="gb-chip-wrap">
              <Chip kind="scope" icon="clock" className="gb-chip-queued" onRemove={() => brainUnqueue(q.id)} removeLabel={bm.t("c.queuedX")}>
                {bm.t("c.queued", { text: q.text.length > 40 ? `${q.text.slice(0, 40)}…` : q.text })}
              </Chip>
            </span>
          ))}
        </div>
      )}
      <div className="gb-field">
        {/* The visible placeholder: Chromium cannot ellipsize a textarea's own, so long examples would be
            cut mid-word. The attribute stays for screen readers (and is drawn transparent). */}
        {!draft && (
          <span key={placeholder} className="gb-ph" aria-hidden="true">
            {placeholder}
          </span>
        )}
        <textarea
          ref={taRef}
          className="gb-input"
          value={draft}
          onChange={onChange}
          onKeyDown={onKey}
          onSelect={(e) => (caret.current = e.currentTarget.selectionStart ?? 0)}
          onFocus={() => {
            setFocused(true);
            // Start the Claude Code process while the creator types: the first answer comes ~5 s sooner.
            if (!cliPath || running) return;
            const p = getState().prefs as any;
            window.gargona.brain.warm?.({ model: p.model ?? "", effort: p.effort ?? "", autonomy: p.autonomy ?? "studio", skills: p.claudeSkills === true }).catch(() => {});
          }}
          onBlur={() => setFocused(false)}
          placeholder={placeholder}
          rows={1}
          aria-label={bm.t("c.label")}
          spellCheck
        />
      </div>
      <div className="gb-bar composer-row">
        <IconButton icon="plus" label={bm.t("c.attach")} disabled={!project || importing} onClick={() => void attach()} />
        <IconButton
          ref={atRef}
          icon="at"
          label={bm.t("c.mention")}
          aria-haspopup="menu"
          aria-expanded={menu === "mention"}
          onClick={() => {
            caret.current = taRef.current?.selectionStart ?? draft.length;
            trigger.current = null;
            setMenu(menu === "mention" ? null : "mention");
          }}
        />
        <IconButton
          ref={slashRef}
          icon="slash"
          label={bm.t("c.skills")}
          pressed={!!skill}
          aria-haspopup="menu"
          aria-expanded={menu === "skills"}
          onClick={() => {
            trigger.current = null;
            setMenu(menu === "skills" ? null : "skills");
          }}
        />
        <span className="gb-bar-spacer" />
        {running && (
          <span className="gb-esc" aria-hidden="true">
            <Kbd>Esc</Kbd>
            <span className="gb-esc-word">{bm.t("c.escHint")}</span>
          </span>
        )}
        {cliPath && <ModelPicker />}
        {running && draft.trim() && <IconButton icon="clock" label={bm.t("c.queue")} className="gb-queue-btn" onClick={() => void submit()} />}
        {running ? (
          <SendButton running label={bm.t("c.stop")} className="gb-send" data-stop="" onClick={() => void brainStop()} />
        ) : cliPath || !checked ? (
          <SendButton label={bm.t("c.send")} className="gb-send" disabled={!canSend} onMouseDown={(e) => e.preventDefault()} onClick={() => void submit()} />
        ) : (
          <Button size="m" variant="primary" icon="link" onClick={onSetup}>
            {bm.t("c.setup")}
          </Button>
        )}
      </div>
      {importing && <span className="gb-slit" aria-hidden="true" />}
      <WaitElapsed active={!!importing} corner />
      <Menu open={menu === "mention"} onClose={() => setMenu(null)} items={mentionItems} anchor={atRef.current} side="top" label={bm.t("c.mention")} returnFocus={taRef.current} minWidth={240} />
      <Menu open={menu === "skills"} onClose={() => setMenu(null)} items={skillItems} anchor={slashRef.current} side="top" label={bm.t("c.skills")} returnFocus={taRef.current} minWidth={260} />
    </div>
  );
}

/** Model · effort · access in one tidy chip (§4.11 bottom row). */
function ModelPicker() {
  useLang();
  const prefs = useStore((s) => s.prefs);
  const models = useBrain((s) => s.models);
  const list: ModelInfo[] = models.length ? models : [{ value: "", label: bm.t("c.modelDefault"), effort: true, effortLevels: [] }];
  const cur = list.find((m) => m.value === prefs.model);
  const options = cur || !prefs.model ? list : [...list, { value: prefs.model, label: prefs.model, effort: true, effortLevels: [] }];
  // Aliases (always the latest of a family) first; pinned versions in their own group.
  const aliases = options.filter((m) => !/^claude-/.test(m.value));
  const pinned = options.filter((m) => /^claude-/.test(m.value));
  const resolvedName = (m?: ModelInfo) => (m ? list.find((x) => x.value && x.resolved && x.resolved === m.resolved)?.label : undefined);
  const nameOf = (m: ModelInfo) => {
    if (m.value) return m.label;
    const same = resolvedName(m);
    return same ? bm.t("c.modelDefaultIs", { name: same }) : bm.t("c.modelDefault");
  };
  const effortOk = !cur || cur.effort;
  const levels = cur?.effortLevels.length ? cur.effortLevels : ["low", "medium", "high", "xhigh", "max"];
  const effortName = (l: string) => {
    const s = tr(bm, `c.effort.${l}`);
    return s === `c.effort.${l}` ? l : s;
  };
  const short = cur?.value ? cur.label : resolvedName(cur) || "Claude";
  const effort = effortOk && levels.includes(prefs.effort) ? effortName(prefs.effort) : "";
  const items: MenuEntry[] = [
    { type: "group", label: bm.t("c.model") },
    ...aliases.map((m) => ({ id: `m:${m.value || "default"}`, label: nameOf(m), textValue: nameOf(m), checked: prefs.model === m.value, onSelect: () => setPrefs({ model: m.value }) })),
    ...(pinned.length ? [{ type: "group" as const, label: bm.t("c.otherVersions") }, ...pinned.map((m) => ({ id: `m:${m.value}`, label: m.label, checked: prefs.model === m.value, onSelect: () => setPrefs({ model: m.value }) }))] : []),
    ...(effortOk
      ? [
          { type: "separator" as const },
          { type: "group" as const, label: bm.t("c.effort") },
          { id: "e:auto", label: bm.t("c.effortAuto"), checked: !levels.includes(prefs.effort), onSelect: () => setPrefs({ effort: "" }) },
          ...levels.map((l) => ({ id: `e:${l}`, label: effortName(l), checked: prefs.effort === l, onSelect: () => setPrefs({ effort: l as any }) })),
        ]
      : []),
    { type: "separator" },
    { type: "group", label: bm.t("c.access") },
    { id: "a:studio", label: bm.t("c.studio"), checked: prefs.autonomy !== "full", onSelect: () => setPrefs({ autonomy: "studio" }) },
    { id: "a:full", label: bm.t("c.full"), checked: prefs.autonomy === "full", onSelect: () => setPrefs({ autonomy: "full" }) },
    { type: "separator" },
    // The creator's own Claude skills and plugins (off by default): their hooks stay off in this mode.
    { id: "skills", label: bm.t("c.mySkills"), hint: bm.t("c.mySkillsHint"), checked: prefs.claudeSkills === true, onSelect: () => setPrefs({ claudeSkills: prefs.claudeSkills !== true }) },
  ];
  const title = `${bm.t("c.settings")}: ${nameOf(cur || list[0])}${effort ? ` · ${effort}` : ""} · ${prefs.autonomy === "full" ? `${bm.t("c.full")} (${bm.t("c.fullHint")})` : `${bm.t("c.studio")} (${bm.t("c.studioHint")})`}${prefs.claudeSkills === true ? ` · ${bm.t("c.mySkills")}` : ""}`;
  return (
    <MenuButton items={items} label={bm.t("c.settings")} side="top" align="end">
      <button type="button" className="gb-model brain-opts" aria-label={title} title={title} data-full={prefs.autonomy === "full" || undefined}>
        {prefs.autonomy === "full" && <Icon name="unlock" size={14} className="gb-model-full" />}
        <span className="gb-model-name">{short}</span>
        {effort && <span className="gb-model-effort">{effort}</span>}
        <Icon name="chevronsUpDown" size={14} className="gb-model-chev" />
      </button>
    </MenuButton>
  );
}
