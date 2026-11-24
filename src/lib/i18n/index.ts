/**
 * UI strings. Every user-facing string lives in a locale catalog (`locales/en.ts` is the
 * source of truth); components call `t("section.key", { vars })`.
 *
 * - `{name}` placeholders are filled from `vars` (numbers are formatted for the locale).
 * - A message with `one` / `other` (and optionally `zero`, `two`, `few`, `many`) is a plural:
 *   the form is picked with `Intl.PluralRules` from `vars.count`.
 *
 * The locale is chosen once at startup from the system languages (falling back to English,
 * also per missing key), so `t` is a plain function that works outside React too.
 *
 * To add a language: create `locales/<code>.ts` exporting a `Translation` and list it in
 * `CATALOGS` below.
 */
import { en } from "./locales/en";

// ---- types --------------------------------------------------------------------------

type PluralForm = "zero" | "one" | "two" | "few" | "many" | "other";

/** A plural message. `other` is required; the rest depend on the language. */
export type Plural = Partial<Record<PluralForm, string>> & { other: string };

interface CatalogNode {
  [key: string]: string | Plural | CatalogNode;
}

type Widen<T> = T extends string
  ? string
  : T extends { other: string }
    ? Plural
    : { [K in keyof T]?: Widen<T[K]> };

/** A translation: same keys as English, any subset of them (missing keys fall back). */
export type Translation = Widen<typeof en>;

type Leaf = string | { other: string };

/** Dot-separated path of every message in the English catalog. */
type Paths<T, Prefix extends string = ""> = {
  [K in keyof T & string]: T[K] extends Leaf ? `${Prefix}${K}` : Paths<T[K], `${Prefix}${K}.`>;
}[keyof T & string];

export type MessageKey = Paths<typeof en>;

type At<T, P extends string> = P extends `${infer Head}.${infer Rest}`
  ? Head extends keyof T
    ? At<T[Head], Rest>
    : never
  : P extends keyof T
    ? T[P]
    : never;

type VarsIn<S> = S extends `${string}{${infer Name}}${infer Rest}` ? Name | VarsIn<Rest> : never;

type VarNames<M> = M extends string
  ? VarsIn<M>
  : M extends Record<string, string>
    ? VarsIn<M[keyof M]> | "count"
    : never;

export type Vars<K extends MessageKey> = Record<VarNames<At<typeof en, K>>, string | number>;

type VarArgs<K extends MessageKey> = [VarNames<At<typeof en, K>>] extends [never] ? [] : [vars: Vars<K>];

// ---- locale -------------------------------------------------------------------------

const CATALOGS: Record<string, Translation> = { en };

function pickLocale(): string {
  const preferred = typeof navigator === "undefined" ? [] : [...navigator.languages, navigator.language];
  for (const tag of preferred) {
    if (!tag) continue;
    if (CATALOGS[tag]) return tag;
    const base = tag.split("-")[0];
    if (base && CATALOGS[base]) return base;
  }
  return "en";
}

/** The active UI locale (BCP 47), e.g. "en". */
export const locale = pickLocale();

const catalog: CatalogNode = CATALOGS[locale] ?? en;
const plurals = new Intl.PluralRules(locale);
const numbers = new Intl.NumberFormat(locale);

if (typeof document !== "undefined") document.documentElement.lang = locale;

// ---- lookup -------------------------------------------------------------------------

function lookup(root: CatalogNode, key: string): string | Plural | undefined {
  let node: string | Plural | CatalogNode | undefined = root;
  for (const part of key.split(".")) {
    if (node === undefined || typeof node === "string") return undefined;
    node = (node as CatalogNode)[part];
  }
  if (node === undefined || typeof node === "string") return node;
  return typeof node.other === "string" ? (node as Plural) : undefined;
}

/** Fills `{name}` placeholders. Unknown placeholders are kept as they are. */
export function interpolate(template: string, vars: Record<string, string | number> = {}): string {
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = vars[name];
    if (value === undefined) return match;
    return typeof value === "number" ? numbers.format(value) : value;
  });
}

function resolve(message: string | Plural, vars: Record<string, string | number> | undefined): string {
  if (typeof message === "string") return interpolate(message, vars);
  const count = Number(vars?.count ?? 0);
  // Exact zero gets its own message when the catalog has one ("No pages"), in any language.
  const form = count === 0 && message.zero ? "zero" : plurals.select(count);
  return interpolate(message[form] ?? message.other, vars);
}

/** Translates a message key. Missing keys fall back to English, then to the key itself. */
export function t<K extends MessageKey>(key: K, ...args: VarArgs<K>): string {
  const vars = args[0] as Record<string, string | number> | undefined;
  const message = lookup(catalog, key) ?? lookup(en, key);
  return message === undefined ? key : resolve(message, vars);
}

/** For keys built at runtime (e.g. `colors.#dc2626`): the message, or undefined if there's none. */
export function tMaybe(key: string, vars?: Record<string, string | number>): string | undefined {
  const message = lookup(catalog, key) ?? lookup(en, key);
  return message === undefined ? undefined : resolve(message, vars);
}

/** Accessible name for a color swatch: "Red" for a palette color, the hex code otherwise. */
export function colorName(hex: string): string {
  return tMaybe(`colors.${hex.toLowerCase()}`) ?? hex;
}
