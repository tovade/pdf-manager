/**
 * Links in a PDF (link annotations), as the viewer sees them. pdf.js returns untyped
 * objects, so they're read defensively here.
 */

import { displaySize, userToDisplay, type PageBox } from "@/features/annotations/geometry";

/** pdf.js `AnnotationType.LINK`. */
const LINK_ANNOTATION = 2;

/** What a link does when followed. */
export type LinkTarget =
  /** A web or mail address (opened in the system's default app). */
  | { kind: "url"; url: string }
  /** A place in this document: a named or explicit destination (resolved when followed). */
  | { kind: "dest"; dest: string | unknown[] }
  /** A named navigation action. */
  | { kind: "action"; action: "NextPage" | "PrevPage" | "FirstPage" | "LastPage" };

export interface PageLink {
  /** pdf.js annotation id. */
  id: string;
  pageIndex: number;
  /** User-space rect [x0, y0, x1, y1] (normalized: x0 < x1, y0 < y1). */
  rect: [number, number, number, number];
  box: PageBox;
  target: LinkTarget;
}

type Raw = Record<string, unknown>;

const isRecord = (v: unknown): v is Raw => typeof v === "object" && v !== null;
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

function rectOf(v: unknown): PageLink["rect"] | null {
  if (!Array.isArray(v) || v.length !== 4) return null;
  const [a, b, c, d] = v.map(num);
  if (a == null || b == null || c == null || d == null) return null;
  const rect: PageLink["rect"] = [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)];
  // Zero-size links can't be clicked.
  return rect[2] - rect[0] > 0 && rect[3] - rect[1] > 0 ? rect : null;
}

const NAMED_ACTIONS = new Set(["NextPage", "PrevPage", "FirstPage", "LastPage"]);
/** Schemes the app opens (the backend checks again). */
const OPENABLE = /^(https?:\/\/|mailto:)/i;

function targetOf(raw: Raw): LinkTarget | null {
  // pdf.js only sets `url` for addresses it considers safe (made absolute, known scheme).
  if (typeof raw.url === "string" && OPENABLE.test(raw.url)) return { kind: "url", url: raw.url };
  if (typeof raw.dest === "string" && raw.dest) return { kind: "dest", dest: raw.dest };
  if (Array.isArray(raw.dest) && raw.dest.length > 0) return { kind: "dest", dest: raw.dest as unknown[] };
  if (typeof raw.action === "string" && NAMED_ACTIONS.has(raw.action))
    return { kind: "action", action: raw.action as Extract<LinkTarget, { kind: "action" }>["action"] };
  return null;
}

/** A followable link from one pdf.js annotation, or null for anything else. */
export function parseLink(raw: unknown, pageIndex: number, box: PageBox): PageLink | null {
  if (!isRecord(raw) || raw.annotationType !== LINK_ANNOTATION) return null;
  const rect = rectOf(raw.rect);
  const target = targetOf(raw);
  if (!rect || !target) return null;
  const id = typeof raw.id === "string" ? raw.id : `${String(pageIndex)}:${rect.join(",")}`;
  return { id, pageIndex, rect, box, target };
}

/** Text shown for a link (tooltips, accessible names): the address without `mailto:`. */
export function linkLabel(url: string): string {
  return url.replace(/^mailto:/i, "");
}

/** Where an explicit destination points: the page and, if given, a user-space point on it. */
export interface DestPoint {
  /** Ref of the target page (`{ num, gen }`) or a 0-based page index. */
  page: unknown;
  /** User-space coordinates; null = not specified (keep the current value / page edge). */
  left: number | null;
  top: number | null;
}

/**
 * Reads an explicit destination array: `[page, /XYZ left top zoom]`, `[page, /FitH top]`,
 * `[page, /FitR left bottom right top]`, … pdf.js gives the type as `{ name }`.
 */
export function parseExplicitDest(dest: readonly unknown[]): DestPoint | null {
  const [page, type, ...args] = dest;
  if (page === undefined || page === null) return null;
  const name = isRecord(type) && typeof type.name === "string" ? type.name : "";
  const at = (i: number) => num(args[i]);
  switch (name) {
    case "XYZ":
      return { page, left: at(0), top: at(1) };
    case "FitH":
    case "FitBH":
      return { page, left: null, top: at(0) };
    case "FitV":
    case "FitBV":
      return { page, left: at(0), top: null };
    case "FitR":
      return { page, left: at(0), top: at(3) };
    default:
      return { page, left: null, top: null };
  }
}

/**
 * How far down the displayed page (0 = top, 1 = bottom) a destination point is. A missing
 * coordinate means the page's top edge (as displayed).
 */
export function destFraction(box: PageBox, left: number | null, top: number | null): number {
  if (top === null) return 0;
  const [x0] = box.view;
  const [, y] = userToDisplay(box, [left ?? x0, top]);
  const { height } = displaySize(box);
  return height > 0 ? Math.min(1, Math.max(0, y / height)) : 0;
}
