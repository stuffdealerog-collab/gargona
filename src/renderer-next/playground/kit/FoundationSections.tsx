import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { fmt, useI18n } from "../../i18n";
import { ICON_NAMES, Icon, type IconName } from "../../icons";
import { useResolvedTheme } from "../../theme";
import { Segmented, Switch } from "../../ui";
import { DEMO } from "./demo";
import { Sec, Sub } from "./parts";

const GROUPS: { title: string; tokens: string[]; text?: boolean }[] = [
  { title: "Surfaces · depth by lightness", tokens: ["--bg-0", "--bg-1", "--bg-2", "--bg-3", "--bg-4", "--bg-5", "--stage"] },
  { title: "Text", tokens: ["--text-1", "--text-2", "--text-3", "--text-4"], text: true },
  { title: "You · paper", tokens: ["--accent", "--accent-hover", "--on-accent", "--select"] },
  { title: "Claude · lilac", tokens: ["--agent", "--agent-core", "--agent-deep", "--agent-soft", "--agent-line", "--agent-glow"] },
  { title: "Creator notes · vermilion", tokens: ["--note", "--note-fill", "--note-soft"] },
  { title: "States", tokens: ["--ok", "--ok-soft", "--warn", "--warn-soft", "--danger", "--danger-soft"] },
  { title: "Tracks", tokens: ["--trk-video", "--trk-image", "--trk-audio", "--trk-text", "--trk-motion", "--clip"] },
  { title: "Hairlines and patterns", tokens: ["--line-1", "--line-2", "--line-3", "--hatch-remove", "--hatch-agent", "--gaze-gradient"] },
];

function useTokenValues(tokens: string[]): Record<string, string> {
  const theme = useResolvedTheme();
  const [vals, setVals] = useState<Record<string, string>>({});
  useEffect(() => {
    const cs = getComputedStyle(document.documentElement);
    const out: Record<string, string> = {};
    for (const tk of tokens) out[tk] = cs.getPropertyValue(tk).trim();
    setVals(out);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [theme.theme, theme.contrast, theme.transparency]);
  return vals;
}

export function ColourSection() {
  const all = useMemo(() => GROUPS.flatMap((g) => g.tokens), []);
  const vals = useTokenValues(all);
  return (
    <Sec id="colour" title="Colour" note="The frame is the brightest thing on screen. Lilac means Claude, vermilion means your notes, paper means you. State colours always come with an icon and text.">
      {GROUPS.map((g) => (
        <div key={g.title}>
          <Sub>{g.title}</Sub>
          <div className="kit-swatches">
            {g.tokens.map((tk) => {
              const v = vals[tk] ?? "";
              const isPattern = v.includes("gradient");
              return (
                <div className="kit-swatch" key={tk} data-text={g.text || undefined}>
                  {g.text ? <i style={{ color: `var(${tk})` }}>Aa</i> : <i style={{ background: `var(${tk})` }} />}
                  <b>{tk}</b>
                  <span>{isPattern ? "pattern" : v.replace(/\s+/g, " ")}</span>
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </Sec>
  );
}

export function TypeSection() {
  const { t, lang } = useI18n();
  const d = DEMO[lang];
  const tc = `${fmt.formatTimeHuman(lang, 12.34)} / ${fmt.formatTimeHuman(lang, 48, false)}`;
  const rows: { token: string; spec: string; cls: string; text: string; style?: CSSProperties }[] = [
    { token: "--t-display-l", spec: "Unbounded 300 · 64/64", cls: "g-display-l", text: t("brand.system") },
    { token: "--t-display-m", spec: "Unbounded 300 · 44/50", cls: "g-display-m", text: t("home.question") },
    { token: "--t-display-s", spec: "Unbounded 400 · 28/34", cls: "g-display-s", text: t("onb.claude") },
    { token: "--t-h1", spec: "Inter Display 650 · 28/34", cls: "g-h1", text: t("common.settings") },
    { token: "--t-h2", spec: "Inter Display 600 · 20/26", cls: "g-h2", text: t("home.continue") },
    { token: "--t-h3", spec: "Inter 600 · 16/22", cls: "g-h3", text: t("np.title") },
    { token: "--t-title", spec: "Inter 600 · 14/20", cls: "g-title", text: `${t("dossier.title")} · @gargona_app` },
    { token: "--t-read", spec: "Inter 420 · 14/22 · 62ch", cls: "g-read", text: t("dossier.rule") },
    { token: "--t-body", spec: "Inter 450 · 13/18", cls: "g-body", text: `${t("inspector.empty")}. ${d.sample}` },
    { token: "--t-caption", spec: "Inter 450 · 12/16", cls: "g-caption g-text-3", text: `${fmt.formatRelative(lang, Date.now() - 2 * 3600e3)} · ${fmt.formatTimeHuman(lang, 48, false)} · 9:16` },
    { token: "--t-micro", spec: "Inter 550 · 11/14", cls: "g-micro", text: `${t("common.new")} · ${t("common.popular")} · 12` },
    { token: "--t-tc-l", spec: "JetBrains Mono 500 · 16/20", cls: "g-tc-l", text: tc },
    { token: "--t-tc", spec: "JetBrains Mono 500 · 12/16", cls: "g-tc g-text-2", text: `00:00:12:08 · ${fmt.withUnit(lang, 4.2, t("unit.s"))} · ${fmt.formatPercent(lang, 130)} · ${fmt.withUnit(lang, -3, t("unit.db"), 0)}` },
  ];
  return (
    <Sec id="type" title="Typography" note="Inter for the interface, Unbounded only for the brand voice (never below 24 px, never in working panels), JetBrains Mono only for time. Sentence case everywhere.">
      <div className="kit-type">
        {rows.map((r) => (
          <div key={r.token}>
            <code>
              {r.token}
              <small>{r.spec}</small>
            </code>
            <div className={`sample ${r.cls}`} style={r.style}>
              {r.text}
            </div>
          </div>
        ))}
      </div>
    </Sec>
  );
}

const ICON_GROUPS: { title: string; names: IconName[]; tone?: "agent" | "note" }[] = [
  { title: "Transport", names: ["play", "pause", "stop", "skipStart", "stepBack", "stepFwd", "skipEnd", "loop", "volume", "volumeOff", "headphones", "fullscreen", "fullscreenExit"] },
  { title: "Editing", names: ["cursor", "scissors", "ripple", "gaps", "magnet", "zoomIn", "zoomOut", "fit", "rowHeight", "marker", "beat", "captions", "speed", "zones", "compare", "effects", "sliders", "crop", "type", "hand"] },
  { title: "Claude's verbs", names: ["coil", "strike", "bite", "ink", "gaze", "eyeSlitHalf", "eyeSlitClosed", "checkpoint", "approve", "fork", "ouroboros", "crown", "heads", "plan", "doMode", "hourglass", "dossier", "research"], tone: "agent" },
  { title: "Notes", names: ["notePin"], tone: "note" },
  { title: "Heads", names: ["headEdit", "headMotion", "headEars", "headEyes", "headImage", "headVideo", "headVoice", "headMusic", "headSounds", "head3d", "headResearch", "telegram", "youtube"] },
  { title: "Tracks and layouts", names: ["trackVideo", "trackImage", "trackAudio", "trackText", "trackMotion", "layoutEdit", "layoutCreate", "layoutReview", "layoutMotion", "panelLeft", "panelRight", "aspect916", "aspect169", "aspect11", "aspect45"] },
  { title: "Navigation", names: ["home", "projects", "references", "templates", "learn", "settings", "help", "user", "card", "chat", "board", "globe", "sun", "moon", "monitor", "contrast"] },
];

export function IconsSection() {
  const [size, setSize] = useState<"16" | "18" | "20" | "48">("16");
  const [active, setActive] = useState(false);
  const listed = new Set(ICON_GROUPS.flatMap((g) => g.names));
  const rest = ICON_NAMES.filter((n) => !listed.has(n) && n !== "nest" && n !== "look" && n !== "text" && n !== "grid" && n !== "storyboard" && n !== "duplicate");
  const groups = [...ICON_GROUPS, { title: "Generic", names: rest }];
  const px = Number(size);
  return (
    <Sec
      id="icons"
      title={`Icons · ${ICON_NAMES.length}`}
      note="20 px grid, 1.5 stroke, round caps and joins. Outline at rest; active adds a 20 % fill. --text-2 by default, --agent only for Claude's marks, --note only for note pins."
      tools={
        <div className="kit-row">
          <Switch label="Active" checked={active} onChange={(e) => setActive(e.target.checked)} />
          <Segmented label="Icon size" value={size} onChange={setSize} options={[{ value: "16", label: "16" }, { value: "18", label: "18" }, { value: "20", label: "20" }, { value: "48", label: "48" }]} />
        </div>
      }
    >
      {groups.map((g) => (
        <div key={g.title}>
          <Sub>{g.title}</Sub>
          <div className="kit-icons" data-big={px > 24 || undefined}>
            {g.names.map((n) => (
              <div key={n} className="kit-icon" data-agent={"tone" in g && g.tone === "agent" ? "" : undefined} data-note={"tone" in g && g.tone === "note" ? "" : undefined} title={n}>
                <Icon name={n} size={px} active={active} />
                <span>{n}</span>
              </div>
            ))}
          </div>
        </div>
      ))}
    </Sec>
  );
}
