// Settings (DESIGN §5.12): an 880×640 sheet with a 200 px left nav (32 px rows). Changes apply live;
// there is no Save button. Project-specific settings (name, size, frame rate, speech language) live in
// their own «Проект» section, shown while a project is open in the workspace.
//   openSettings("project")   — open on a section (toolbar project name, Export › frame rate, palette)
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Dialog, Icon, useT } from "../../renderer-next";
import { setState, useStore } from "../store";
import { useScreen } from "../shell/nav";
import { sm } from "../ws/dialogs.messages";
import { setupMessages } from "../../renderer-next/setup";
import { ComponentsSection } from "../ws/settings-components";
import {
  AboutSection,
  AppearanceSection,
  ClaudeSection,
  EditingSection,
  GeneralSection,
  HeadsSection,
  ProjectSection,
  SECTION_ICON,
  ShortcutsSection,
  SubscriptionSection,
  type SettingsSection,
} from "../ws/settings-sections";
import "../ws/dialogs.css";

// Shared time formatting lives in ws/time.ts; these re-exports keep older imports working.
export { fmtHuman, fmtPro, fmtClock, fmtSeconds, timeMode, setTimeMode, useClock, type TimeMode } from "../ws/time";
export type { SettingsSection } from "../ws/settings-sections";

let pending: SettingsSection | null = null;
let last: SettingsSection = "general";

/** Open Settings, optionally on a section. */
export function openSettings(section?: SettingsSection) {
  if (section) pending = section;
  setState({ showSettings: true });
}

const ORDER: readonly SettingsSection[] = ["general", "appearance", "claude", "editing", "project", "heads", "components", "shortcuts", "subscription", "about"];

export default function SettingsDialog() {
  const t = useT();
  const ts = sm.useT();
  const tc = setupMessages.useT();
  const open = useStore((s) => s.showSettings);
  const project = useStore((s) => s.project);
  const screen = useScreen();
  const hasProject = !!project && screen === "workspace";
  const sections = ORDER.filter((s) => s !== "project" || hasProject);
  const [section, setSection] = useState<SettingsSection>(() => {
    const s = pending ?? last;
    pending = null;
    return s === "project" && !hasProject ? "general" : s;
  });
  const panel = useRef<HTMLDivElement | null>(null);

  // A later openSettings("…") while the sheet is already open switches the section.
  useEffect(() => {
    if (open && pending) {
      const s = pending;
      pending = null;
      if (sections.includes(s)) setSection(s);
    }
  });
  useEffect(() => {
    last = section;
    panel.current?.scrollTo({ top: 0 });
  }, [section]);

  const close = () => setState({ showSettings: false });

  const onNavKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const keys = ["ArrowDown", "ArrowUp", "Home", "End"];
    if (!keys.includes(e.key)) return;
    e.preventDefault();
    let i = sections.indexOf(section);
    if (e.key === "Home") i = 0;
    else if (e.key === "End") i = sections.length - 1;
    else i = (i + (e.key === "ArrowDown" ? 1 : -1) + sections.length) % sections.length;
    const next = sections[i];
    setSection(next);
    e.currentTarget.querySelector<HTMLElement>(`[data-section="${next}"]`)?.focus();
  };

  const label = (s: SettingsSection) => (s === "components" ? tc("set.nav") : ts(`nav.${s}`));

  return (
    <Dialog open={open} onClose={close} size="xl" className="set" title={t("common.settings")} closeLabel={t("common.close")} initialFocus=".set-nav [aria-selected='true']">
      <div className="set-layout">
        <div className="set-side">
          <div className="set-nav" role="tablist" aria-orientation="vertical" aria-label={ts("nav.aria")} onKeyDown={onNavKey}>
            {sections.map((s) => {
              const on = s === section;
              return (
                <button
                  key={s}
                  type="button"
                  role="tab"
                  id={`set-tab-${s}`}
                  aria-selected={on}
                  aria-controls="set-panel"
                  tabIndex={on ? 0 : -1}
                  className="set-nav-item"
                  data-section={s}
                  data-sep={s === "heads" || s === "subscription" ? "" : undefined}
                  onClick={() => setSection(s)}
                >
                  <Icon name={SECTION_ICON[s]} size={16} active={on} />
                  <span>{label(s)}</span>
                </button>
              );
            })}
          </div>
        </div>
        <div ref={panel} id="set-panel" role="tabpanel" aria-labelledby={`set-tab-${section}`} className="set-panel" data-section={section} tabIndex={-1}>
          {section === "general" && <GeneralSection />}
          {section === "appearance" && <AppearanceSection />}
          {section === "claude" && <ClaudeSection />}
          {section === "editing" && <EditingSection />}
          {section === "project" && <ProjectSection />}
          {section === "heads" && <HeadsSection onLeave={close} />}
          {section === "components" && <ComponentsSection onLeave={close} />}
          {section === "shortcuts" && <ShortcutsSection />}
          {section === "subscription" && <SubscriptionSection onLeave={close} />}
          {section === "about" && <AboutSection onLeave={close} />}
        </div>
      </div>
    </Dialog>
  );
}
