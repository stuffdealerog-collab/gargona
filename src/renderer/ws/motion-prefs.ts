// Motion presets and «Скрыть змею» from anywhere (Settings › Внешний вид, the palette, the Claude line).
// Note 27 §1.3 and §2.3: a preset brings its companions — «Студийный»: the snake at «Быстро», «Следить»
// off; «Обычный»: «Обычно», «Следить» on; «Выкл»: the snake becomes highlights (presence "auto").
// «Скрыть змею» leaves «Только подсветка» (presence "highlights") and remembers what was there — «Авто»,
// «Змея» or «Курсор»; «Показать» brings exactly that back, never overwriting the creator's own choice.
import { getUiPrefs, setUiPrefs, type MotionPreset } from "../../renderer-next";
import { getState, setPrefs, type Prefs } from "../store";

type Presence = Prefs["presence"];

export function setMotionPreset(p: MotionPreset): void {
  if (getUiPrefs().motion !== p) setUiPrefs({ motion: p });
  if (p === "studio") setPrefs({ presenceTempo: "fast", timelineFollow: false });
  else if (p === "full") setPrefs({ presenceTempo: "normal", timelineFollow: true });
}

/** The snake is hidden: only highlights, or nothing («Курсор» is the snake in its small form). */
export function snakeHidden(p: Presence = getState().prefs.presence): boolean {
  return p === "highlights" || p === "off";
}

export function setSnakeHidden(hidden: boolean): void {
  const { presence, presenceBeforeHide } = getState().prefs;
  if (hidden) {
    if (!snakeHidden(presence)) setPrefs({ presence: "highlights", presenceBeforeHide: presence });
    return;
  }
  if (!snakeHidden(presence)) return;
  const back: Presence = presenceBeforeHide && !snakeHidden(presenceBeforeHide) ? presenceBeforeHide : "auto";
  setPrefs({ presence: back, presenceBeforeHide: undefined });
}
