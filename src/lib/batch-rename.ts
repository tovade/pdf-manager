import type { DocumentFormat } from "./api";
import { t } from "./i18n";
import { nameKey, validateDisplayName } from "./names";

export interface BatchSource {
  id: string;
  displayName: string;
  pageCount: number;
  createdAt: number;
  /** Defaults to "pdf"; names only conflict within the same format. */
  format?: DocumentFormat;
}

export interface BatchOptions {
  pattern: string;
  start: number;
  /** Optional find/replace applied to `{name}` before substitution. */
  find?: string;
  replace?: string;
}

export interface BatchPreview {
  id: string;
  from: string;
  to: string;
  error: string | null;
  changed: boolean;
}

/** Tokens offered as buttons in the batch rename dialog. */
export function patternTokens(): { token: string; help: string }[] {
  return [
    { token: "{name}", help: t("batchRename.tokens.name") },
    { token: "{n}", help: t("batchRename.tokens.counter") },
    { token: "{n:3}", help: t("batchRename.tokens.counterPadded") },
    { token: "{date}", help: t("batchRename.tokens.date") },
    { token: "{pages}", help: t("batchRename.tokens.pages") },
  ];
}

function isoDate(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Expands a pattern such as "{name}-{n:3}" for one item. Unknown tokens are kept verbatim. */
export function expandPattern(
  pattern: string,
  src: BatchSource,
  n: number,
  opts: Pick<BatchOptions, "find" | "replace"> = {},
): string {
  const name = opts.find ? src.displayName.split(opts.find).join(opts.replace ?? "") : src.displayName;
  return pattern.replace(/\{(name|n|date|pages)(?::(\d{1,2}))?\}/g, (_, token: string, pad?: string) => {
    switch (token) {
      case "name":
        return name;
      case "n":
        return pad ? String(n).padStart(Number(pad), "0") : String(n);
      case "date":
        return isoDate(src.createdAt);
      default:
        return String(src.pageCount);
    }
  });
}

/**
 * Computes new names for `items` (in order) and flags invalid names, duplicates within the
 * batch, and conflicts with `others` (documents not being renamed).
 */
export function previewBatch(
  items: readonly BatchSource[],
  others: readonly { displayName: string; format?: DocumentFormat }[],
  opts: BatchOptions,
): BatchPreview[] {
  const taken = new Set(others.map((o) => nameKey(o.displayName, o.format)));
  const rows = items.map((src, i) => {
    const raw = expandPattern(opts.pattern, src, opts.start + i, opts);
    const check = validateDisplayName(raw);
    const to = check.ok ? check.name : raw.trim();
    return {
      id: src.id,
      key: nameKey(to, src.format),
      from: src.displayName,
      to,
      error: check.ok ? null : check.error,
      changed: to !== src.displayName,
    };
  });
  const counts = new Map<string, number>();
  for (const r of rows) counts.set(r.key, (counts.get(r.key) ?? 0) + 1);
  return rows.map(({ key, ...r }) => {
    if (r.error) return r;
    if ((counts.get(key) ?? 0) > 1) return { ...r, error: t("batchRename.duplicate") };
    if (taken.has(key)) return { ...r, error: t("batchRename.taken") };
    return r;
  });
}
