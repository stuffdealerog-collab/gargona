// Reader of docs/bench/briefs.md: brief id, group (А–Г, or C for the variant C briefs), pilot flag,
// format (width × height), sources and the exact prompt text the operator pastes (README §3 p. 2).
import fs from "node:fs";
import crypto from "node:crypto";

/** The delivery line appended to the prompt (README §3 p. 2). `runDir` is the run folder as typed. */
export function deliveryLine(env, runDir, { threeClips = false } = {}) {
  const gargona = env !== "B";
  const out = (name) => (gargona ? `${runDir}/out/${name}` : `out/${name}`);
  if (threeClips) {
    return gargona
      ? `Экспортируй три клипа в ${out("final-1.mp4")}, final-2.mp4 и final-3.mp4`
      : `Сдай три клипа в ${out("final-1.mp4")}, ${out("final-2.mp4")} и ${out("final-3.mp4")}`;
  }
  return gargona ? `Экспортируй итог в ${out("final.mp4")}` : `Сдай итог в ${out("final.mp4")}`;
}

export function parseBriefs(text) {
  const briefs = [];
  let group = null;
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const g = line.match(/^###\s+([А-ЯA-Z])\.\s/);
    if (g) group = g[1];
    if (/^##\s+4\./.test(line)) group = "C";
    const h = line.match(/^\*\*([BC]\d{1,2})\s+·\s+(.+?)\*\*\s*$/);
    if (!h) continue;
    const id = h[1];
    const parts = h[2].split("·").map((s) => s.trim());
    const pilot = parts[0] === "пилот";
    const title = pilot ? parts.slice(1).join(" · ") : parts.join(" · ");
    const formatLine = lines[i + 1] ?? "";
    const size = formatLine.match(/(\d{3,4})\s*×\s*(\d{3,4})/);
    const sources = (formatLine.split("·").pop() ?? "").split(",").map((s) => s.trim()).filter((s) => /^[A-Z]\d$/.test(s));
    const prompt = [];
    for (let j = i + 2; j < lines.length && /^>\s?/.test(lines[j]); j++) prompt.push(lines[j].replace(/^>\s?/, ""));
    briefs.push({
      id,
      group: id.startsWith("C") ? "C" : group,
      pilot,
      title,
      format: size ? { width: Number(size[1]), height: Number(size[2]) } : null,
      formatLine: formatLine.trim(),
      sources,
      threeClips: /final-1\.mp4/.test(formatLine),
      prompt: prompt.join("\n"),
    });
  }
  return briefs;
}

export function loadBriefs(file) {
  return parseBriefs(fs.readFileSync(file, "utf8"));
}

export function promptHash(text) {
  return "sha256:" + crypto.createHash("sha256").update(text, "utf8").digest("hex");
}
