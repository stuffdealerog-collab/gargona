// #new-project — the New Project sheet (DESIGN §5.4) over Home, on a mock engine.
//   #new-project (Из идеи) · ?sheet=ref&refs=https://youtube.com/@gargona_app,https://t.me/gargona_app
//   · ?sheet=template&tpl=interview-short · ?sheet=blank&files=1 · ?prompt=… · ?fmt=16:9
import { HomePlayground, sheetFromQuery } from "../home-route";

export const meta = { title: "Новый проект (§5.4)", order: 4 };

export default function NewProjectRoute() {
  return <HomePlayground sheet={sheetFromQuery("idea")} />;
}
