/**
 * scripts/legal-import.ts: stream 2 writes the offer and the policy as Markdown in docs/legal (E9.3, R0.6);
 * the import turns them into the site's trilingual drafts and refuses texts whose languages disagree.
 * Runs on temporary folders: the real src/content/legal is never touched by the test.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { LegalImportError, parseLegalMarkdown, readLegalDir } from "../scripts/legal-import.ts";
import { cliEnv } from "./helpers.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const md = (title: string, extra = "") => `# ${title}

Короткое описание документа.

## Кто мы {#operator}
ARTIFICIUM [полное наименование], Узбекистан.

## Данные YouTube {#youtube}
Что мы получаем:
- название канала;
- список роликов.
${extra}
`;

test("parse: title, summary, sections with explicit ids, paragraphs and lists", () => {
  const doc = parseLegalMarkdown(md("Политика"), "privacy.ru.md");
  assert.equal(doc.title, "Политика");
  assert.equal(doc.summary, "Короткое описание документа.");
  assert.deepEqual(
    doc.sections.map((s) => s.id),
    ["operator", "youtube"],
  );
  assert.deepEqual(doc.sections[1].body, ["Что мы получаем:", { list: ["название канала;", "список роликов."] }]);
  assert.throws(() => parseLegalMarkdown("# T\n\nS\n\n## No id\ntext\n", "x.md"), (e: Error) => e instanceof LegalImportError && /explicit id/.test(e.message) && /x\.md:5/.test(e.message));
  assert.throws(() => parseLegalMarkdown("# T\n\nS\n\n## A {#a}\n", "x.md"), /empty/);
  assert.throws(() => parseLegalMarkdown("## A {#a}\ntext\n", "x.md"), /title/);
});

test("the languages must agree: same sections in the same order and the same placeholders", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "grg-legal-"));
  fs.writeFileSync(path.join(dir, "privacy.ru.md"), md("Политика"));
  fs.writeFileSync(path.join(dir, "privacy.uz.md"), md("Siyosat"));
  assert.throws(() => readLegalDir(dir), /all of ru, uz, en/);
  fs.writeFileSync(path.join(dir, "privacy.en.md"), md("Policy").replace("{#youtube}", "{#yt}"));
  assert.throws(() => readLegalDir(dir), /differ from ru/);
  fs.writeFileSync(path.join(dir, "privacy.en.md"), md("Policy").replace("[полное наименование]", "full name"));
  assert.throws(() => readLegalDir(dir), /placeholders/);
  fs.writeFileSync(path.join(dir, "privacy.en.md"), md("Policy").replace("[полное наименование]", "[full name]"));
  const set = readLegalDir(dir);
  assert.equal(set.privacy?.en.title, "Policy");
  assert.equal(set.offer, undefined, "documents absent everywhere keep their current text");
  fs.rmSync(dir, { recursive: true, force: true });
});

test("docs/legal layout: <locale>/<doc>.md, a multi-line editor's comment and a quoted summary", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "grg-legal-"));
  const withHeader = (title: string) => `<!-- ЧЕРНОВИК: вычитка — юрист.\n     Вторая строка комментария. -->\n\n${md(title).replace("Короткое описание документа.", "> Короткое описание документа.")}`;
  for (const [l, title] of [["ru", "Политика"], ["uz", "Siyosat"], ["en", "Policy"]] as const) {
    fs.mkdirSync(path.join(dir, l));
    fs.writeFileSync(path.join(dir, l, "privacy.md"), withHeader(title).replace("[полное наименование]", l === "ru" ? "[полное наименование]" : "[full name]"));
  }
  const set = readLegalDir(dir);
  assert.equal(set.privacy?.ru.summary, "Короткое описание документа.", "the quoted summary, without «>» and without the comment");
  assert.equal(set.privacy?.en.title, "Policy");
  assert.ok(!JSON.stringify(set).includes("ЧЕРНОВИК"), "the editor's comment never reaches the site");
  // a quote under a section is an editor's note, not text of the page; errors keep their line numbers
  const noted = parseLegalMarkdown("<!-- a\nb -->\n# T\n\n> S\n\n## A {#a}\n> note\ntext\n", "n.md");
  assert.deepEqual(noted.sections[0].body, ["text"]);
  assert.throws(() => parseLegalMarkdown("<!-- a\nb -->\n# T\n\nS\n\n## No id\n", "n.md"), /n\.md:7/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("the script writes loadable drafts and the version date; --check writes nothing", async () => {
  const src = fs.mkdtempSync(path.join(os.tmpdir(), "grg-legal-src-"));
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "grg-legal-out-"));
  for (const [l, title] of [["ru", "Политика"], ["uz", "Siyosat"], ["en", "Policy"]]) fs.writeFileSync(path.join(src, `privacy.${l}.md`), md(title));
  fs.copyFileSync(path.join(ROOT, "src", "content", "legal", "types.ts"), path.join(out, "types.ts"));
  const run = (...argv: string[]) => spawnSync(process.execPath, [path.join(ROOT, "scripts", "legal-import.ts"), "--src", src, "--out", out, ...argv], { cwd: ROOT, env: cliEnv({}), encoding: "utf8", timeout: 60_000 });
  const check = run("--check");
  assert.equal(check.status, 0, check.stderr);
  assert.match(check.stdout, /privacy: operator, youtube/);
  assert.equal(fs.existsSync(path.join(out, "ru.ts")), false);
  const done = run("--date", "2026-11-01");
  assert.equal(done.status, 0, done.stderr);
  const mod = (await import(pathToFileURL(path.join(out, "uz.ts")).href)) as { legalUz: { privacy: { title: string }; offer: { sections: unknown[] } } };
  assert.equal(mod.legalUz.privacy.title, "Siyosat");
  assert.ok(mod.legalUz.offer.sections.length > 3, "the offer kept its current text");
  assert.match(fs.readFileSync(path.join(out, "types.ts"), "utf8"), /LEGAL_VERSION_DATE = "2026-11-01"/);
  const bad = spawnSync(process.execPath, [path.join(ROOT, "scripts", "legal-import.ts"), "--src", path.join(src, "missing"), "--out", out], { cwd: ROOT, env: cliEnv({}), encoding: "utf8" });
  assert.equal(bad.status, 1);
  fs.rmSync(src, { recursive: true, force: true });
  fs.rmSync(out, { recursive: true, force: true });
});
