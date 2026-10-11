// #dossier — Style Dossier (DESIGN §5.4) as it appears in Home › Референсы and on the Board, with
// mock study results. Values are Claude's words, so the mock is written per language.
// Hash params: kind=telegram (a channel of posts: «Тон постов») · bare=1 (inside a host that titles
// it and already keeps it in References: no own header, no «Сохранить в референсы») · w=<px> (column width).
import { useEffect, useState } from "react";
import { StyleDossier, homeMessages, type StyleDossierData } from "../../home";
import { defineMessages, useLang, type Lang } from "../../i18n";
import { toast } from "../../ui";
import { fontsReady, footage, type Scene } from "../home-media";
import "../home-route.css";

export const meta = { title: "Досье стиля (§5.4)", order: 5 };

const pm = defineMessages(
  "pg-dossier",
  { use: "Claude пишет бриф и раскадровку по подходу «{title}»", rhythm: "Беру только ритм монтажа", frame: "Открываю момент {t}" },
  { use: "Claude «{title}» yondashuvi boʻyicha brif va raskadrovka yozmoqda", rhythm: "Faqat montaj ritmini olaman", frame: "{t} lahzasini ochaman" },
  { use: "Claude is writing the brief and storyboard from “{title}”", rhythm: "Taking only the editing rhythm", frame: "Opening the moment at {t}" },
);

type Copy = Omit<StyleDossierData, "frames" | "source" | "videos" | "posts" | "palette" | "rhythm"> & { rhythmNote: string; paletteNote: string };

const COPY: Record<Lang, Copy> = {
  ru: {
    rhythmNote: "к призыву ускоряется",
    hook: "вопрос в лоб в 0–1,5 с · лицо крупно · текст сверху",
    paletteNote: "холодная, высокий контраст",
    fonts: "≈ Montserrat 800 капсом, обводка 2 px",
    captions: "по слову, жёлтое выделение ударных",
    sound: "бит 120–128 BPM, свуши на склейках, речь −14 LUFS",
    structure: "хук → проблема → 3 факта → призыв (≈ 45 с)",
    tone: "коротко, с иронией, много цифр",
    approaches: [
      { id: "A", title: "Тот же темп, но без лица", text: "Скринкасты и титры вместо говорящей головы" },
      { id: "B", title: "Хук-загадка", text: "Первый кадр — вопрос без ответа, ответ на 0:20" },
      { id: "C", title: "Один длинный план", text: "Один план и 3 факта текстом поверх" },
    ],
  },
  uz: {
    rhythmNote: "chaqiriqqa yaqin tezlashadi",
    hook: "0–1,5 s ichida toʻgʻridan-toʻgʻri savol · yuz yaqindan · matn tepada",
    paletteNote: "sovuq, yuqori kontrast",
    fonts: "≈ Montserrat 800, bosh harflar, 2 px kontur",
    captions: "soʻzma-soʻz, urgʻuli soʻzlar sariq",
    sound: "120–128 BPM bit, kesimlarda svushlar, nutq −14 LUFS",
    structure: "xuk → muammo → 3 fakt → chaqiriq (≈ 45 s)",
    tone: "qisqa, kinoya bilan, raqamlar koʻp",
    approaches: [
      { id: "A", title: "Oʻsha temp, lekin yuzsiz", text: "Gapiruvchi bosh oʻrniga skrinkast va titrlar" },
      { id: "B", title: "Topishmoq-xuk", text: "Birinchi kadr — javobsiz savol, javob 0:20 da" },
      { id: "C", title: "Bitta uzun plan", text: "Bitta plan va ustida 3 fakt matn bilan" },
    ],
  },
  en: {
    rhythmNote: "speeds up towards the call to action",
    hook: "a blunt question in 0–1.5 s · close-up face · text on top",
    paletteNote: "cool, high contrast",
    fonts: "≈ Montserrat 800 caps, 2 px outline",
    captions: "word by word, stressed words in yellow",
    sound: "120–128 BPM beat, swooshes on cuts, speech at −14 LUFS",
    structure: "hook → problem → 3 facts → call to action (≈ 45 s)",
    tone: "short, ironic, lots of numbers",
    approaches: [
      { id: "A", title: "Same pace, no face", text: "Screencasts and titles instead of a talking head" },
      { id: "B", title: "Riddle hook", text: "The first frame asks a question; the answer lands at 0:20" },
      { id: "C", title: "One long take", text: "A single shot with three facts as text on top" },
    ],
  },
};

const FRAMES: { scene: Scene; time: number }[] = [
  { scene: "talk", time: 1.2 },
  { scene: "tech", time: 7.5 },
  { scene: "talk", time: 14 },
  { scene: "city", time: 22.4 },
  { scene: "tech", time: 31 },
  { scene: "neon", time: 44.8 },
];

function query(): URLSearchParams {
  const h = location.hash;
  const i = h.indexOf("?");
  return new URLSearchParams(i >= 0 ? h.slice(i + 1) : "");
}

export default function DossierRoute() {
  const lang = useLang();
  const q = query();
  const telegram = q.get("kind") === "telegram";
  const bare = q.get("bare") === "1";
  const colW = Number(q.get("w")) || undefined;
  const tp = pm.useT();
  const [data, setData] = useState<StyleDossierData | null>(null);
  useEffect(() => {
    let live = true;
    void fontsReady().then(() => {
      if (!live) return;
      const c = COPY[lang];
      setData({
        source: { kind: telegram ? "telegram" : "youtube", handle: "@gargona_app" },
        videos: 6,
        posts: 50,
        rhythm: { bars: [2, 3, 5, 7, 5, 3, 2, 1, 2, 6, 8, 6, 3], secondsPerCut: 1.8, note: c.rhythmNote },
        hook: c.hook,
        palette: { colors: ["#0E1A2B", "#1F6FEB", "#F2F4F8", "#FFD43B", "#FF5A36"], note: c.paletteNote },
        fonts: c.fonts,
        captions: c.captions,
        sound: c.sound,
        structure: c.structure,
        tone: c.tone,
        frames: FRAMES.map((f, i) => ({ src: footage({ scene: f.scene, w: 176, h: 99, seed: 120 + i, t: (i % 5) / 4 }), time: f.time, source: "@gargona_app" })),
        approaches: c.approaches,
      });
    });
    return () => {
      live = false;
    };
  }, [lang]);
  return (
    <div className="pg-home pg-dossier">
      <main className="g-island pg-dossier-island">
        <div className="pg-dossier-col" style={colW ? { maxWidth: colW, padding: "48px 16px" } : undefined}>
          {data && (
            <StyleDossier
              data={data}
              hideHeader={bare}
              onUse={(a) => toast({ tone: "agent", text: tp("use", { title: a.title }) })}
              onRhythmOnly={() => toast({ tone: "info", text: tp("rhythm") })}
              onSave={bare ? undefined : () => toast({ tone: "ok", text: homeMessages.t("ds.saved") })}
              onFrame={(f) => toast({ tone: "info", text: tp("frame", { t: String(f.time) }) })}
            />
          )}
        </div>
      </main>
    </div>
  );
}
