import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type SyntheticEvent } from "react";

import { errorMessage, type Document } from "@/lib/api";
import { t } from "@/lib/i18n";
import { conflictMessage, nameKey, validateDisplayName } from "@/lib/names";
import { useDocuments, useRenameDocument } from "@/lib/queries";
import { cn } from "@/lib/utils";
import { useLibraryActions } from "@/stores/library-actions";

import { focusDocument } from "./navigation";

const stop = (e: SyntheticEvent) => e.stopPropagation();

/** Inline rename field. Enter (or blur) commits, Esc cancels; errors show inline. */
export function InlineRename({ doc, className }: { doc: Document; className?: string }) {
  const stopRename = useLibraryActions((s) => s.stopRename);
  const { data: docs } = useDocuments();
  const rename = useRenameDocument();
  const [value, setValue] = useState(doc.displayName);
  const [serverError, setServerError] = useState<string | null>(null);
  const ref = useRef<HTMLInputElement>(null);
  const errorId = useId();

  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);

  const takenKeys = useMemo(
    () => new Set((docs ?? []).filter((d) => d.id !== doc.id).map((d) => nameKey(d.displayName, d.format))),
    [docs, doc.id],
  );
  const check = validateDisplayName(value);
  const clientError = check.ok
    ? takenKeys.has(nameKey(check.name, doc.format))
      ? conflictMessage(check.name)
      : null
    : check.error;
  const error = serverError ?? clientError;

  const finish = () => {
    stopRename();
    focusDocument(doc.id);
  };

  const commit = async () => {
    if (rename.isPending) return;
    if (!check.ok || clientError) return;
    if (check.name === doc.displayName) {
      finish();
      return;
    }
    try {
      await rename.mutateAsync({ id: doc.id, name: check.name });
      finish();
    } catch (err) {
      setServerError(errorMessage(err));
      ref.current?.focus();
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    e.stopPropagation();
    if (e.key === "Enter") {
      e.preventDefault();
      void commit();
    } else if (e.key === "Escape") {
      e.preventDefault();
      finish();
    }
  };

  return (
    <div className={cn("relative", className)}>
      <input
        ref={ref}
        value={value}
        aria-label={t("library.renameField")}
        aria-invalid={error !== null}
        aria-describedby={error ? errorId : undefined}
        spellCheck={false}
        disabled={rename.isPending}
        onChange={(e) => {
          setValue(e.target.value);
          setServerError(null);
        }}
        onKeyDown={onKeyDown}
        onBlur={() => {
          // Blur commits a valid change and silently cancels an invalid one.
          if (error || !check.ok) stopRename();
          else void commit();
        }}
        onPointerDown={stop}
        onClick={stop}
        onDoubleClick={stop}
        className={cn(
          "w-full rounded-sm border bg-background px-1 py-0 text-[13px] leading-5 outline-none select-text",
          error ? "border-destructive ring-1 ring-destructive" : "border-primary ring-1 ring-primary/40",
        )}
      />
      {error && (
        <p
          id={errorId}
          role="alert"
          className="absolute top-full left-0 z-20 mt-1 w-max max-w-60 rounded-md bg-destructive px-2 py-1 text-xs text-destructive-foreground shadow-md"
        >
          {error}
        </p>
      )}
    </div>
  );
}
