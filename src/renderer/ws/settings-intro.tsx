// «Посмотреть интро ещё раз» (Settings › О программе): the launch intro (DESIGN §5.1) replayed from
// the same boot markup, in its own small React root so it outlives the Settings sheet.
import { createRoot } from "react-dom/client";
import { Intro } from "../../renderer-next/intro";

let active = false;

export function replayIntro(): void {
  if (active) return;
  active = true;
  const host = document.createElement("div");
  host.dataset.introReplay = "";
  document.body.appendChild(host);
  const root = createRoot(host);
  const done = () => {
    active = false;
    window.setTimeout(() => {
      root.unmount();
      host.remove();
    }, 0);
  };
  root.render(<Intro full replay ready onDone={done} />);
}
