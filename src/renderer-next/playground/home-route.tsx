// Shared playground host for #home and #new-project: mock engine, generated posters, fake Windows
// title-bar buttons (the real app draws them with titleBarOverlay), and toasts that say what the
// app would do. Hash params: projects=N · recovered=0 · licence=pro|trial|expiring|expired|offline|devices|none
// · claude=missing · view=projects · list=1 · size=s|m|l · checklist=hidden|2 · sheet=idea|ref|template|blank
// · prompt=… · refs=url,url · fmt=16:9 · entrance=0 · slow=1
import { useEffect, useMemo, useState } from "react";
import { Home, homeMessages, setHomeState, CHECKLIST, type HomeLink, type LearnItem, type LicenceInfo, type NewProjectInit, type OpenedProject, type TemplateItem, type FormatId } from "../home";
import { checkDictionaries, defineMessages, useLang } from "../i18n";
import { toast } from "../ui";
import { installHomeMock, mockLearn, mockTemplates, MOCK_USER } from "./home-mock";
import { mockLicence } from "./mock";
import "./home-route.css";

installHomeMock();
// dev: window.__i18nCheck() lists placeholder / plural / apostrophe problems in every loaded dictionary
(window as unknown as { __i18nCheck: () => string[] }).__i18nCheck = checkDictionaries;

const pm = defineMessages(
  "pg-home",
  {
    opened: "Открыт «{name}». Здесь приложение покажет проект.",
    created: "Создан «{name}» · {mode} · {layout}",
    link: "Переход из Главной: {to}",
    learn: "Урок «{title}» откроется в браузере",
  },
  {
    opened: "«{name}» ochildi. Bu yerda ilova loyihani koʻrsatadi.",
    created: "«{name}» yaratildi · {mode} · {layout}",
    link: "Bosh sahifadan oʻtish: {to}",
    learn: "«{title}» darsi brauzerda ochiladi",
  },
  {
    opened: "Opened “{name}”. The app shows the project here.",
    created: "Created “{name}” · {mode} · {layout}",
    link: "Leaving Home: {to}",
    learn: "The lesson “{title}” opens in the browser",
  },
);

function q(name: string): string | null {
  const h = location.hash;
  const i = h.indexOf("?");
  return i >= 0 ? new URLSearchParams(h.slice(i + 1)).get(name) : null;
}

/** Hash params that set local Home state once (size, list view, checklist progress). */
function applyHomeQuery() {
  // deterministic playground: local pins start empty (the mock engine pins two projects itself)
  setHomeState({ pins: q("pins")?.split(",").filter(Boolean) ?? [] });
  const size = q("size");
  if (size === "s" || size === "m" || size === "l") setHomeState({ size });
  setHomeState({ view: q("list") === "1" ? "list" : "grid" });
  const chk = q("checklist");
  if (chk === "hidden") setHomeState({ checklist: { done: [], hidden: true } });
  else setHomeState({ checklist: { done: CHECKLIST.slice(0, chk === null ? 1 : Number(chk)), hidden: false } });
}

export function HomePlayground({ sheet, holdEntrance, onReady }: { sheet?: NewProjectInit; holdEntrance?: boolean; onReady?: () => void }) {
  const lang = useLang();
  const tp = pm.useT();
  const [templates, setTemplates] = useState<TemplateItem[] | undefined>();
  const [learn, setLearn] = useState<LearnItem[] | undefined>();
  const [ready, setReady] = useState(false);
  useMemo(applyHomeQuery, []);

  useEffect(() => {
    let live = true;
    void Promise.all([mockTemplates(lang), mockLearn(lang)]).then(([t, l]) => {
      if (!live) return;
      setTemplates(t);
      setLearn(l);
      setReady(true);
    });
    return () => {
      live = false;
    };
    // onReady is a mount-time callback
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lang]);

  // «ready» for the intro = Home has committed AND its first burst of work (posters, the project list)
  // is over: two idle periods. The intro holds its resolved frame until then, so the flight never stutters.
  useEffect(() => {
    if (!ready || !onReady) return;
    let live = true;
    const idle = (fn: () => void) => (window.requestIdleCallback ? window.requestIdleCallback(fn, { timeout: 700 }) : window.setTimeout(fn, 120));
    requestAnimationFrame(() => idle(() => requestAnimationFrame(() => idle(() => live && onReady()))));
    return () => {
      live = false;
    };
    // fires once per mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  const licence: LicenceInfo | null = useMemo(() => {
    const l = mockLicence();
    return { kind: l.kind, daysLeft: l.daysLeft, share: l.share, until: l.until, offlineDaysLeft: l.offlineDaysLeft };
  }, []);

  const onOpened = (r: OpenedProject) => {
    if (r.source === "open") toast({ tone: "info", text: tp("opened", { name: r.card?.name ?? "" }) });
    else if (r.source === "recover") toast({ tone: "ok", text: homeMessages.t("rec.restored", { name: r.project?.name ?? "" }) });
    else toast({ tone: "agent", text: tp("created", { name: r.project?.name ?? "", mode: r.intent?.mode ?? "", layout: r.intent?.layout ?? "" }) });
  };

  if (!ready) return <div className="pg-home-wait" />;
  return (
    <div className="pg-home">
      <Home
        key={lang}
        user={MOCK_USER[lang]}
        licence={licence}
        claudeReady={q("claude") !== "missing"}
        defaultFormat={(q("fmt") as FormatId | null) ?? "9:16"}
        templates={templates}
        learn={learn}
        version="1.0"
        canDictate
        entrance={q("entrance") !== "0"}
        holdEntrance={holdEntrance}
        initialSection={q("view") === "projects" ? "projects" : "home"}
        initialSheet={sheet}
        onOpened={onOpened}
        onLink={(to: HomeLink) => toast({ tone: "info", text: tp("link", { to }) })}
        onLearn={(l) => toast({ tone: "info", text: tp("learn", { title: l.title }) })}
      />
      <div className="pg-wc" aria-hidden="true">
        <span>
          <svg viewBox="0 0 10 10" width="10" height="10"><path d="M0 5h10" stroke="currentColor" /></svg>
        </span>
        <span>
          <svg viewBox="0 0 10 10" width="10" height="10"><rect x=".5" y=".5" width="9" height="9" fill="none" stroke="currentColor" /></svg>
        </span>
        <span>
          <svg viewBox="0 0 10 10" width="10" height="10"><path d="M0 0l10 10M10 0L0 10" stroke="currentColor" /></svg>
        </span>
      </div>
    </div>
  );
}

/** Sheet init from the hash (#new-project?sheet=ref&refs=…). */
export function sheetFromQuery(fallback: NewProjectInit["mode"] | null): NewProjectInit | undefined {
  const mode = (q("sheet") as NewProjectInit["mode"] | null) ?? fallback;
  if (!mode) return undefined;
  const refs = q("refs")?.split(",").filter(Boolean);
  return {
    mode,
    format: (q("fmt") as FormatId | null) ?? undefined,
    prompt: q("prompt") ?? undefined,
    refs,
    templateId: q("tpl") ?? undefined,
    pickFiles: q("files") === "1",
  };
}
