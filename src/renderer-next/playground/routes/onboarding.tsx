// #onboarding — first run (DESIGN §5.2) with mock callbacks.
//   #onboarding?motion=full&step=claude&claude=missing&desktop=available
//   #onboarding?step=channel&channel=t.me/neyrozumer   ·   #onboarding?step=done&card=pro
//   #onboarding?intro=1&motion=full                    the intro flies into the nest first
//   #onboarding?interests=shorts,telegram              pre-selected «Что вы снимаете?»
//   #onboarding?step=ask                               «Выделите — и спросите»: the sample project (Ctrl+Enter)
import { useState } from "react";
import { Intro } from "../../intro";
import { Onboarding, INTERESTS, STEPS, type Interest, type OnboardingResult, type StepId } from "../../onboarding";
import { Button, toast } from "../../ui";
import { hashParams, mockClaude, mockHeads, mockMember, wait } from "../io/shared";
import { pgIo } from "../io/messages";
import "../io/io.css";

export const meta = { title: "Онбординг (§5.2)", order: 3 };

export default function OnboardingRoute() {
  const q = hashParams();
  const tp = pgIo.useT();
  const [seq, setSeq] = useState(0);
  const [result, setResult] = useState<OnboardingResult | null>(null);
  const [intro, setIntro] = useState(q.get("intro") === "1");
  const step = q.get("step") as StepId | null;
  const interests = (q.get("interests") ?? "").split(",").filter((s): s is Interest => (INTERESTS as readonly string[]).includes(s));
  const claudeDelay = Number(q.get("delay") ?? 900);

  if (result) {
    return (
      <div className="io-result">
        <div className="io-result-box">
          <h1 className="g-display-s">{tp("finished")}</h1>
          <pre>{JSON.stringify({ ...result, claude: result.claude?.code.state ?? null, channel: result.channel?.handle ?? null }, null, 2)}</pre>
          <Button
            variant="primary"
            size="l"
            icon="refresh"
            onClick={() => {
              setResult(null);
              setSeq((s) => s + 1);
            }}
          >
            {tp("again")}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <>
      <Onboarding
        key={seq}
        member={mockMember()}
        initialStep={step && STEPS.includes(step) ? step : undefined}
        initialInterests={interests}
        initialChannel={q.get("channel") ?? undefined}
        checkClaude={async () => {
          await wait(claudeDelay);
          return mockClaude();
        }}
        connectDesktop={async () => {
          await wait(800);
          return q.get("desktopFail") ? { ok: false, message: "claude_desktop_config.json занят другим процессом" } : { ok: true };
        }}
        loginClaude={async () => {
          await wait(600);
          return { ok: true };
        }}
        heads={async () => {
          await wait(250);
          return mockHeads();
        }}
        onStudyChannel={(ch) => {
          toast({ tone: "agent", text: tp("study.toast", { handle: ch.handle }) });
        }}
        onShareCard={() => {
          toast({ tone: "ok", icon: "telegram", text: tp("share.toast") });
        }}
        onHowToConnect={(id) => toast({ text: tp("how.toast", { id }) })}
        copyText={(s) => navigator.clipboard?.writeText(s).catch(() => undefined)}
        onFinish={setResult}
      />
      {intro && <Intro full replay onDone={() => setIntro(false)} />}
    </>
  );
}
