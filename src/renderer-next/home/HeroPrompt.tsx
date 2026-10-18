// Home hero prompt (§5.3): search and create in one field. Enter creates a project from the idea
// (format chip, Plan / Do), typing shows «Создать проект: “…”» plus matching projects with the
// reason, a pasted YouTube / t.me link turns into a reference chip and the action becomes
// «Изучить и начать». What is typed here goes to Claude, so focus is lilac (§4.2).
import { useEffect, useId, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react";
import { fmt, useI18n } from "../i18n";
import { Icon } from "../icons";
import { Button, Chip, IconButton, MenuButton, Segmented, SendButton, Shortcut, WaitElapsed, cx, type MenuEntry } from "../ui";
import { mediaUrl, pickMedia } from "./api";
import { findReferences, formatSpec, FORMATS, stripReferences } from "./formats";
import { hm } from "./messages";
import { FormatGlyph } from "./Poster";
import { matchProject } from "./ProjectGrid";
import type { AgentMode, FormatId, ProjectCard, ReferenceLink, WorkKind } from "./types";

export interface PromptSubmit {
  prompt: string;
  references: ReferenceLink[];
  files: string[];
  format: FormatId;
  agentMode: AgentMode;
  /** «Быстрый | Про» (ВЗ.5): Fast makes two drafts the creator picks from; Pro is the editor. */
  work: WorkKind;
}

export interface HeroPromptProps {
  projects: readonly ProjectCard[];
  defaultFormat: FormatId;
  busy?: boolean;
  /** resolve true when the project was created: the field clears */
  onSubmit: (p: PromptSubmit) => void | Promise<boolean>;
  onOpenProject: (p: ProjectCard) => void;
  onDictate?: () => void;
  /** imperative focus hook: Home calls it for "/" and the top-bar search */
  focusRef?: { current: (() => void) | null };
  /** fill the field from outside (suggestion chips) */
  fill?: { text: string; seq: number } | null;
  /** «Быстрый | Про» to start with (the onboarding answer); default «Про» */
  defaultWork?: WorkKind;
}

const MAX_MATCHES = 4;

export function HeroPrompt({ projects, defaultFormat, busy, onSubmit, onOpenProject, onDictate, focusRef, fill, defaultWork = "pro" }: HeroPromptProps) {
  const { t, lang } = useI18n();
  const tm = hm.useT();
  const [text, setText] = useState("");
  const [refs, setRefs] = useState<ReferenceLink[]>([]);
  const [files, setFiles] = useState<string[]>([]);
  const [format, setFormat] = useState<FormatId>(defaultFormat);
  const [mode, setMode] = useState<AgentMode>("plan");
  const [work, setWork] = useState<WorkKind>(defaultWork);
  const [focused, setFocused] = useState(false);
  const [active, setActive] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  const area = useRef<HTMLTextAreaElement | null>(null);
  const listId = useId();

  useEffect(() => setFormat(defaultFormat), [defaultFormat]);
  useEffect(() => {
    if (focusRef) focusRef.current = () => area.current?.focus();
  }, [focusRef]);
  useEffect(() => {
    if (!fill) return;
    setText(fill.text);
    setDismissed(true);
    requestAnimationFrame(() => {
      const el = area.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    });
  }, [fill]);

  const q = text.trim();
  const matches = useMemo(() => {
    if (q.length < 2) return [];
    const out: { p: ProjectCard; why: string }[] = [];
    for (const p of projects) {
      const m = matchProject(p, q);
      if (!m) continue;
      out.push({ p, why: m.field === "name" ? tm("prompt.why.name") : tm("prompt.why.brief", { s: m.excerpt ?? "" }) });
      if (out.length >= MAX_MATCHES) break;
    }
    return out;
  }, [q, projects, tm]);
  const hasRefs = refs.length > 0;
  const canSubmit = !busy && (q.length > 0 || hasRefs || files.length > 0);
  const showDrop = focused && !dismissed && (q.length >= 2 || hasRefs);
  const rows = showDrop ? 1 + matches.length : 0;

  const submit = () => {
    if (!canSubmit) return;
    const extra = findReferences(text);
    const all = [...refs, ...extra.filter((r) => !refs.some((x) => x.url === r.url))];
    const r = onSubmit({ prompt: extra.length ? stripReferences(text) : q, references: all, files, format, agentMode: mode, work });
    void Promise.resolve(r).then((ok) => {
      if (!ok) return;
      setText("");
      setRefs([]);
      setFiles([]);
      setDismissed(true);
    });
  };

  const choose = (i: number) => {
    if (i <= 0) submit();
    else {
      const m = matches[i - 1];
      if (m) onOpenProject(m.p);
    }
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      choose(showDrop ? active : 0);
    } else if (e.key === "ArrowDown" && showDrop) {
      e.preventDefault();
      setActive((a) => (a + 1) % rows);
    } else if (e.key === "ArrowUp" && showDrop) {
      e.preventDefault();
      setActive((a) => (a - 1 + rows) % rows);
    } else if (e.key === "Escape") {
      if (showDrop) {
        e.preventDefault();
        e.stopPropagation();
        setDismissed(true);
      } else if (text) {
        e.preventDefault();
        setText("");
      } else area.current?.blur();
    }
  };

  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = e.clipboardData.getData("text");
    const found = findReferences(pasted);
    if (!found.length) return;
    e.preventDefault();
    const rest = stripReferences(pasted);
    const el = e.currentTarget;
    const next = el.value.slice(0, el.selectionStart) + rest + el.value.slice(el.selectionEnd);
    setText(next);
    setRefs((r) => [...r, ...found.filter((f) => !r.some((x) => x.url === f.url))].slice(0, 5));
    setDismissed(false);
    setFocused(true);
  };

  const formatItems: MenuEntry[] = FORMATS.map((f) => ({
    id: f.id,
    label: f.id,
    textValue: f.id,
    hint: t(f.platforms),
    checked: f.id === format,
    onSelect: () => setFormat(f.id),
  }));

  return (
    <div className="gh-prompt-wrap">
      <div className="gh-prompt" data-busy={busy || undefined} data-open={showDrop || undefined}>
        {(hasRefs || files.length > 0) && (
          <div className="gh-prompt-chips">
            {refs.map((r) => (
              <span key={r.url} className="gh-ref" title={r.url}>
                <Icon name={r.kind === "telegram" ? "telegram" : "youtube"} size={14} />
                <span>{r.kind === "youtube-video" ? tm("prompt.refVideo", { name: r.handle }) : tm("prompt.refChannel", { name: r.handle })}</span>
                <span className="gh-ref-study">
                  <Icon name="dossier" size={12} />
                  {t("ref.study")}
                </span>
                <button type="button" className="gh-ref-x" aria-label={tm("prompt.remove")} onClick={() => setRefs((x) => x.filter((y) => y.url !== r.url))}>
                  <Icon name="close" size={12} />
                </button>
              </span>
            ))}
            {files.length > 0 && (
              <Chip kind="scope" icon="attach" onRemove={() => setFiles([])} removeLabel={tm("prompt.remove")}>
                {tm("prompt.files", { n: files.length })}
              </Chip>
            )}
          </div>
        )}
        <textarea
          ref={area}
          className="gh-prompt-input"
          rows={1}
          value={text}
          placeholder={t("home.prompt.ph")}
          aria-label={tm("prompt.label")}
          role="combobox"
          aria-expanded={showDrop}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={showDrop ? `${listId}-${active}` : undefined}
          onChange={(e) => {
            setText(e.target.value);
            setActive(0);
            setDismissed(false);
            // typing implies focus (focus events are not delivered while the window is unfocused)
            setFocused(true);
          }}
          onKeyDown={onKey}
          onPaste={onPaste}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
        />
        <div className="gh-prompt-bar">
          <IconButton
            icon="plus"
            label={tm("prompt.attach")}
            onClick={async () => {
              const picked = await pickMedia();
              if (picked.length) setFiles((f) => [...f, ...picked.filter((p) => !f.includes(p))]);
            }}
          />
          {onDictate && <IconButton icon="mic" label={tm("prompt.dictate")} onClick={onDictate} />}
          <span className="gh-prompt-spacer" />
          {/* «Быстрый | Про» next to the format chip (note 27 §2.3, ВЗ.5): a property of the new project */}
          <Segmented
            className="gh-workseg"
            label={tm("prompt.work")}
            value={work}
            onChange={setWork}
            options={[
              { value: "fast", label: tm("prompt.work.fast"), title: tm("prompt.work.fastHint") },
              { value: "pro", label: tm("prompt.work.pro"), title: tm("prompt.work.proHint") },
            ]}
          />
          <MenuButton items={formatItems} label={tm("prompt.format")} align="end">
            <button type="button" className="gh-fmtchip" aria-label={`${tm("prompt.format")}: ${format}`}>
              <FormatGlyph format={format} box={14} />
              <span>{format}</span>
              <Icon name="chevronDown" size={14} />
            </button>
          </MenuButton>
          {/* «Сначала план» (note 27 §2.2, U4): a chip in the prompt, on by default for a new project */}
          {work === "pro" && (
            <Chip kind="filter" pressed={mode === "plan"} icon="plan" className="gh-modeseg" data-plan-first="" title={mode === "plan" ? tm("prompt.mode.planHint") : tm("prompt.mode.doHint")} onClick={() => setMode(mode === "plan" ? "do" : "plan")}>
              {t("brain.mode.planFirst")}
            </Chip>
          )}
          {hasRefs ? (
            <Button variant="primary" size="m" className="gh-study-btn" iconEnd="arrowUp" disabled={!canSubmit} loading={busy} onMouseDown={(e) => e.preventDefault()} onClick={submit}>
              {tm("prompt.study")}
            </Button>
          ) : (
            <SendButton label={tm("prompt.send")} disabled={!canSubmit} onMouseDown={(e) => e.preventDefault()} onClick={submit} />
          )}
        </div>
        {busy && <span className="gh-prompt-slit" aria-hidden="true" />}
        <WaitElapsed active={!!busy} corner />
      </div>

      {showDrop && (
        <div className="gh-drop" id={listId} role="listbox" aria-label={tm("prompt.label")} onMouseDown={(e) => e.preventDefault()}>
          <div
            id={`${listId}-0`}
            role="option"
            aria-selected={active === 0}
            className={cx("gh-drop-row", "gh-drop-create")}
            data-active={active === 0 || undefined}
            onMouseEnter={() => setActive(0)}
            onClick={() => choose(0)}
          >
            <span className="gh-drop-icon" data-agent="">
              <Icon name={hasRefs ? "dossier" : "plus"} size={16} />
            </span>
            <span className="gh-drop-text">
              <b>{hasRefs ? tm("prompt.studyRow") : t("home.create", { q: ellipsize(stripReferences(q) || q, 64) })}</b>
              <small>
                {hasRefs ? tm("prompt.studyRow.sub") : `${format} · ${t(formatSpec(format).platforms)}${mode === "plan" ? ` · ${t("brain.mode.planFirst")}` : ""}`}
              </small>
            </span>
            <span className="gh-drop-kbd">
              <Shortcut combo="Enter" />
            </span>
          </div>
          {matches.length > 0 && <div className="gh-drop-group">{tm("prompt.matches")}</div>}
          {matches.map((m, i) => (
            <div
              key={m.p.path}
              id={`${listId}-${i + 1}`}
              role="option"
              aria-selected={active === i + 1}
              className="gh-drop-row"
              data-active={active === i + 1 || undefined}
              onMouseEnter={() => setActive(i + 1)}
              onClick={() => choose(i + 1)}
            >
              <span className="gh-drop-thumb">{m.p.thumb ? <img src={mediaUrl(m.p.thumb, m.p.modifiedAt)} alt="" /> : <Icon name="film" size={14} />}</span>
              <span className="gh-drop-text">
                <b>{m.p.name}</b>
                <small>
                  {fmt.formatRelative(lang, Math.max(m.p.openedAt ?? 0, m.p.modifiedAt))} · {m.why}
                </small>
              </span>
              <span className="gh-drop-hint">{t("common.open")}</span>
            </div>
          ))}
          <div className="gh-drop-foot">
            <span>
              <Shortcut combo="Enter" /> {tm("prompt.enter")}
            </span>
            <span>
              <Shortcut combo="Shift+Enter" /> {tm("prompt.newline")}
            </span>
            <span>
              <Shortcut combo="Up" />
              <Shortcut combo="Down" />
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

function ellipsize(s: string, n: number): string {
  const one = s.replace(/\s+/g, " ");
  return one.length > n ? one.slice(0, n - 1).trimEnd() + "…" : one;
}
