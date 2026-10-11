// Home chrome (§5.3): the 44 px top bar (drag region: lock-up with the crown, global search,
// theme, avatar) and the 232 px rail (sections, pinned projects, plan chip, settings, help).
import { type ReactNode } from "react";
import { Lockup, Ouroboros, type CrownState } from "../brand";
import { fmt, useI18n } from "../i18n";
import { Icon, type IconName } from "../icons";
import { setUiPrefs } from "../prefs";
import { useResolvedTheme, withThemeReveal } from "../theme";
import { Avatar, Count, IconButton, Shortcut, Tooltip } from "../ui";
import { mediaUrl } from "./api";
import { hm } from "./messages";
import { Poster } from "./Poster";
import type { HeadLite, HomeLink, LicenceInfo, ProjectCard } from "./types";

export type HomeSection = "home" | "projects" | "references" | "templates" | "heads" | "learn";

/** A head that counts as «подключена»: built-in, or a connected creative head (the Heads panel's rule, §5.8). */
export function isCreativeHead(h: HeadLite): boolean {
  return h.source === "built-in" || (h.source !== "suggested" && h.creative !== false);
}
const headOk = (h: HeadLite) => h.status === "ready" || h.status === "connected" || h.status === "configured";
/** Connected creative heads: the number on the rail and in Heads («10 подключено») is the same. */
export function connectedHeads(heads: readonly HeadLite[] | null | undefined): number {
  return heads?.filter((h) => isCreativeHead(h) && headOk(h)).length ?? 0;
}

// ── top bar ──

export function HomeTopBar({ crown, user, onSearch, onLink, inset, extra }: { crown: CrownState[]; user?: { name: string }; onSearch: () => void; onLink: (l: HomeLink) => void; inset: number; extra?: ReactNode }) {
  const { t } = useI18n();
  const tm = hm.useT();
  const { theme } = useResolvedTheme();
  return (
    <header className="gh-top" style={{ ["--wc-inset" as string]: `${inset}px` }}>
      <div className="gh-top-brand">
        <Lockup size={20} tone="primary" markTone="muted" crown={crown.length ? crown : undefined} introTarget />
      </div>
      <button type="button" className="gh-search" onClick={onSearch}>
        <Icon name="search" size={16} />
        <span>{t("nav.search.ph")}</span>
        <Shortcut combo="Ctrl+K" />
      </button>
      <div className="gh-top-end">
        {extra}
        <IconButton
          icon={theme === "dark" ? "sun" : "moon"}
          label={theme === "dark" ? tm("top.toLight") : tm("top.toDark")}
          onClick={(e) => withThemeReveal(() => setUiPrefs({ theme: theme === "dark" ? "light" : "dark" }), { x: e.clientX, y: e.clientY })}
        />
        {user && (
          <Tooltip label={tm("top.account", { name: user.name })}>
            <button type="button" className="gh-avatar-btn" aria-label={tm("top.account", { name: user.name })} onClick={() => onLink("account")}>
              <Avatar name={user.name} size="s" />
            </button>
          </Tooltip>
        )}
      </div>
    </header>
  );
}

// ── rail ──

interface RailItem {
  id: HomeSection;
  icon: IconName;
  label: string;
  end?: ReactNode;
}

export function HomeRail({
  section, onSection, heads, pinned, licence, onOpen, onLink,
}: {
  section: HomeSection;
  onSection: (s: HomeSection) => void;
  heads: HeadLite[] | null;
  pinned: ProjectCard[];
  licence: LicenceInfo | null;
  onOpen: (p: ProjectCard) => void;
  onLink: (l: HomeLink) => void;
}) {
  const { t } = useI18n();
  const tm = hm.useT();
  const connected = connectedHeads(heads);
  const working = heads?.filter((h) => h.working && isCreativeHead(h)).length ?? 0;
  const items: RailItem[] = [
    { id: "home", icon: "home", label: t("nav.home") },
    { id: "projects", icon: "projects", label: t("nav.projects") },
    { id: "references", icon: "references", label: t("nav.references") },
    { id: "templates", icon: "templates", label: t("nav.templates") },
    {
      id: "heads",
      icon: "heads",
      label: t("nav.heads"),
      end: heads ? (
        <span className="gh-rail-end">
          {working > 0 && <i className="gh-live-dot" aria-label={tm("rail.headsWorking")} />}
          <Count>{connected}</Count>
        </span>
      ) : undefined,
    },
    { id: "learn", icon: "learn", label: t("nav.learn") },
  ];
  return (
    <nav className="gh-rail" aria-label={tm("top.nav")}>
      <ul className="gh-rail-list">
        {items.map((it) => (
          <li key={it.id}>
            <button type="button" className="gh-rail-item" aria-current={section === it.id ? "page" : undefined} onClick={() => onSection(it.id)}>
              <Icon name={it.icon} size={20} active={section === it.id} />
              <span>{it.label}</span>
              {it.end}
            </button>
          </li>
        ))}
      </ul>

      {pinned.length > 0 && (
        <div className="gh-rail-pins">
          <div className="gh-rail-label">{t("nav.pinned")}</div>
          <ul className="gh-rail-list">
            {pinned.slice(0, 6).map((p) => (
              <li key={p.path}>
                <button type="button" className="gh-rail-item gh-rail-pin" onClick={() => onOpen(p)} title={p.name}>
                  <span className="gh-rail-thumb">
                    <Poster src={mediaUrl(p.thumb, p.modifiedAt)} aspect={p.width / Math.max(1, p.height)} hoverMotion="none" />
                  </span>
                  <span>{p.name}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="gh-rail-foot">
        {licence && <PlanChip licence={licence} onClick={() => onLink("activation")} />}
        <div className="gh-rail-tools">
          <IconButton icon="settings" label={t("common.settings")} kbd="Ctrl+," onClick={() => onLink("settings")} />
          <IconButton icon="help" label={t("common.help")} onClick={() => onLink("help")} />
          <span className="gh-prompt-spacer" />
          <IconButton icon="telegram" label={tm("rail.channel")} onClick={() => onLink("channel")} />
        </div>
      </div>
    </nav>
  );
}

// ── plan chip (§5.3): ouroboros ring + state + «Управлять» ──

export function PlanChip({ licence, onClick }: { licence: LicenceInfo; onClick: () => void }) {
  const { t, lang } = useI18n();
  const tm = hm.useT();
  const k = licence.kind;
  const tone = k === "expired" || k === "none" ? "danger" : k === "expiring" || k === "devices" || k === "offline" ? "warn" : "primary";
  let title: string;
  // sub: only what the title does not say (a date, the offline grace); the brand is in the rail already
  let sub: string | null = null;
  let action = t("plan.manage");
  switch (k) {
    case "trial":
      title = tm("plan.trialLeft", { n: licence.daysLeft });
      break;
    case "pro":
      title = tm("plan.proLeft", { n: licence.daysLeft });
      // short date: a rail slot never cuts a number (§7.2) — «до 3 нояб» · «3-noygacha» · «until 3 Nov»
      sub = licence.until ? tm("plan.until", { date: fmt.formatDate(lang, licence.until, "short") }) : null;
      break;
    case "expiring":
      title = t("plan.expiring", { n: licence.daysLeft });
      action = t("plan.renew");
      break;
    case "offline":
      // «Нет сети» / «ещё 6 дней»: the grace period, never next to the subscription date
      title = tm("plan.offline");
      sub = t("plan.left", { n: licence.offlineDaysLeft ?? 0 });
      break;
    case "devices":
      title = tm("plan.devices");
      break;
    case "expired":
      title = tm("plan.ended");
      action = t("plan.renew");
      break;
    default:
      title = tm("plan.none");
      action = t("act.activate");
  }
  const share = k === "expired" || k === "none" ? 0 : licence.share;
  return (
    <button type="button" className="gh-plan" data-tone={tone} onClick={onClick}>
      <Ouroboros value={share} size={28} tone={tone} />
      <span className="gh-plan-text">
        <b>{title}</b>
        <small>
          {sub && (
            <>
              <span>{sub}</span>
              <span className="gh-plan-dot" aria-hidden="true">·</span>
            </>
          )}
          <u>{action}</u>
        </small>
      </span>
    </button>
  );
}
