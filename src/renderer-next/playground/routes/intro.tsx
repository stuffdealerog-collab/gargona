// #intro — the launch intro (DESIGN §5.1) replayed from the same markup index.html will carry, then
// the hand-off: the lock-up flies into the real Home top-bar lock-up (or the onboarding nest) while Home
// staggers in. The next screen mounts under the floor at ≈1850 ms (onPrepare), its entrance waits for
// the hand-off (onHandoff), and the intro holds its last frame until that screen is ready.
//   #intro?motion=full                       first run, lands on Home
//   #intro?motion=full&mode=short            a later launch (500 ms mark)
//   #intro?motion=full&target=onboarding     first run into onboarding
//   #intro?motion=reduce                     static lock-up, 600 ms cross-fade
//   #intro?motion=full&hold=1                stop on the resolved frame (no hand-off)
import { useState } from "react";
import { Intro } from "../../intro";
import { Onboarding } from "../../onboarding";
import { getUiPrefs, setUiPrefs } from "../../prefs";
import { Button } from "../../ui";
import { HomePlayground } from "../home-route";
import { hashParams, mockClaude, mockHeads, mockMember, wait } from "../io/shared";
import { pgIo } from "../io/messages";
import "../io/io.css";

export const meta = { title: "Интро (§5.1)", order: 2 };

export default function IntroRoute() {
  const q = hashParams();
  const tp = pgIo.useT();
  const [run, setRun] = useState(() => ({ seq: 0, full: q.get("mode") !== "short", target: q.get("target") === "onboarding" ? "onboarding" : "home" }));
  const [prepared, setPrepared] = useState(false);
  const [entered, setEntered] = useState(false);
  const [homeReady, setHomeReady] = useState(false);
  const [done, setDone] = useState(false);
  const hold = q.get("hold") === "1";

  const replay = (patch: Partial<typeof run>, motion?: "full" | "reduce") => {
    if (motion) setUiPrefs({ motion }, { persist: false });
    setPrepared(false);
    setEntered(false);
    setHomeReady(false);
    setDone(false);
    setRun((r) => ({ ...r, ...patch, seq: r.seq + 1 }));
  };

  return (
    <>
      {run.target === "onboarding" ? (
        // like the app: the first screen mounts under the floor, then its entrance runs under the flying mark
        prepared && <Onboarding
          key={`onb-${run.seq}`}
          member={mockMember()}
          checkClaude={async () => {
            await wait(700);
            return mockClaude();
          }}
          heads={mockHeads()}
          onFinish={() => replay({ target: "home" })}
        />
      ) : (
        prepared && <HomePlayground key={`home-${run.seq}`} holdEntrance={!entered} onReady={() => {
            performance.mark("intro:home-ready");
            setHomeReady(true);
          }} />
      )}
      {!done && (
        <Intro
          key={run.seq}
          full={run.full}
          replay
          ready={!hold && (run.target !== "home" || homeReady)}
          onPrepare={() => {
            performance.mark("intro:prepare");
            setPrepared(true);
          }}
          onHandoff={() => {
            performance.mark("intro:handoff");
            setEntered(true);
          }}
          onDone={() => setDone(true)}
        />
      )}
      {done && run.target === "home" && (
        <div className="io-dock">
          <Button size="m" variant="primary" icon="refresh" onClick={() => replay({ full: true }, "full")}>
            {tp("replay")}
          </Button>
          <Button size="m" variant="ghost" onClick={() => replay({ full: false }, "full")}>
            {tp("replay.short")}
          </Button>
          <Button size="m" variant="ghost" onClick={() => replay({ full: true }, "reduce")}>
            {tp("replay.static")}
          </Button>
          <Button size="m" variant="ghost" onClick={() => replay({ full: true, target: "onboarding" }, "full")}>
            {tp("replay.onb")}
          </Button>
          <Button
            size="m"
            variant="ghost"
            icon={getUiPrefs().theme === "light" ? "moon" : "sun"}
            onClick={() => setUiPrefs({ theme: document.documentElement.dataset.theme === "light" ? "dark" : "light" }, { persist: false })}
          >
            {tp("theme")}
          </Button>
        </div>
      )}
    </>
  );
}
