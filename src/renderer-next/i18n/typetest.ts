// Compile-time guarantees of the i18n types (checked by `tsc -p tsconfig.next.json`, never bundled).
// Each @ts-expect-error line must stay an error: if one starts compiling, tsc fails.
import { defineMessages, t, translate } from "./index";
import type { Dict } from "./types";

export function typetest(): string[] {
  const ok = [
    t("home.question"),
    t("home.greeting", { name: "Ислам" }),
    t("count.clips", { n: 3 }),
    t("checkpoint", { time: "14:32", n: 7 }),
    translate("uz", "plan.pro", { date: "12-noyabr" }),
  ];
  // @ts-expect-error unknown key
  t("home.nope");
  // @ts-expect-error missing params for a key with placeholders
  t("home.greeting");
  // @ts-expect-error wrong param name
  t("home.greeting", { nme: "x" });
  // @ts-expect-error plural keys need n
  t("count.clips", {});
  return ok;
}

// @ts-expect-error a dictionary missing keys is not a Dict
export const incomplete: Dict = { "brand.line": "x" };

// @ts-expect-error plural keys cannot be plain strings in another language
export const wrongKind: Pick<Dict, "count.clips"> = { "count.clips": "{n} clips" };

// Screen-local dictionaries: Russian is the schema, Uzbek and English must mirror it.
const m = defineMessages(
  "typetest",
  { hello: "Привет, {name}", clips: { one: "{n} клип", few: "{n} клипа", many: "{n} клипов", other: "{n} клипа" } },
  { hello: "Salom, {name}", clips: { one: "{n} ta klip", other: "{n} ta klip" } },
  { hello: "Hi, {name}", clips: { one: "{n} clip", other: "{n} clips" } },
);
export const local = [m.t("hello", { name: "Ислам" }), m.translate("en", "clips", { n: 2 })];
// @ts-expect-error unknown local key
m.t("bye");
// @ts-expect-error missing local params
m.t("hello");

export const broken = defineMessages(
  "typetest-broken",
  { a: "A {x}" },
  // @ts-expect-error Uzbek is missing a key
  {},
  { a: "A {x}" },
);
