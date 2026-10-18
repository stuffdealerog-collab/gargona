// #activation — the Gargona subscription (DESIGN §5.13) with a scripted LicenseClient.
//   view   = screen (full window) · settings (Settings › Подписка) · chips (plan chip, toolbar pill,
//            workspace bar, member cards, QR) · card (member card flip)
//   state  = none · trial · active · expiring · expired · offline · offline-ended · devices
//   tg     = success · trial · slow · expire · devices · offline · denied · flaky
//   rpc=1  drives the screen through window.gargona.rpc (createRpcLicenseClient) instead of the client
//   chrome=0 hides the dev dock (for screenshots) · plus theme / lang / motion from the playground
// Keys to try: GRG-ABCD-EFGH-2K7Q (works) · …BAD… (bad key) · …USED… · …LIMT… (devices) · …NETW…
import { useEffect, useMemo, useState, type CSSProperties } from "react";
import {
  Activation,
  createRpcLicenseClient,
  deriveLicenseView,
  LicenseNotice,
  MemberCard,
  PlanChip,
  QrCode,
  SubscriptionSettings,
  useLicenseLabels,
  type ActivationLinks,
  type LicenseClient,
} from "../../activation";
import { checkDictionaries, defineMessages, useI18n, LANGS, LANG_LABEL } from "../../i18n";
import { Icon, type IconName } from "../../icons";
import { setUiPrefs, useUiPrefs } from "../../prefs";
import { useResolvedTheme } from "../../theme";
import { Button, IconButton, Segmented, Select, toast } from "../../ui";
import { createMockLicenseClient, mockLicenseStatus, MOCK_STATES, MOCK_TG, registerLicenseRpc, type MockLicenseState, type MockTgScenario } from "../license-mock";
import "./activation-route.css";

export const meta = { title: "Активация подписки (§5.13)", order: 50 };

type View = "screen" | "settings" | "chips" | "card";
const VIEWS: readonly View[] = ["screen", "settings", "chips", "card"];

const LINKS: ActivationLinks = {
  buy: "https://gargona.example/pricing",
  account: "https://gargona.example/app/devices",
  support: { label: "gargona.example/app/help", url: "https://gargona.example/app/help" },
  channel: "https://t.me/gargona_app",
};

// Settings sheet navigation (mock chrome around the inline variant, §5.12)
const sm = defineMessages(
  "pg-settings",
  { general: "Общие", look: "Внешний вид", claude: "Claude", edit: "Монтаж", heads: "Головы", keys: "Горячие клавиши", sub: "Подписка", about: "О программе", title: "Настройки" },
  { general: "Umumiy", look: "Koʻrinish", claude: "Claude", edit: "Montaj", heads: "Boshlar", keys: "Tezkor tugmalar", sub: "Obuna", about: "Dastur haqida", title: "Sozlamalar" },
  { general: "General", look: "Appearance", claude: "Claude", edit: "Editing", heads: "Heads", keys: "Shortcuts", sub: "Subscription", about: "About", title: "Settings" },
);

function query(): URLSearchParams {
  const h = location.hash;
  const i = h.indexOf("?");
  return new URLSearchParams(i >= 0 ? h.slice(i + 1) : "");
}

function pick<T extends string>(list: readonly T[], v: string | null, d: T): T {
  return v && (list as readonly string[]).includes(v) ? (v as T) : d;
}

function setQuery(patch: Record<string, string>) {
  const q = query();
  for (const [k, v] of Object.entries(patch)) q.set(k, v);
  history.replaceState(null, "", `#activation?${q.toString()}`);
}

export default function ActivationRoute() {
  const { lang } = useI18n();
  const q0 = query();
  const [view, setView] = useState<View>(pick(VIEWS, q0.get("view"), "screen"));
  const [state, setState] = useState<MockLicenseState>(pick(MOCK_STATES, q0.get("state"), "none"));
  const [tg, setTg] = useState<MockTgScenario>(pick(MOCK_TG, q0.get("tg"), "success"));
  const [run, setRun] = useState(0);
  const chrome = q0.get("chrome") !== "0";
  const viaRpc = q0.get("rpc") === "1";
  const confirmAfter = q0.get("confirm") ? Number(q0.get("confirm")) : undefined;
  const ttl = q0.get("ttl") ? Number(q0.get("ttl")) : undefined;

  const client: LicenseClient = useMemo(() => {
    const mock = createMockLicenseClient({ state, tg, lang, confirmAfter, ttl });
    if (!viaRpc) return mock;
    registerLicenseRpc(mock);
    return createRpcLicenseClient();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, tg, lang, run, viaRpc]);

  const openExternal = (url: string) => toast({ text: url, icon: "external" });

  // dev check: placeholders, plural shapes and Uzbek ʻ / ʼ in this screen's dictionaries
  useEffect(() => {
    const problems = checkDictionaries().filter((p) => p.includes("activation/") || p.includes("pg-settings/"));
    if (problems.length) console.error(`i18n (activation): ${problems.join("; ")}`);
    else console.info("i18n (activation): ok");
  }, []);

  return (
    <div className="pga" data-view={view}>
      {view === "screen" && (
        <Activation
          key={`${state}-${tg}-${run}-${lang}`}
          client={client}
          links={LINKS}
          openExternal={openExternal}
          onDone={() => toast({ text: "→ #home", tone: "ok" })}
          onReadOnly={() => toast({ text: "→ #home (read-only)", icon: "eye" })}
          onShare={() => toast({ text: "t.me/share/url?url=…", icon: "telegram" })}
        />
      )}
      {view === "settings" && <SettingsMock key={`${state}-${tg}-${run}-${lang}`} client={client} openExternal={openExternal} />}
      {view === "chips" && <Gallery />}
      {view === "card" && <CardStage key={run} />}
      {chrome && (
        <DevDock
          view={view}
          state={state}
          tg={tg}
          onView={(v) => {
            setView(v);
            setQuery({ view: v });
          }}
          onState={(s) => {
            setState(s);
            setQuery({ state: s });
          }}
          onTg={(s) => {
            setTg(s);
            setQuery({ tg: s });
          }}
          onRestart={() => setRun((r) => r + 1)}
        />
      )}
    </div>
  );
}

// ── Settings › Подписка inside a mock Settings sheet ──

function SettingsMock({ client, openExternal }: { client: LicenseClient; openExternal(url: string): void }) {
  const tm = sm.useT();
  const { t } = useI18n();
  const nav: { id: keyof typeof NAV_ICON; icon: IconName }[] = (Object.keys(NAV_ICON) as (keyof typeof NAV_ICON)[]).map((id) => ({ id, icon: NAV_ICON[id] }));
  return (
    <div className="pga-settings-scrim">
      <div className="pga-settings" role="dialog" aria-label={tm("title")}>
        <nav className="pga-settings-nav" aria-label={tm("title")}>
          <div className="pga-settings-nav-title">{tm("title")}</div>
          {nav.map((n) => (
            <a key={n.id} href="#activation" aria-current={n.id === "sub" ? "page" : undefined} onClick={(e) => e.preventDefault()}>
              <Icon name={n.icon} size={16} active={n.id === "sub"} />
              {tm(n.id)}
            </a>
          ))}
        </nav>
        <div className="pga-settings-body" data-scroll="">
          <IconButton className="pga-settings-close" icon="close" label={t("common.close")} />
          <SubscriptionSettings client={client} links={LINKS} openExternal={openExternal} onShare={() => toast({ text: "t.me/share/url?url=…", icon: "telegram" })} onSignedOut={() => toast({ text: "signOut()", icon: "info" })} />
        </div>
      </div>
    </div>
  );
}

const NAV_ICON = { general: "settings", look: "palette", claude: "coil", edit: "scissors", heads: "heads", keys: "keyboard", sub: "card", about: "info" } as const satisfies Record<string, IconName>;

// ── gallery: plan chip on the Home rail, toolbar pill, workspace bar, member cards, QR ──

function Gallery() {
  const { lang, t } = useI18n();
  const labels = useLicenseLabels();
  const views = useMemo(() => MOCK_STATES.map((s) => ({ s, v: deriveLicenseView(mockLicenseStatus(s, lang)) })), [lang]);
  const open = () => toast({ text: "→ Activation / Settings › Подписка", icon: "card" });
  return (
    <div className="pga-gallery" data-scroll="">
      <section className="pga-sec">
        <h2 className="pga-h">PlanChip · rail</h2>
        <div className="pga-rails">
          {views.map(({ s, v }) => (
            <div key={s} className="pga-rail">
              <span className="pga-tag">{s}</span>
              <div className="pga-rail-sep" />
              <PlanChip view={v} onOpen={open} />
              <div className="pga-rail-tools">
                <IconButton icon="settings" label={t("common.settings")} tooltip={false} />
                <IconButton icon="help" label={t("common.help")} tooltip={false} />
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="pga-sec">
        <h2 className="pga-h">PlanChip · pill (toolbar ⋯)</h2>
        <div className="pga-toolbar">
          {views
            .filter(({ v }) => v.state !== "trial" && v.state !== "active")
            .map(({ s, v }) => (
              <span key={s} className="pga-pill-cell">
                <PlanChip view={v} variant="pill" onOpen={open} />
              </span>
            ))}
        </div>
      </section>

      <section className="pga-sec">
        <h2 className="pga-h">LicenseNotice · bar (workspace, read-only)</h2>
        <div className="pga-bars">
          {views
            .filter(({ v }) => v.state === "expired" || v.state === "offline" || v.state === "devices" || v.state === "expiring")
            .map(({ s, v }) => (
              <div key={s} className="pga-bar-island">
                <LicenseNotice view={v} variant="bar" onRenew={open} onOpenAccount={open} onCheckAgain={open} />
              </div>
            ))}
        </div>
      </section>

      <section className="pga-sec">
        <h2 className="pga-h">MemberCard</h2>
        <div className="pga-cards">
          {(["trial", "active", "expiring"] as const).map((s) => {
            const card = labels.card(deriveLicenseView(mockLicenseStatus(s, lang)));
            return card ? <MemberCard key={s} {...card} /> : null;
          })}
        </div>
      </section>

      <section className="pga-sec">
        <h2 className="pga-h">QrCode</h2>
        <div className="pga-qrs">
          <QrCode value="https://t.me/gargona_bot?start=link_K7Q2MX" size={96} />
          <QrCode value="https://t.me/gargona_bot?start=link_K7Q2MX" size={120} />
          <QrCode value="https://t.me/gargona_bot?start=link_K7Q2MX" size={148} />
          <QrCode value="https://t.me/gargona_bot?start=link_K7Q2MX" size={148} logo={false} ecc="M" />
          <QrCode value="https://gargona.example/activate?code=K7Q2MX&utm_source=app&utm_medium=desktop&lang=uz" size={148} />
        </div>
      </section>
    </div>
  );
}

// ── one member card, replayable flip ──

function CardStage() {
  const { lang } = useI18n();
  const labels = useLicenseLabels();
  const [n, setN] = useState(0);
  const card = labels.card(deriveLicenseView(mockLicenseStatus("active", lang)));
  return (
    <div className="pga-cardstage">
      {card && <MemberCard key={n} {...card} flipIn flipEvery flipDelay={300} />}
      <Button variant="ghost" icon="refresh" onClick={() => setN((x) => x + 1)}>
        flip
      </Button>
    </div>
  );
}

// ── dev dock (playground only) ──

function DevDock(props: { view: View; state: MockLicenseState; tg: MockTgScenario; onView(v: View): void; onState(s: MockLicenseState): void; onTg(s: MockTgScenario): void; onRestart(): void }) {
  const prefs = useUiPrefs();
  const theme = useResolvedTheme().theme;
  const { lang } = useI18n();
  const [open, setOpen] = useState(true);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && e.code === "KeyD") setOpen((o) => !o);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  void prefs;
  if (!open) {
    return <IconButton className="pga-dock-fab" icon="sliders" label="Dev dock (Alt+D)" onClick={() => setOpen(true)} />;
  }
  const style = { "--dock-w": "300px" } as CSSProperties;
  return (
    <aside className="pga-dock" style={style} aria-label="Playground controls">
      <div className="pga-dock-head">
        <span>#activation</span>
        <IconButton icon="close" size="s" label="Hide (Alt+D)" tooltip={false} onClick={() => setOpen(false)} />
      </div>
      <label className="pga-dock-row">
        <span>view</span>
        <Segmented size="s" label="view" value={props.view} onChange={props.onView} options={VIEWS.map((v) => ({ value: v, label: v }))} />
      </label>
      <label className="pga-dock-row">
        <span>state</span>
        <Select size="s" label="state" value={props.state} onChange={props.onState} options={MOCK_STATES.map((s) => ({ value: s, label: s }))} />
      </label>
      <label className="pga-dock-row">
        <span>telegram</span>
        <Select size="s" label="telegram" value={props.tg} onChange={props.onTg} options={MOCK_TG.map((s) => ({ value: s, label: s }))} />
      </label>
      <label className="pga-dock-row">
        <span>theme</span>
        <Segmented size="s" label="theme" value={theme} onChange={(v) => setUiPrefs({ theme: v }, { persist: false })} options={[{ value: "dark", icon: "moon", title: "dark" }, { value: "light", icon: "sun", title: "light" }]} />
      </label>
      <label className="pga-dock-row">
        <span>lang</span>
        <Segmented size="s" label="lang" value={lang} onChange={(v) => setUiPrefs({ lang: v }, { persist: false })} options={LANGS.map((l) => ({ value: l, label: l, title: LANG_LABEL[l] }))} />
      </label>
      <Button size="s" icon="refresh" onClick={props.onRestart}>
        restart flow
      </Button>
      <p className="pga-dock-note">keys: …BAD… · …USED… · …LIMT… · …NETW… · else OK</p>
    </aside>
  );
}
