/**
 * Dictionary typing. `ru.ts` (core + marketing) and `member/ru.ts` (member area) are the source of
 * keys; `uz.ts`/`en.ts` are typed as `CoreDict` and `member/uz.ts`/`member/en.ts` as `MemberDict`,
 * so a missing or extra key in any language fails `npm run typecheck`. `Dict` is the union of both
 * parts: what `t()` accepts.
 *
 * Values:
 * - a string with `{placeholders}`;
 * - a plural object `{ one, few?, many?, other }` (Intl.PluralRules categories), used with tp().
 *   Russian needs one/few/many; Uzbek and English need one/other.
 *
 * Every API error code must have an `err.<code>` key (checked below).
 */
import type { ErrorCode } from "../shared/errors.ts";
import type { memberRu } from "./member/ru.ts";
import type { ru } from "./ru.ts";

export interface PluralMsg {
  zero?: string;
  one: string;
  two?: string;
  few?: string;
  many?: string;
  other: string;
}

export type Msg = string | PluralMsg;

type CoreSource = typeof ru;
type Source = typeof ru & typeof memberRu;

export type DictKey = keyof Source;

/** Core + marketing part (every page). */
export type CoreDict = { [K in keyof CoreSource]: CoreSource[K] extends string ? string : PluralMsg };

/** Everything `t()` can look up. */
export type Dict = { [K in DictKey]: Source[K] extends string ? string : PluralMsg };

export type PluralKey = { [K in DictKey]: Source[K] extends string ? never : K }[DictKey];
export type TextKey = Exclude<DictKey, PluralKey>;

export type Params = Record<string, string | number>;

// ── compile-time guard: every API error code is translatable ─────────────────
type MissingErrorKeys = Exclude<`err.${ErrorCode}`, DictKey>;
// If this line errors, add the listed `err.*` keys to ru.ts (and uz.ts, en.ts).
export const __errorKeysComplete: [MissingErrorKeys] extends [never] ? true : MissingErrorKeys = true;
