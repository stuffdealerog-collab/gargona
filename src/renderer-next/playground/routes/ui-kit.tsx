// #ui-kit — the «Взгляд» design system in one page: brand, tokens, type, icons and every §4
// component, live in the current theme and language. "Both" shows dark and light side by side.
// Query: #ui-kit?theme=light&lang=uz · #ui-kit?embed=1 (no sidebar, for the side-by-side frames).
import { useEffect, useState } from "react";
import { Lockup, Mark } from "../../brand";
import { useI18n, LANG_LABEL, LANGS } from "../../i18n";
import { Icon, type IconName } from "../../icons";
import { setUiPrefs, useUiPrefs, type ContrastPref, type ThemePref } from "../../prefs";
import { useResolvedTheme, withThemeReveal } from "../../theme";
import { Pill, Segmented, Select, Switch } from "../../ui";
import { BrandSection } from "../kit/BrandSection";
import { ButtonsSection, CardsSection, ChipsSection, DialogsSection, FeedbackSection, InputsSection, MenusSection, PatternsSection, TabsSection } from "../kit/ComponentSections";
import { ColourSection, IconsSection, TypeSection } from "../kit/FoundationSections";
import { I18nSection } from "../kit/I18nSection";
import { km, type KitSection } from "../kit/messages";

export const meta = { title: "UI kit", order: 0 };

const NAV: { id: KitSection; icon: IconName }[] = [
  { id: "brand", icon: "coil" },
  { id: "colour", icon: "palette" },
  { id: "type", icon: "type" },
  { id: "icons", icon: "grid" },
  { id: "buttons", icon: "cursor" },
  { id: "inputs", icon: "sliders" },
  { id: "tabs", icon: "layoutEdit" },
  { id: "cards", icon: "board" },
  { id: "chips", icon: "marker" },
  { id: "menus", icon: "list" },
  { id: "dialogs", icon: "panelRight" },
  { id: "feedback", icon: "bell" },
  { id: "patterns", icon: "gaze" },
  { id: "i18n", icon: "globe" },
];

function hashParam(name: string): string | null {
  const h = location.hash;
  const i = h.indexOf("?");
  return i >= 0 ? new URLSearchParams(h.slice(i + 1)).get(name) : null;
}

function Hero() {
  const { t, lang } = useI18n();
  km.useT(); // re-render with the language
  return (
    <header className="g-island kit-hero">
      <div className="kit-hero-glow" aria-hidden="true" />
      <div style={{ position: "relative" }}>
        <span className="g-label">Gargona · design system v1 · {LANG_LABEL[lang]}</span>
        <h1 className="g-display-m">{t("brand.line")}</h1>
        <p className="g-read g-text-2">{t("brand.tagline")}. {t("act.sub")}</p>
        <p className="kit-hero-dev g-caption g-text-3">{km.t("devNote")}</p>
        <div className="kit-hero-meta">
          <Pill tone="solid">Inter</Pill>
          <Pill tone="solid">Unbounded</Pill>
          <Pill tone="solid">JetBrains Mono</Pill>
          <Pill tone="agent" icon="coil">{t("tab.brain")}</Pill>
          <Pill tone="note" icon="notePin">{t("note.prompt")}</Pill>
          <Pill>{LANGS.map((l) => LANG_LABEL[l]).join(" · ")}</Pill>
        </div>
      </div>
      <Mark size={208} tone="primary" eye eyeColor="var(--agent)" breathing />
    </header>
  );
}

function Sidebar({ active }: { active: string }) {
  const { t, lang } = useI18n();
  const tk = km.useT();
  const prefs = useUiPrefs();
  const resolved = useResolvedTheme();
  return (
    <aside className="kit-side">
      <div className="kit-brand">
        <Lockup size={22} tone="primary" />
      </div>
      <nav className="kit-nav" aria-label={tk("nav")}>
        {NAV.map((n) => (
          <a key={n.id} href={`#ui-kit`} aria-current={active === n.id || undefined} onClick={(e) => { e.preventDefault(); document.getElementById(`kit-${n.id}`)?.scrollIntoView({ behavior: "smooth", block: "start" }); }}>
            <Icon name={n.icon} size={16} active={active === n.id} />
            {tk(`sec.${n.id}`)}
          </a>
        ))}
      </nav>
      <div className="kit-controls">
        <div>
          <span className="g-label">{t("settings.language")}</span>
          <Segmented label={t("settings.language")} value={lang} onChange={(v) => setUiPrefs({ lang: v })} options={LANGS.map((l) => ({ value: l, label: l.toUpperCase(), title: LANG_LABEL[l] }))} />
        </div>
        <div>
          <span className="g-label">{t("settings.theme")}</span>
          <Segmented
            label={t("settings.theme")}
            value={prefs.theme}
            onChange={(v: ThemePref, at) => withThemeReveal(() => setUiPrefs({ theme: v }), at)}
            options={[
              { value: "dark", icon: "moon", title: t("theme.dark") },
              { value: "light", icon: "sun", title: t("theme.light") },
              { value: "system", icon: "monitor", title: t("theme.system") },
            ]}
          />
        </div>
        <div>
          <span className="g-label">{t("settings.contrast")}</span>
          <Select
            size="s"
            label={t("settings.contrast")}
            value={prefs.contrast}
            onChange={(v: ContrastPref) => setUiPrefs({ contrast: v })}
            options={(["normal", "high", "focus"] as const).map((c) => ({ value: c, label: t(`contrast.${c}`) }))}
          />
        </div>
        <Switch label={t("motion.reduce")} checked={resolved.motion === "reduce"} onChange={(e) => setUiPrefs({ motion: e.target.checked ? "reduce" : "full" })} />
        <Switch label={t("transparency.reduce")} checked={resolved.transparency === "reduce"} onChange={(e) => setUiPrefs({ transparency: e.target.checked ? "reduce" : "full" })} />
        <a className="g-link g-caption g-text-3" href={`#ui-kit?compare=1&lang=${lang}`}>Dark and light side by side</a>
      </div>
    </aside>
  );
}

function Compare() {
  const { lang } = useI18n();
  return (
    <div className="kit-compare">
      <iframe title="dark" src={`index.html#ui-kit?embed=1&theme=dark&lang=${lang}`} />
      <iframe title="light" src={`index.html#ui-kit?embed=1&theme=light&lang=${lang}`} />
    </div>
  );
}

export default function UiKit() {
  const embed = hashParam("embed") === "1";
  const compare = hashParam("compare") === "1";
  const [active, setActive] = useState("brand");

  // scroll-spy: the section crossing a thin band at 40–45 % of the scroller is the current one
  // (IntersectionObserver, so it never lags a section behind); at the very bottom, the last one.
  useEffect(() => {
    if (compare) return;
    const main = document.querySelector<HTMLElement>(".kit-main");
    if (!main) return;
    const sections = [...main.querySelectorAll<HTMLElement>("section[id^='kit-']")];
    const inBand = new Set<string>();
    const pick = () => {
      if (main.scrollTop + main.clientHeight >= main.scrollHeight - 4) {
        setActive(sections[sections.length - 1]?.id.replace(/^kit-/, "") ?? "brand");
        return;
      }
      const first = sections.find((s) => inBand.has(s.id));
      if (first) setActive(first.id.replace(/^kit-/, ""));
      else if (main.scrollTop < 8) setActive("brand");
    };
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) inBand.add(e.target.id);
          else inBand.delete(e.target.id);
        }
        pick();
      },
      { root: main, rootMargin: "-40% 0px -55% 0px", threshold: 0 },
    );
    sections.forEach((s) => io.observe(s));
    const onScroll = () => {
      if (main.scrollTop + main.clientHeight >= main.scrollHeight - 4 || main.scrollTop < 8) pick();
    };
    main.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      io.disconnect();
      main.removeEventListener("scroll", onScroll);
    };
  }, [compare]);

  if (compare) return <Compare />;
  return (
    <div className="kit" data-embed={embed || undefined}>
      {!embed && <Sidebar active={active} />}
      <main className="kit-main" data-scroll="">
        <div className="kit-stack">
          {!embed && <Hero />}
          <BrandSection />
          <ColourSection />
          <TypeSection />
          <IconsSection />
          <ButtonsSection />
          <InputsSection />
          <TabsSection />
          <CardsSection />
          <ChipsSection />
          <MenusSection />
          <DialogsSection />
          <FeedbackSection />
          <PatternsSection />
          <I18nSection />
        </div>
      </main>
    </div>
  );
}
