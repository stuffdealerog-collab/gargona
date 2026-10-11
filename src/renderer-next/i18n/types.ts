// Dictionary types. ru.ts is the schema: every other language must have exactly the same keys,
// with a plural object wherever Russian has one. Placeholders are typed from the Russian string.
import type { ru } from "./ru";

export type Key = keyof typeof ru;

/** Russian plural forms (Intl.PluralRules "ru": one / few / many, "other" for fractions). */
export type RuPlural = {
  one: string;
  few: string;
  many: string;
  other: string;
};
/** Uzbek and English plural forms (Intl.PluralRules "uz", "en": one / other). */
export type OnePlural = {
  one: string;
  other: string;
};

/** Russian message: a string or plural forms. */
export type RuMessage = string | RuPlural;

/** Mirror of a Russian dictionary for a one/other language: same keys, same kind per key. */
export type DictFor<R> = { readonly [K in keyof R]: R[K] extends string ? string : OnePlural };

/** A dictionary for a one/other language mirroring the core ru.ts. */
export type Dict = DictFor<typeof ru>;

type Placeholders<S> = S extends `${string}{${infer P}}${infer Rest}` ? P | Placeholders<Rest> : never;

/** Placeholder names of one Russian message (plural messages always take `n`). */
export type MessageParams<M> = M extends string ? Placeholders<M> : M extends RuPlural ? Placeholders<M[keyof RuPlural]> | "n" : never;

export type ParamValue = string | number;

/** Arguments after the key: none for plain strings, a required params object when there are placeholders. */
export type ArgsFor<M> = [MessageParams<M>] extends [never] ? [params?: undefined] : [params: { readonly [P in MessageParams<M>]: ParamValue }];

/** Names of the placeholders a core key takes. */
export type ParamsOf<K extends Key> = MessageParams<(typeof ru)[K]>;

/** t() arguments for a core key. */
export type TArgs<K extends Key> = ArgsFor<(typeof ru)[K]>;

export type TFunction = <K extends Key>(key: K, ...args: TArgs<K>) => string;

/** Translator for a screen-local dictionary made with defineMessages(). */
export type MessagesT<R> = <K extends keyof R & string>(key: K, ...args: ArgsFor<R[K]>) => string;
