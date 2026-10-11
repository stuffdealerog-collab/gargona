// #setup — «Подготовка студии» (components), the update pill, «Нужен FFmpeg» and the onboarding's
// «Установить Claude Code» on a mock bridge (./setup-mock.ts).
//   #setup?scene=missing|ffmpeg42|model|error|ready|busy-ready  &queue=1 (queue the needed ones)
//   #setup?live=1&speed=2&fail=ffmpeg       a simulated run · &mode=overlay · &intro=1 (boot intro flies in)
//   #setup?view=home&scene=missing&upd=ready   Home with the notice and the pill
//   #setup?view=need&reason=export             «Нужен FFmpeg»
//   #setup?view=onboarding&claude=missing      the Claude step with the one-click install
//   #setup?view=bar&upd=ready|downloading&scene=busy-ready   the toolbar strip
import { useEffect, useMemo, useState } from "react";
import { Intro } from "../../intro";
import { Home, type LearnItem, type TemplateItem } from "../../home";
import { checkDictionaries, useLang } from "../../i18n";
import { Onboarding, type OnboardingResult } from "../../onboarding";
import { FfmpegNeeded, FfmpegNotice, RECOMMENDED, Setup, SetupStatus, cancelComponent, getComponents, installComponent, installMany, requestFfmpeg, useComponent } from "../../setup";
import { Mark } from "../../brand";
import { Button, toast } from "../../ui";
import { installHomeMock, mockLearn, mockTemplates, MOCK_USER } from "../home-mock";
import { hashParams, mockClaude, mockHeads, mockMember, wait } from "../io/shared";
import { installSetupMock } from "../setup-mock";
import "../io/io.css";
import "../home-route.css";
import "../setup-route.css";

export const meta = { title: "Подготовка студии · компоненты, обновления", order: 8 };

const q = hashParams();
// dev: window.__i18nCheck() lists placeholder / plural / apostrophe problems in every loaded dictionary
(window as unknown as { __i18nCheck: () => string[] }).__i18nCheck = checkDictionaries;
installSetupMock({ packaged: true });
if (q.get("view") === "home") installHomeMock();

function ScreenView() {
  const [intro, setIntro] = useState(q.get("intro") === "1");
  const [held, setHeld] = useState(q.get("intro") === "1");
  const [seq, setSeq] = useState(0);
  useEffect(() => {
    if (q.get("queue") === "1") void installMany(RECOMMENDED);
  }, []);
  return (
    <>
      <Setup
        key={seq}
        mode={q.get("mode") === "overlay" ? "overlay" : "boot"}
        holdEntrance={held}
        onDone={() => {
          toast({ tone: "info", text: "→ onboarding / Home" });
          window.setTimeout(() => setSeq((s) => s + 1), 900);
        }}
      />
      {intro && <Intro full replay ready onPrepare={() => setHeld(true)} onHandoff={() => setHeld(false)} onDone={() => setIntro(false)} />}
    </>
  );
}

function HomeView() {
  const lang = useLang();
  const [data, setData] = useState<{ t: TemplateItem[]; l: LearnItem[] } | null>(null);
  useEffect(() => {
    void Promise.all([mockTemplates(lang), mockLearn(lang)]).then(([t, l]) => setData({ t, l }));
  }, [lang]);
  if (!data) return <div className="pg-home-wait" />;
  return (
    <div className="pg-home">
      <Home
        key={lang}
        user={MOCK_USER[lang]}
        licence={{ kind: "pro", daysLeft: 23, share: 23 / 30, until: Date.now() + 23 * 86400000 }}
        claudeReady
        templates={data.t}
        learn={data.l}
        version="0.2.0"
        entrance={false}
        onOpened={() => undefined}
        topBarExtra={<SetupStatus onOpenComponents={() => toast({ text: "Настройки › Компоненты" })} />}
        notice={<FfmpegNotice onInstall={() => void installComponent("ffmpeg")} />}
      />
    </div>
  );
}

function BarView() {
  return (
    <div className="pg-setup-bar">
      <header className="pg-setup-bar-in">
        <Mark size={18} tone="muted" />
        <span className="pg-setup-bar-title">Интро канала</span>
        <span style={{ flex: 1 }} />
        <SetupStatus onOpenComponents={() => toast({ text: "Настройки › Компоненты" })} />
        <SetupStatus compact />
        <Button variant="primary" size="l" icon="export">
          Экспорт
        </Button>
      </header>
    </div>
  );
}

function NeedView() {
  const reason = q.get("reason") === "export" ? "export" : "import";
  useEffect(() => requestFfmpeg(reason), [reason]);
  return (
    <div className="pg-setup-need">
      <Button onClick={() => requestFfmpeg(reason)}>Нужен FFmpeg</Button>
      <FfmpegNeeded onExport={() => toast({ text: "→ Экспорт" })} />
    </div>
  );
}

function OnboardingView() {
  const claude = useComponent("claude");
  const [result, setResult] = useState<OnboardingResult | null>(null);
  const install = useMemo(
    () => ({
      info: claude,
      start: () => void installComponent("claude"),
      cancel: () => void cancelComponent("claude"),
    }),
    [claude],
  );
  if (result) return <pre style={{ padding: 24 }}>{JSON.stringify(result.claude, null, 2)}</pre>;
  return (
    <Onboarding
      member={mockMember()}
      initialStep="claude"
      checkClaude={async () => {
        await wait(600);
        // after the one-click install the CLI is found but not signed in yet (Root.checkClaude does the same)
        return getComponents().byId.claude.state === "ready" ? mockClaude(new URLSearchParams("claude=signin&desktop=available")) : mockClaude();
      }}
      claudeInstall={install}
      loginClaude={async () => {
        await wait(500);
        return { ok: true };
      }}
      heads={async () => mockHeads()}
      copyText={(s) => navigator.clipboard?.writeText(s).catch(() => undefined)}
      onFinish={setResult}
    />
  );
}

export default function SetupRoute() {
  const view = q.get("view");
  if (view === "home") return <HomeView />;
  if (view === "bar") return <BarView />;
  if (view === "need") return <NeedView />;
  if (view === "onboarding") return <OnboardingView />;
  return <ScreenView />;
}
