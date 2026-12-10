import { create } from "zustand";

import { emitEdit } from "@/features/history/events";
import type { FormFieldValue, FormValue } from "@/lib/api";

import { calculate, formatValue } from "./acrobat";
import { sameValue, type FormField, type ResetButton } from "./fields";

export type FormSaveStatus = "saved" | "pending" | "saving" | "error";

/** One field's change: `null` = the PDF's own value. */
export interface FormEdit {
  fieldName: string;
  before: FormValue | null;
  after: FormValue | null;
}

/** One undo step. Typing in one field during one focus `session` stays a single step. */
export interface FormCommand {
  edits: FormEdit[];
  session: string | null;
}

export interface DocForms {
  /** The document's fillable fields ([] when it has no form). */
  fields: FormField[];
  /** O(1) lookup by field name. */
  fieldsByName: ReadonlyMap<string, FormField>;
  /** Subset of `fields` with a format script. */
  formattedFields: readonly FormField[];
  /** Values the user entered (fields not listed show the PDF's own value). */
  values: Record<string, FormValue>;
  /** Formatted text for fields with a format script (e.g. "$1,234.50"). */
  display: Record<string, string>;
  /** Per-page canvas render revision (bumped only for pages whose non-signature fields changed). */
  pageRevisions: Readonly<Record<number, number>>;
  /** Calculated fields, in the order the PDF says to compute them. */
  calcOrder: string[];
  /** Push buttons that reset fields. */
  resets: ResetButton[];
  undo: FormCommand[];
  redo: FormCommand[];
  /** Bumped on every change; saving records the revision it saved. */
  revision: number;
  savedRevision: number;
  status: FormSaveStatus;
}

export interface FieldChange {
  fieldName: string;
  value: FormValue;
}

interface FormStore {
  docs: Record<string, DocForms | undefined>;
  load: (
    docId: string,
    fields: FormField[],
    saved: readonly FormFieldValue[],
    calcOrder?: readonly string[],
    resets?: ResetButton[],
  ) => void;
  /** Applies changes (plus any calculations they trigger) as one undo step. */
  change: (docId: string, changes: readonly FieldChange[], session?: string | null) => void;
  undo: (docId: string) => void;
  redo: (docId: string) => void;
  clearRedo: (docId: string) => void;
  setStatus: (docId: string, status: FormSaveStatus) => void;
  markSaved: (docId: string, revision: number) => void;
  forget: (docIds: readonly string[]) => void;
}

export const MAX_FORM_HISTORY = 200;

function patch(s: FormStore, docId: string, fn: (doc: DocForms) => DocForms): Partial<FormStore> {
  const doc = s.docs[docId];
  if (!doc) return {};
  const next = fn(doc);
  return next === doc ? {} : { docs: { ...s.docs, [docId]: next } };
}

/** The value a field currently shows: what the user entered, else the PDF's own. */
export function fieldValue(doc: Pick<DocForms, "values">, field: FormField): FormValue {
  return doc.values[field.name] ?? field.initial;
}

const textOf = (v: FormValue | undefined): string =>
  v?.kind === "text" ? v.value : v?.kind === "choice" ? (v.selected[0] ?? "") : "";

/** Sets `value` for `field`, or forgets it if it's the PDF's own value (export keeps the field). */
function put(
  values: Record<string, FormValue>,
  field: FormField,
  value: FormValue,
): Record<string, FormValue> {
  const { [field.name]: _previous, ...others } = values;
  return sameValue(value, field.initial) ? others : { ...others, [field.name]: value };
}

const EMPTY_DISPLAY: Record<string, string> = {};
const EMPTY_PAGE_REVISIONS: Readonly<Record<number, number>> = {};

/** Re-runs the calculated fields (in calculation order) on top of `values`. */
export function runCalculations(
  fields: readonly FormField[],
  calcOrder: readonly string[],
  values: Record<string, FormValue>,
  fieldsByName?: ReadonlyMap<string, FormField>,
): Record<string, FormValue> {
  if (!calcOrder.length) return values;
  const byName = fieldsByName ?? new Map(fields.map((f) => [f.name, f]));
  let out = values;
  for (const name of calcOrder) {
    const field = byName.get(name);
    const calc = field?.scripts.calculate;
    if (!field || !calc || field.kind !== "text") continue;
    const result = calculate(calc, (n) => {
      const f = byName.get(n);
      return f ? textOf(out[n] ?? f.initial) : "";
    });
    out = put(out, field, { kind: "text", value: result });
  }
  return out;
}

/** Formatted display text of every formatted field. */
export function displayOf(
  fields: readonly FormField[],
  values: Record<string, FormValue>,
): Record<string, string> {
  let out: Record<string, string> | null = null;
  for (const f of fields) {
    const format = f.scripts.format;
    if (!format) continue;
    const shown = formatValue(format, textOf(values[f.name] ?? f.initial));
    if (shown !== null) {
      out ??= {};
      out[f.name] = shown;
    }
  }
  return out ?? EMPTY_DISPLAY;
}

function sameDisplay(a: Record<string, string>, b: Record<string, string>): boolean {
  if (a === b) return true;
  const keysA = Object.keys(a);
  if (keysA.length !== Object.keys(b).length) return false;
  for (const k of keysA) if (a[k] !== b[k]) return false;
  return true;
}

function nextDisplay(
  formattedFields: readonly FormField[],
  values: Record<string, FormValue>,
  prev: Record<string, string>,
): Record<string, string> {
  if (!formattedFields.length) return prev;
  const computed = displayOf(formattedFields, values);
  return sameDisplay(prev, computed) ? prev : computed;
}

function bumpPageRevisions(
  prev: Readonly<Record<number, number>>,
  byName: ReadonlyMap<string, FormField>,
  edits: readonly FormEdit[],
  prevDisplay: Record<string, string>,
  curDisplay: Record<string, string>,
): Readonly<Record<number, number>> {
  const pages = new Set<number>();
  const addField = (name: string) => {
    const field = byName.get(name);
    if (!field || field.kind === "signature") return;
    for (const w of field.widgets) pages.add(w.pageIndex);
  };
  for (const e of edits) addField(e.fieldName);
  if (prevDisplay !== curDisplay) {
    for (const k of Object.keys(prevDisplay)) if (prevDisplay[k] !== curDisplay[k]) addField(k);
    for (const k of Object.keys(curDisplay)) if (prevDisplay[k] !== curDisplay[k]) addField(k);
  }
  if (!pages.size) return prev;
  const next: Record<number, number> = { ...prev };
  for (const p of pages) next[p] = (next[p] ?? 0) + 1;
  return next;
}

/** The edits that turn `before` into `after`. */
function diff(
  fields: readonly FormField[],
  before: Record<string, FormValue>,
  after: Record<string, FormValue>,
): FormEdit[] {
  const out: FormEdit[] = [];
  for (const f of fields) {
    const b = before[f.name] ?? null;
    const a = after[f.name] ?? null;
    if (b === a || (b && a && sameValue(b, a))) continue;
    out.push({ fieldName: f.name, before: b, after: a });
  }
  return out;
}

/** Merges a follow-up command into the previous one (same typing session). */
function merge(prev: FormEdit[], next: FormEdit[]): FormEdit[] {
  const out = prev.map((e) => ({ ...e }));
  for (const e of next) {
    const existing = out.find((x) => x.fieldName === e.fieldName);
    if (existing) existing.after = e.after;
    else out.push(e);
  }
  return out;
}

function applySide(values: Record<string, FormValue>, edits: readonly FormEdit[], side: "before" | "after") {
  const changed = new Map(edits.map((e) => [e.fieldName, e[side]]));
  const kept = Object.entries(values).filter(([name]) => !changed.has(name));
  const set = [...changed].flatMap(([name, v]) => (v ? [[name, v] as const] : []));
  return Object.fromEntries([...kept, ...set]) as Record<string, FormValue>;
}

export const useFormStore = create<FormStore>()((set) => ({
  docs: {},
  load: (docId, fields, saved, calcOrder, resets = []) =>
    set((s) => {
      if (s.docs[docId]) return {};
      const fieldsByName = new Map(fields.map((f) => [f.name, f]));
      const formattedFields = fields.filter((f) => Boolean(f.scripts.format));
      const values: Record<string, FormValue> = {};
      for (const v of saved) if (fieldsByName.has(v.fieldName)) values[v.fieldName] = v.value;
      // Calculated fields without an explicit order run in document order.
      const orderSet = new Set(calcOrder ?? []);
      const order = [
        ...(calcOrder ?? []).filter((n) => fieldsByName.has(n)),
        ...fields.filter((f) => f.scripts.calculate && !orderSet.has(f.name)).map((f) => f.name),
      ];
      let pageRevisions: Record<number, number> | null = null;
      for (const name of Object.keys(values)) {
        const field = fieldsByName.get(name);
        if (!field || field.kind === "signature") continue;
        for (const w of field.widgets) {
          pageRevisions ??= {};
          pageRevisions[w.pageIndex] = 1;
        }
      }
      return {
        docs: {
          ...s.docs,
          [docId]: {
            fields,
            fieldsByName,
            formattedFields,
            values,
            display: displayOf(formattedFields, values),
            pageRevisions: pageRevisions ?? EMPTY_PAGE_REVISIONS,
            calcOrder: order,
            resets,
            undo: [],
            redo: [],
            revision: 0,
            savedRevision: 0,
            status: "saved",
          },
        },
      };
    }),
  change: (docId, changes, session = null) => {
    // Read through an object: the updater below sets it (a plain `let` looks never-set to lint).
    const result = { pushed: false };
    set((s) =>
      patch(s, docId, (doc) => {
        let values = doc.values;
        let applied = 0;
        for (const c of changes) {
          const field = doc.fieldsByName.get(c.fieldName);
          if (!field || field.readOnly) continue;
          values = put(values, field, c.value);
          applied++;
        }
        if (!applied) return doc;
        values = runCalculations(doc.fields, doc.calcOrder, values, doc.fieldsByName);
        const edits = diff(doc.fields, doc.values, values);
        if (!edits.length) return doc;
        const last = doc.undo.at(-1);
        const continues = session !== null && last?.session === session && !doc.redo.length;
        result.pushed = !continues;
        const undo = continues
          ? [...doc.undo.slice(0, -1), { session, edits: merge(last.edits, edits) }]
          : [...doc.undo, { session, edits }].slice(-MAX_FORM_HISTORY);
        const display = nextDisplay(doc.formattedFields, values, doc.display);
        return {
          ...doc,
          values,
          display,
          pageRevisions: bumpPageRevisions(doc.pageRevisions, doc.fieldsByName, edits, doc.display, display),
          undo,
          redo: [],
          revision: doc.revision + 1,
          status: "pending",
        };
      }),
    );
    if (result.pushed) emitEdit(docId, "forms");
  },
  undo: (docId) =>
    set((s) =>
      patch(s, docId, (doc) => {
        const command = doc.undo.at(-1);
        if (!command) return doc;
        const values = applySide(doc.values, command.edits, "before");
        const display = nextDisplay(doc.formattedFields, values, doc.display);
        return {
          ...doc,
          values,
          display,
          pageRevisions: bumpPageRevisions(
            doc.pageRevisions,
            doc.fieldsByName,
            command.edits,
            doc.display,
            display,
          ),
          undo: doc.undo.slice(0, -1),
          redo: [...doc.redo, command],
          revision: doc.revision + 1,
          status: "pending",
        };
      }),
    ),
  redo: (docId) =>
    set((s) =>
      patch(s, docId, (doc) => {
        const command = doc.redo.at(-1);
        if (!command) return doc;
        const values = applySide(doc.values, command.edits, "after");
        const display = nextDisplay(doc.formattedFields, values, doc.display);
        return {
          ...doc,
          values,
          display,
          pageRevisions: bumpPageRevisions(
            doc.pageRevisions,
            doc.fieldsByName,
            command.edits,
            doc.display,
            display,
          ),
          undo: [...doc.undo, { ...command, session: null }],
          redo: doc.redo.slice(0, -1),
          revision: doc.revision + 1,
          status: "pending",
        };
      }),
    ),
  clearRedo: (docId) => set((s) => patch(s, docId, (doc) => (doc.redo.length ? { ...doc, redo: [] } : doc))),
  setStatus: (docId, status) =>
    set((s) => patch(s, docId, (doc) => (doc.status === status ? doc : { ...doc, status }))),
  markSaved: (docId, revision) =>
    set((s) =>
      patch(s, docId, (doc) => ({
        ...doc,
        savedRevision: Math.max(doc.savedRevision, revision),
        status: doc.revision > revision ? "pending" : "saved",
      })),
    ),
  forget: (docIds) =>
    set((s) => {
      if (!docIds.some((id) => id in s.docs)) return s;
      const drop = new Set(docIds);
      return { docs: Object.fromEntries(Object.entries(s.docs).filter(([id]) => !drop.has(id))) };
    }),
}));
