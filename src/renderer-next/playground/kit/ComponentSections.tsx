import { useEffect, useRef, useState } from "react";
import { Mark, Ouroboros, SlitEye } from "../../brand";
import { fmt, useI18n, LANG_LABEL, type Lang } from "../../i18n";
import { Icon } from "../../icons";
import { setUiPrefs, useUiPrefs, type ThemePref } from "../../prefs";
import { useResolvedTheme, withThemeReveal } from "../../theme";
import {
  Avatar, Button, Checkbox, Chip, ContextMenu, Count, Dialog, EmptyState, Field, IconButton, Kbd, MenuButton, NumberScrub, Pill, Progress,
  Radio, Segmented, Select, SendButton, Shortcut, Skeleton, Slider, Switch, Tabs, TextArea, TextField, Tooltip, toast, type MenuEntry,
} from "../../ui";
import { poster } from "../mock-media";
import { DEMO } from "./demo";
import { km } from "./messages";
import { Sec, Sub } from "./parts";

type FocusVariant = "primary" | "secondary" | "ghost" | "agent" | "danger" | "link";
const FOCUS_VARIANTS: readonly FocusVariant[] = ["primary", "secondary", "ghost", "agent", "danger", "link"];

/**
 * Every button variant in its focus-visible state, read from the real stylesheet: hidden probes are
 * focused (transitions off), their computed box-shadow is copied onto the specimens. A regression in
 * the :focus-visible rule shows up as «нет кольца» instead of a ring.
 */
function FocusRow() {
  const { t, lang } = useI18n();
  const tk = km.useT();
  const prefs = useUiPrefs();
  const resolved = useResolvedTheme();
  const probes = useRef<(HTMLButtonElement | null)[]>([]);
  const [rings, setRings] = useState<readonly (string | null)[] | "na" | null>(null);
  const label: Record<FocusVariant, string> = {
    primary: t("nav.next"),
    secondary: t("common.edit"),
    ghost: t("nav.back"),
    agent: t("approve.ok"),
    danger: t("common.delete"),
    link: t("heads.how"),
  };
  useEffect(() => {
    let raf = requestAnimationFrame(() => {
      raf = requestAnimationFrame(() => {
        const prev = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        const out: (string | null)[] = [];
        let checked = false;
        for (const p of probes.current) {
          if (!p) {
            out.push(null);
            continue;
          }
          p.focus({ preventScroll: true, focusVisible: true } as FocusOptions);
          const fv = p.matches(":focus-visible");
          checked ||= fv;
          const sh = getComputedStyle(p).boxShadow;
          out.push(sh && sh !== "none" ? sh : "");
          p.blur();
        }
        if (prev && prev !== document.body) prev.focus({ preventScroll: true });
        setRings(checked ? out : "na");
      });
    });
    return () => cancelAnimationFrame(raf);
  }, [resolved.theme, resolved.contrast, prefs.contrast, lang]);
  return (
    <>
      <Sub>{tk("focus.title")}</Sub>
      <p className="kit-focus-note g-caption g-text-3">{tk("focus.note")}</p>
      <div className="kit-row kit-focus-row">
        {FOCUS_VARIANTS.map((v, i) => {
          const ring = rings && rings !== "na" ? rings[i] : null;
          return (
            <span key={v} className="kit-focus-cell">
              <Button variant={v} kbd={v === "primary" || v === "agent" ? "Enter" : undefined} tabIndex={-1} aria-hidden="true" style={ring ? { boxShadow: ring } : undefined}>
                {label[v]}
              </Button>
              <span className="kit-focus-cap">
                {v}
                {rings === "na" ? ` · ${tk("focus.na")}` : ring === "" ? "" : null}
              </span>
              {ring === "" && <Pill tone="danger">{tk("focus.none")}</Pill>}
            </span>
          );
        })}
      </div>
      <div className="kit-focus-probes" aria-hidden="true">
        {FOCUS_VARIANTS.map((v, i) => (
          <Button
            key={v}
            variant={v}
            tabIndex={-1}
            style={{ transition: "none" }}
            ref={(el) => {
              probes.current[i] = el;
            }}
          >
            {label[v]}
          </Button>
        ))}
      </div>
    </>
  );
}

export function ButtonsSection() {
  const { t } = useI18n();
  const [pressed, setPressed] = useState(true);
  const [running, setRunning] = useState(false);
  return (
    <Sec id="buttons" title="Buttons" note="Paper primary — one per surface. Lilac agent buttons only approve or run Claude's work. Danger is never filled. Pressed scales to .98.">
      <Sub>Variants</Sub>
      <div className="kit-row">
        <Button variant="primary" icon="export">{t("export.title")}</Button>
        <Button>{t("common.edit")}</Button>
        <Button variant="ghost">{t("common.cancel")}</Button>
        <Button variant="agent" kbd="Enter">{t("approve.ok")}</Button>
        <Button variant="danger" icon="trash">{t("common.delete")}</Button>
        <Button variant="link">{t("heads.how")}</Button>
      </div>
      <Sub>Sizes · S 24 · M 28 · L 36 · XL 44</Sub>
      <div className="kit-row" data-end="">
        <Button size="s">{t("checkpoint.revert")}</Button>
        <Button size="m" icon="plus">{t("track.add")}</Button>
        <Button size="l" variant="primary" icon="export">{t("export.run")}</Button>
        <Button size="xl" variant="primary" kbd="Enter">{t("nav.next")}</Button>
        <Button size="xl">{t("nav.back")}</Button>
      </div>
      <Sub>States</Sub>
      <div className="kit-row">
        <Button variant="primary" disabled>{t("np.create")}</Button>
        <Button disabled>{t("common.duplicate")}</Button>
        <Button variant="primary" loading>{t("export.run")}</Button>
        <Button variant="agent" loading>{t("plan.run")}</Button>
        <Button variant="primary" kbd="Enter">{t("np.create")}</Button>
        <Button variant="ghost" icon="checkpoint" size="s">{t("checkpoint.revert")}</Button>
      </div>
      <Sub>Icon buttons · 24 · 28 · 36</Sub>
      <div className="kit-row">
        <IconButton icon="cursor" label={t("clip.split")} kbd="V" size="s" />
        <IconButton icon="scissors" label={t("clip.split")} kbd="S" />
        <IconButton icon="magnet" label="Snapping" kbd="Shift+S" pressed={pressed} onClick={() => setPressed((p) => !p)} />
        <IconButton icon="volumeOff" label={t("track.mute")} />
        <IconButton icon="lock" label={t("track.lock")} pressed />
        <IconButton icon="more" label={t("common.more")} />
        <IconButton icon="coil" label="Claude" tone="agent" />
        <IconButton icon="notePin" label={t("note.prompt")} tone="note" kbd="N" />
        <IconButton icon="layoutEdit" label={t("layout.edit")} size="l" kbd="Ctrl+1" />
        <IconButton icon="chat" label={t("tab.brain")} size="l" badge={<Count tone="agent">2</Count>} />
        <span style={{ width: 12 }} />
        <SendButton label={running ? t("agentbar.pause") : "Send"} running={running} onClick={() => setRunning((r) => !r)} />
        <SendButton label="Send" disabled />
      </div>
      <FocusRow />
    </Sec>
  );
}

export function InputsSection() {
  const { t, lang } = useI18n();
  const d = DEMO[lang];
  const [name, setName] = useState(t("np.untitled", { n: 3 }));
  const [q, setQ] = useState("кофе");
  const [hero, setHero] = useState("");
  const [fmtSel, setFmt] = useState<"9x16" | "16x9" | "1x1" | "4x5">("9x16");
  const [scale, setScale] = useState(130);
  const [fade, setFade] = useState(0.6);
  const [vol, setVol] = useState(-3);
  const [mode, setMode] = useState("idea");
  const [slider, setSlider] = useState(64);
  const dec = lang === "en" ? "." : ",";
  return (
    <Sec id="inputs" title="Inputs" note="Fields are --bg-2 with a hairline; focus adds the paper ring. Fields that talk to Claude focus lilac. NumberScrub: drag the label (Shift ×10, Alt ×0.1), ↑/↓, Enter, Esc, double-click resets.">
      <div className="kit-grid" data-cols="2" style={{ gap: 20 }}>
        <div style={{ display: "grid", gap: 16, alignContent: "start" }}>
          <Field label={t("np.name")} htmlFor="kit-name">
            <TextField id="kit-name" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label={t("common.search")}>
            <TextField icon="search" placeholder={t("nav.search.ph")} kbd="Ctrl+K" value={q} onChange={(e) => setQ(e.target.value)} onClear={() => setQ("")} clearLabel={t("common.clear")} />
          </Field>
          <Field label={t("act.key")} htmlFor="kit-key" error={t("act.badkey")}>
            <TextField id="kit-key" size="l" invalid value="GRG-7K2Q-0O1" readOnly aria-describedby="kit-key-err" style={{ fontFamily: "var(--font-mono)" }} />
          </Field>
          <Field label={t("np.format")}>
            <Select
              label={t("np.format")}
              value={fmtSel}
              onChange={setFmt}
              options={[
                { value: "9x16", label: `9:16 · ${t("format.9x16")}`, icon: "aspect916" },
                { value: "16x9", label: `16:9 · ${t("format.16x9")}`, icon: "aspect169" },
                { value: "1x1", label: `1:1 · ${t("format.1x1")}`, icon: "aspect11" },
                { value: "4x5", label: `4:5 · ${t("format.4x5")}`, icon: "aspect45" },
              ]}
            />
          </Field>
        </div>
        <div style={{ display: "grid", gap: 16, alignContent: "start" }}>
          <Field label="Home prompt · agent">
            <TextField size="hero" agent placeholder={t("home.prompt.ph")} value={hero} onChange={(e) => setHero(e.target.value)} end={<SendButton label="Send" disabled={!hero} />} />
          </Field>
          <Field label="Composer · agent">
            <TextArea agent placeholder={t("brain.ph")} defaultValue={d.composer} />
          </Field>
          <div className="g-card" data-dense="" style={{ display: "grid", gap: 2 }}>
            <NumberScrub label={t("field.scale")} value={scale} onChange={setScale} min={1} max={800} defaultValue={100} unit="%" decimal={dec} changedBy={t("inspector.changed", { a: fmt.formatPercent(lang, 100), b: fmt.formatPercent(lang, 130) })} resetLabel={t("common.reset")} />
            <NumberScrub label={t("field.fade")} value={fade} onChange={setFade} min={0} max={10} step={0.1} digits={1} defaultValue={0} unit={t("unit.s")} decimal={dec} resetLabel={t("common.reset")} />
            <NumberScrub label={t("field.volume")} value={vol} onChange={setVol} min={-60} max={12} step={0.5} digits={1} defaultValue={0} unit={t("unit.db")} decimal={dec} resetLabel={t("common.reset")} />
          </div>
        </div>
      </div>
      <Sub>Choices</Sub>
      <div className="kit-grid" data-cols="3">
        <div style={{ display: "grid", gap: 10 }}>
          <Checkbox label={t("np.pickFiles")} defaultChecked />
          <Checkbox label={t("export.check")} />
          <Checkbox label={t("media.generated")} indeterminate />
          <Checkbox label={t("common.soon")} disabled />
        </div>
        <div style={{ display: "grid", gap: 10 }} role="radiogroup" aria-label={t("np.start")}>
          {(["blank", "idea", "ref", "template"] as const).map((m) => (
            <Radio key={m} name="kit-mode" label={t(`mode.${m}`)} checked={mode === m} onChange={() => setMode(m)} />
          ))}
        </div>
        <div style={{ display: "grid", gap: 12, alignContent: "start" }}>
          <Switch label={t("motion.reduce")} />
          <Switch label={t("transparency.reduce")} defaultChecked />
          <Slider label={t("field.opacity")} value={slider} onChange={setSlider} defaultValue={100} format={(v) => fmt.formatPercent(lang, v)} />
          <Slider label={t("field.speed")} value={40} onChange={() => undefined} tone="agent" disabled />
        </div>
      </div>
    </Sec>
  );
}

export function TabsSection() {
  const { t, lang } = useI18n();
  const prefs = useUiPrefs();
  const [tab, setTab] = useState<"brain" | "board" | "transcript" | "heads">("brain");
  const [side, setSide] = useState<"media" | "create">("media");
  const [layout, setLayout] = useState<"edit" | "create" | "review" | "motion">("edit");
  const [bmode, setBmode] = useState<"plan" | "do">("plan");
  const theme = prefs.theme;
  return (
    <Sec id="tabs" title="Tabs and segmented" note="One pill slides between items with clip-path (200 ms, expo-out). Tabs show a lilac dot when Claude needs you, a vermilion one for open notes.">
      <div className="kit-grid" data-cols="2" style={{ gap: 20 }}>
        <div>
          <Sub>Island tabs</Sub>
          <div className="kit-row">
            <Tabs
              label="Claude island"
              value={tab}
              onChange={setTab}
              items={[
                { value: "brain", label: t("tab.brain"), dot: "agent" },
                { value: "board", label: t("tab.board") },
                { value: "transcript", label: t("tab.transcript"), dot: "note" },
                { value: "heads", label: t("tab.heads"), count: <Count>6</Count> },
              ]}
            />
          </div>
          <div className="kit-row" style={{ marginTop: 10 }}>
            <Tabs label="Side island" value={side} onChange={setSide} items={[{ value: "media", label: t("tab.media") }, { value: "create", label: t("tab.create") }]} />
          </div>
          <Sub>Brain mode · 24</Sub>
          <Segmented label={t("brain.mode.plan")} value={bmode} onChange={setBmode} options={[{ value: "plan", label: t("brain.mode.plan") }, { value: "do", label: t("brain.mode.do") }]} />
        </div>
        <div>
          <Sub>Layout switcher · 32 · Ctrl+1…4</Sub>
          <Segmented
            size="m"
            label="Layout"
            value={layout}
            onChange={setLayout}
            options={[
              { value: "edit", label: t("layout.edit"), icon: "layoutEdit" },
              { value: "create", label: t("layout.create"), icon: "layoutCreate" },
              { value: "review", label: t("layout.review"), icon: "layoutReview" },
              { value: "motion", label: t("layout.motion"), icon: "layoutMotion" },
            ]}
          />
          <Sub>Onboarding · 40 · language and theme (live)</Sub>
          <div style={{ display: "grid", gap: 10, justifyItems: "start" }}>
            <Segmented
              size="l"
              label={t("settings.language")}
              value={lang}
              onChange={(v: Lang) => setUiPrefs({ lang: v })}
              options={(["ru", "uz", "en"] as const).map((l) => ({ value: l, label: LANG_LABEL[l] }))}
            />
            <Segmented
              size="l"
              label={t("settings.theme")}
              value={theme}
              onChange={(v: ThemePref, at) => withThemeReveal(() => setUiPrefs({ theme: v }), at)}
              options={[
                { value: "dark", label: t("theme.dark"), icon: "moon" },
                { value: "light", label: t("theme.light"), icon: "sun" },
                { value: "system", label: t("theme.system"), icon: "monitor" },
              ]}
            />
          </div>
        </div>
      </div>
    </Sec>
  );
}

export function CardsSection() {
  const { t, lang } = useI18n();
  const d = DEMO[lang];
  const [sel, setSel] = useState(1);
  const tiles = [
    { seed: 4, dur: 12.3, icon: "trackVideo" as const, subject: "portrait" as const },
    { seed: 9, dur: 4, icon: "trackImage" as const, coil: true, subject: "landscape" as const },
    { seed: 15, dur: 31, icon: "trackVideo" as const, progress: 0.42, subject: "product" as const },
    { seed: 22, dur: 3.5, icon: "trackMotion" as const, subject: "landscape" as const },
  ];
  return (
    <Sec id="cards" title="Cards and tiles" note="Cards are --bg-2 with a light top edge. Hover rings --line-3, selection rings paper, and a card Claude is working on gets a lilac ring and an animated hatch bar.">
      <Sub>Media tiles</Sub>
      <div className="kit-grid" data-cols="4">
        {tiles.map((tl, i) => (
          <div key={i} className="g-tile" aria-selected={sel === i} onClick={() => setSel(i)} role="option" tabIndex={0}>
            <img src={poster(tl.seed, { w: 480, h: 270, subject: tl.subject })} alt="" />
            <span className="g-tile-type"><Icon name={tl.icon} size={14} /></span>
            {tl.coil && <span className="g-tile-coil"><Icon name="coil" size={14} /></span>}
            <span className="g-tile-badge">{fmt.formatTimeHuman(lang, tl.dur, !Number.isInteger(tl.dur))}</span>
            {tl.progress !== undefined && <span className="g-tile-progress"><i style={{ ["--pv" as string]: tl.progress }} /></span>}
          </div>
        ))}
      </div>
      <Sub>Cards</Sub>
      <div className="kit-grid" data-cols="4">
        <div className="g-card">
          <div className="g-card-title">{d.project}</div>
          <div className="g-card-meta">{fmt.formatRelative(lang, Date.now() - 2 * 3600e3)} · 0:48 · 9:16</div>
        </div>
        <div className="g-card" data-interactive="" tabIndex={0}>
          <div className="g-card-title">{t("mode.idea")}</div>
          <div className="g-card-meta">{t("brand.tagline")}</div>
        </div>
        <div className="g-card" data-selected="">
          <div className="g-card-title">{t("mode.ref")}</div>
          <div className="g-card-meta">{t("ref.study")}</div>
        </div>
        <div className="g-card" data-agent="">
          <div className="g-card-title">{t("shot.generating")}</div>
          <div className="g-card-meta" style={{ color: "var(--agent)" }}>{d.headJob}</div>
        </div>
      </div>
      <div className="kit-grid" data-cols="3" style={{ marginTop: 12 }}>
        <div className="g-card kit-head">
          <span className="kit-head-glyph"><Icon name="headEdit" size={16} /></span>
          <div><div className="g-card-title">{t("layout.edit")}</div><small>{d.headBlurbEdit}</small></div>
          <SlitEye state="open" label={t("heads.state.connected")} />
        </div>
        <div className="g-card kit-head" data-agent="">
          <span className="kit-head-glyph"><Icon name="headVideo" size={16} /></span>
          <div><div className="g-card-title">Higgsfield</div><small>{d.headBlurbVideo}</small></div>
          <SlitEye state="working" label="working" />
          <div className="kit-head-job"><span><Icon name="coil" size={14} /> {d.headJob}</span><Progress value={0.4} tone="agent" label={d.headJob} /></div>
        </div>
        <div className="g-card kit-head">
          <span className="kit-head-glyph"><Icon name="headVoice" size={16} /></span>
          <div><div className="g-card-title">ElevenLabs</div><small>{t("heads.state.signin")}</small></div>
          <SlitEye state="half" label={t("heads.state.signin")} />
        </div>
      </div>
      <div className="kit-grid" data-cols="2" style={{ marginTop: 12, alignItems: "start" }}>
        <div className="g-card kit-approval">
          <header><Icon name="headImage" size={16} /> {t("approve.title", { head: "GPT Image" })}</header>
          <div className="g-body">{d.approveBody} · <span className="g-text-1">~90&nbsp;{t("unit.credits")} · ~2&nbsp;{t("unit.min")}</span></div>
          <footer>
            <Segmented label="Quality" value="draft" onChange={() => undefined} options={[{ value: "draft", label: t("quality.draft") }, { value: "final", label: t("quality.final") }]} />
            <span className="g-spacer" />
            <Button>{t("plan.edit")}</Button>
            <Button variant="agent" kbd="Enter">{t("approve.ok")}</Button>
          </footer>
          <Button variant="link" className="g-caption" style={{ justifySelf: "start", color: "var(--text-2)" }}>{t("approve.auto", { n: 100 })}</Button>
        </div>
        <div style={{ display: "grid", gap: 12 }}>
          <div className="g-card kit-planchip" data-interactive="">
            <Ouroboros value={23 / 30} label={t("plan.left", { n: 23 })} />
            <div><b>Pro · {t("plan.left", { n: 23 })}</b><small>{t("plan.manage")}</small></div>
          </div>
          <div className="g-card kit-planchip" data-interactive="">
            <Ouroboros value={2 / 30} tone="warn" />
            <div><b style={{ color: "var(--warn)" }}>{t("plan.expiring", { n: 2 })}</b><small>{t("plan.renew")}</small></div>
          </div>
        </div>
      </div>
    </Sec>
  );
}

export function ChipsSection() {
  const { t, lang } = useI18n();
  const d = DEMO[lang];
  const [filter, setFilter] = useState("video");
  return (
    <Sec id="chips" title="Chips, pills and keys" note="Option chips answer Claude's questions; its suggested default is lilac. Filter chips toggle. Status pills pair colour with text.">
      <Sub>{d.question}</Sub>
      <div className="kit-row">
        <Chip suggested>{d.finalCta}</Chip>
        <Chip>{d.finalQ}</Chip>
        <Chip icon="chat">{d.own}</Chip>
        {d.homeChips.slice(0, 2).map((c) => (
          <Chip key={c}>{c}</Chip>
        ))}
      </div>
      <Sub>Filters and scope</Sub>
      <div className="kit-row">
        {(["all", "video", "audio", "photo", "generated"] as const).map((f) => (
          <Chip key={f} kind="filter" pressed={filter === f} onClick={() => setFilter(f)}>
            {t(`media.${f}`)}
          </Chip>
        ))}
        <span style={{ width: 16 }} />
        <Chip kind="scope" icon="trackVideo" onRemove={() => undefined} removeLabel={t("common.close")}>{d.scopeSel}</Chip>
        <Chip kind="scope" icon="gaze" onRemove={() => undefined} removeLabel={t("common.close")}>{d.scopeFrame}</Chip>
      </div>
      <Sub>Status pills</Sub>
      <div className="kit-row">
        <Pill>{t("shot.plan")}</Pill>
        <Pill tone="ok">{t("shot.ready")}</Pill>
        <Pill tone="warn">{t("heads.state.signin")}</Pill>
        <Pill tone="danger">{t("verify.fail")}</Pill>
        <Pill tone="agent" icon="coil">{t("status.thinking")}</Pill>
        <Pill tone="note" icon="notePin">{t("count.notes", { n: 3 })}</Pill>
        <Pill tone="solid">{t("common.new")}</Pill>
      </div>
      <Sub>Keys and counts</Sub>
      <div className="kit-row" data-gap="l">
        <Shortcut combo="Ctrl+K" />
        <Shortcut combo="Ctrl+Enter" />
        <Shortcut combo="Shift+Del" />
        <Kbd>Esc</Kbd>
        <span className="kit-row"><Count>2</Count><Count tone="agent">3</Count><Count tone="note">1</Count><Count>12</Count></span>
        <span className="kit-row"><Avatar name={d.user} size="s" /><Avatar name={d.user} /><Avatar name={d.user} size="l" /><Avatar name="Neyrozumer" size="l" src={poster(3, { w: 80, h: 80, subject: "portrait" })} /></span>
      </div>
    </Sec>
  );
}

function clipMenu(t: ReturnType<typeof useI18n>["t"]): MenuEntry[] {
  return [
    { id: "split", label: t("clip.split"), icon: "scissors", kbd: "S" },
    { id: "copy", label: t("clip.copy"), icon: "copy", kbd: "Ctrl+C" },
    { id: "paste", label: t("clip.paste"), kbd: "Ctrl+V", disabled: true },
    { id: "dup", label: t("clip.duplicate"), icon: "duplicate", kbd: "Ctrl+D" },
    { id: "speed", label: t("clip.speed"), icon: "speed" },
    { id: "replace", label: t("clip.replace"), submenu: true },
    { id: "reveal", label: t("clip.reveal"), icon: "projects" },
    { id: "ask", label: t("clip.ask"), icon: "coil", agent: true, kbd: "Ctrl+Enter" },
    { type: "separator" },
    { id: "del", label: t("clip.menu.delete"), icon: "trash", danger: true, kbd: "Del" },
    { id: "ripple", label: t("clip.menu.ripple"), danger: true, kbd: "Shift+Del" },
  ];
}

function MenuSpecimen({ items, active }: { items: MenuEntry[]; active?: string }) {
  return (
    <div className="g-menu kit-float" role="menu" aria-label="specimen">
      {items.map((e, i) => {
        if (e.type === "separator") return <div key={`s${i}`} className="g-menu-sep" />;
        if (e.type === "group") return <div key={`g${i}`} className="g-menu-group">{e.label}</div>;
        const checkable = e.checked !== undefined;
        return (
          <div key={e.id} className="g-menu-item" role="menuitem" aria-checked={checkable ? e.checked : undefined} aria-disabled={e.disabled || undefined} data-active={e.id === active || undefined} data-danger={e.danger || undefined} data-agent={e.agent || undefined}>
            {checkable ? <Icon name="check" size={14} className="g-menu-check" /> : e.icon ? <Icon name={e.icon} size={16} /> : <span style={{ width: 16 }} />}
            <span className="g-menu-label-text">{e.label}</span>
            {e.kbd && <Shortcut combo={e.kbd} />}
            {e.submenu && <Icon name="chevronRight" size={14} className="g-menu-sub" />}
          </div>
        );
      })}
    </div>
  );
}

export function MenusSection() {
  const { t, lang } = useI18n();
  const [sort, setSort] = useState<"modified" | "name" | "duration" | "format">("modified");
  const clip = clipMenu(t);
  const view: MenuEntry[] = [
    { type: "group", label: t("np.format") },
    ...(["modified", "name", "duration", "format"] as const).map((k) => ({ id: k, label: t(`home.sort.${k}`), checked: sort === k, onSelect: () => setSort(k) })),
    { type: "separator" },
    { id: "open", label: t("common.open"), icon: "folder" as const, kbd: "Enter" },
    { id: "rename", label: t("common.rename"), icon: "ink" as const, kbd: "F2" },
    { id: "pin", label: t("common.pin"), icon: "pin" as const },
    { id: "show", label: t("common.showInFolder"), icon: "external" as const },
    { type: "separator" },
    { id: "trash", label: t("common.moveToTrash"), icon: "trash" as const, danger: true },
  ];
  return (
    <Sec id="menus" title="Menus and select" note="Solid --bg-3 with a 4 px inset; 28 px rows. ↑/↓, Home/End, type-ahead, Esc returns focus. Danger rows go last, after a separator.">
      <div className="kit-row" style={{ alignItems: "flex-start", gap: 20 }}>
        <MenuSpecimen items={clip} active="ask" />
        <MenuSpecimen items={view} active="name" />
        <div style={{ display: "grid", gap: 12, alignContent: "start" }}>
          <Sub>Live</Sub>
          <div className="kit-row">
            <MenuButton items={view} label="Project">
              <Button iconEnd="chevronDown">{t(`home.sort.${sort}`)}</Button>
            </MenuButton>
            <MenuButton items={clip} label="Clip">
              <IconButton icon="more" label={t("common.more")} tooltip={false} />
            </MenuButton>
          </div>
          <Sub>Nesting · small</Sub>
          <div className="kit-row" data-kit="compose">
            {/* the wrappers forward to each other either way round */}
            <Tooltip label={t("common.more")} kbd="Shift+F10">
              <MenuButton items={clip} label="Clip">
                <Button size="s" iconEnd="chevronDown" data-kit="tip-menu">Tooltip › Menu</Button>
              </MenuButton>
            </Tooltip>
            <MenuButton items={view} label="Project">
              <Tooltip label={t("common.open")}>
                <Button size="s" iconEnd="chevronDown" data-kit="menu-tip">Menu › Tooltip</Button>
              </Tooltip>
            </MenuButton>
            <IconButton icon="more" size="s" label={t("common.more")} data-kit="icon-s" />
            <IconButton icon="more" label={t("common.more")} data-kit="icon-m" />
          </div>
          <ContextMenu items={clip} label="Clip">
            <div className="g-card" data-interactive="" tabIndex={0} style={{ width: 280, display: "grid", gap: 8 }}>
              <div className="g-caption g-text-3">Right-click · Shift+F10</div>
              <div style={{ height: 34, borderRadius: "var(--r-s)", background: "var(--clip)", boxShadow: "var(--e-1)", borderTop: "2px solid var(--trk-video)", display: "flex", alignItems: "center", padding: "0 8px", justifyContent: "space-between", font: "var(--t-caption)" }}>
                <span>talk.mp4</span>
                <span className="g-tc g-text-2">{fmt.withUnit(lang, 4.1, t("unit.s"))}</span>
              </div>
            </div>
          </ContextMenu>
        </div>
      </div>
    </Sec>
  );
}

export function DialogsSection() {
  const { t, lang } = useI18n();
  const d = DEMO[lang];
  const [confirm, setConfirm] = useState(false);
  const [np, setNp] = useState(false);
  const [name, setName] = useState("");
  const [fmtSel, setFmtSel] = useState<"16x9" | "9x16" | "1x1">("16x9");
  return (
    <Sec id="dialogs" title="Dialogs and sheets" note="Centred, --bg-1, --r-xl, --e-3 over a plain scrim. Focus is trapped and returns to the trigger. Unsaved input asks before closing — inline, never a second modal.">
      <div className="kit-row" style={{ alignItems: "flex-start", gap: 20 }}>
        <div className="kit-specimen" style={{ flex: "1 1 520px", display: "grid", placeItems: "center", minHeight: 260, background: "var(--scrim)" }}>
          <div className="g-dialog kit-dialog" role="dialog" aria-label="specimen">
            <div className="g-dialog-head">
              <div>
                <h2 className="g-dialog-title">{t("confirm.deleteClips", { n: 3 })}</h2>
              </div>
              <IconButton icon="close" label={t("common.close")} tooltip={false} />
            </div>
            <div className="g-dialog-body">{t("confirm.deleteClips.body")}</div>
            <div className="g-dialog-foot">
              <Button>{t("common.cancel")}</Button>
              <Button variant="danger">{t("common.delete")}</Button>
            </div>
          </div>
        </div>
        <div style={{ display: "grid", gap: 10, alignContent: "start" }}>
          <Sub>Live</Sub>
          <Button variant="danger" icon="trash" onClick={() => setConfirm(true)}>{t("confirm.deleteClips", { n: 3 })}</Button>
          <Button variant="primary" icon="plus" onClick={() => { setName(""); setNp(true); }}>{t("np.title")}</Button>
        </div>
      </div>
      <Dialog
        open={confirm}
        onClose={() => setConfirm(false)}
        title={t("confirm.deleteClips", { n: 3 })}
        closeLabel={t("common.close")}
        footer={
          <>
            <Button onClick={() => setConfirm(false)}>{t("common.cancel")}</Button>
            <Button variant="danger" onClick={() => { setConfirm(false); toast({ text: t("count.clips", { n: 3 }) + " · " + t("common.delete"), action: { label: t("common.undo"), onClick: () => undefined } }); }}>{t("common.delete")}</Button>
          </>
        }
      >
        {t("confirm.deleteClips.body")}
      </Dialog>
      <Dialog
        open={np}
        onClose={() => setNp(false)}
        title={t("np.title")}
        subtitle={d.folder}
        size="np"
        dirty={name.length > 0}
        confirmClose={{ question: t("confirm.close"), cancel: t("common.cancel"), close: t("common.close") }}
        closeLabel={t("common.close")}
        onSubmit={() => setNp(false)}
        footer={
          <>
            <Button onClick={() => setNp(false)}>{t("common.cancel")}</Button>
            <Button variant="primary" kbd="Enter" onClick={() => setNp(false)}>{t("np.create")}</Button>
          </>
        }
      >
        <div style={{ display: "grid", gap: 14 }}>
          <Field label={t("np.name")} htmlFor="np-name">
            <TextField id="np-name" value={name} placeholder={t("np.untitled", { n: 3 })} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label={t("mode.idea")}>
            <TextArea agent placeholder={t("np.idea.ph")} />
          </Field>
          {/* a menu opened from a dialog renders above its scrim (z-modal-popover) */}
          <Field label={t("np.format")}>
            <Select
              label={t("np.format")}
              value={fmtSel}
              onChange={setFmtSel}
              options={[
                { value: "16x9", label: "16:9" },
                { value: "9x16", label: "9:16" },
                { value: "1x1", label: "1:1" },
              ]}
            />
          </Field>
          <Checkbox label={t("np.pickFiles")} />
        </div>
      </Dialog>
    </Sec>
  );
}

export function FeedbackSection() {
  const { t, lang } = useI18n();
  const d = DEMO[lang];
  return (
    <Sec id="feedback" title="Feedback" note="Toasts are glass, top-right, up to three; errors stay. Tooltips are solid with their shortcut. Progress is a slit, never a spinner.">
      <div className="kit-grid" data-cols="2" style={{ gap: 16 }}>
        <div className="kit-stage" style={{ height: "auto", minHeight: 248, padding: 20, display: "grid", alignContent: "start", gap: 8 }}>
          <img src={poster(6, { w: 720, h: 360, subject: "landscape" })} alt="" />
          <div className="g-toast kit-float" data-tone="info" style={{ position: "relative", maxWidth: 360 }}>
            <Icon name="checkpoint" size={16} />
            <div className="g-toast-text">{t("checkpoint.toast", { time: "14:32" })}</div>
            <div className="g-toast-actions"><IconButton icon="close" label={t("common.close")} size="s" tooltip={false} /></div>
          </div>
          <div className="g-toast kit-float" data-tone="agent" style={{ position: "relative", maxWidth: 360 }}>
            <Icon name="coil" size={16} />
            <div className="g-toast-text">{t("status.done", { n: 7 })}</div>
            <div className="g-toast-actions"><Button variant="ghost" size="s">{t("common.undo")}</Button><IconButton icon="close" label={t("common.close")} size="s" tooltip={false} /></div>
          </div>
          <div className="g-toast kit-float" data-tone="error" style={{ position: "relative", maxWidth: 360 }}>
            <Icon name="error" size={16} />
            <div className="g-toast-text">{t("err.generic", { reason: d.errReason, fix: d.errFix })}</div>
            <div className="g-toast-actions"><IconButton icon="close" label={t("common.close")} size="s" tooltip={false} /></div>
          </div>
        </div>
        <div style={{ display: "grid", gap: 16, alignContent: "start" }}>
          <div className="kit-row">
            <Button size="s" onClick={() => toast({ text: t("checkpoint.toast", { time: "14:32" }), icon: "checkpoint", action: { label: t("common.undo"), onClick: () => undefined } })}>Toast</Button>
            <Button size="s" variant="agent" onClick={() => toast({ text: t("status.done", { n: 7 }), tone: "agent" })}>Claude</Button>
            <Button size="s" variant="danger" onClick={() => toast({ text: t("err.generic", { reason: d.errReason, fix: d.errFix }), tone: "error" })}>Error</Button>
            <Tooltip label={t("clip.split")} kbd="S"><Button size="s" variant="ghost" icon="scissors">Tooltip</Button></Tooltip>
          </div>
          <div className="kit-row" style={{ gap: 6 }}>
            <span className="g-tooltip kit-float" style={{ position: "relative" }}><span>{t("clip.split")}</span><Shortcut combo="S" /></span>
            <span className="g-tooltip kit-float" style={{ position: "relative" }}><span>{t("clip.ask")}</span><Shortcut combo="Ctrl+Enter" /></span>
          </div>
          <div style={{ display: "grid", gap: 8 }}>
            <div className="g-caption g-text-2">{t("export.progress", { p: 42, t: fmt.withUnit(lang, 20, t("unit.s"), 0) })}</div>
            <Progress value={0.42} label="export" />
            <div className="g-caption" style={{ color: "var(--agent)" }}>{t("status.studying", { i: 4, n: 10 })}</div>
            <Progress value={0.4} tone="agent" label="study" />
            <div className="g-caption g-text-3">{t("status.thinking")}</div>
            <Progress tone="agent" label="thinking" />
          </div>
          <div className="g-card" data-dense="" style={{ display: "grid", gridTemplateColumns: "96px 1fr", gap: 12, alignItems: "center" }}>
            <Skeleton height={54} radius="var(--r-m)" />
            <div style={{ display: "grid", gap: 8 }}><Skeleton width="70%" height={12} /><Skeleton width="45%" height={10} /></div>
          </div>
        </div>
      </div>
      <div className="kit-specimen" style={{ marginTop: 16 }}>
        <EmptyState icon="gaze" title={t("inspector.empty")} text={t("home.empty")} actions={<><Button variant="primary">{t("home.empty.example")}</Button><Button icon="download">{t("home.empty.import")}</Button></>} />
      </div>
    </Sec>
  );
}

export function PatternsSection() {
  const { t, lang } = useI18n();
  return (
    <Sec id="patterns" title="On the stage" note="Anything on footage is dark-room in both themes (.on-stage): the glass transport HUD, the agent bar, Claude's viewfinder brackets and the creator's vermilion notes.">
      <div className="kit-stage on-stage">
        <img src={poster(2, { w: 1280, h: 520, subject: "portrait" })} alt="" />
        <span className="kit-bracket" data-c="tl" />
        <span className="kit-bracket" data-c="tr" />
        <span className="kit-bracket" data-c="bl" />
        <span className="kit-bracket" data-c="br" />
        <div className="kit-note"><b>{t("note.prompt")}</b></div>
        <div className="kit-agentbar g-glass">
          <Mark size={16} tone="agent" />
          <span>{t("snake.cutPauses")} · 3/7</span>
          <span className="sep" />
          <span className="g-text-2">{t("agentbar.pause")}</span><Kbd>Esc</Kbd>
          <Button size="s" variant="ghost">{t("agentbar.takeover")}</Button>
        </div>
        <div className="kit-hud g-glass">
          <IconButton icon="skipStart" label="Start" tooltip={false} />
          <IconButton icon="stepBack" label="Back" tooltip={false} />
          <button className="kit-play" aria-label="Play"><Icon name="play" size={16} /></button>
          <IconButton icon="stepFwd" label="Forward" tooltip={false} />
          <IconButton icon="skipEnd" label="End" tooltip={false} />
          <span className="g-tc-l">{fmt.formatTimeHuman(lang, 12.3)} <span>/ {fmt.formatTimeHuman(lang, 48, false)}</span></span>
          <IconButton icon="loop" label="Loop" tooltip={false} pressed />
          <IconButton icon="volume" label="Volume" tooltip={false} />
          <IconButton icon="fullscreen" label="Fullscreen" tooltip={false} />
        </div>
      </div>
    </Sec>
  );
}
