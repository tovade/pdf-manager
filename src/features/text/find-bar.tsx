import { ChevronDownIcon, ChevronUpIcon, Loader2Icon, ScanTextIcon, XIcon } from "lucide-react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { makeSearchable } from "@/features/library/ocr";
import { ariaKeyshortcuts } from "@/features/shortcuts/keys";
import { LabelWithShortcut } from "@/features/shortcuts/shortcut-keys";
import { SHORTCUTS } from "@/features/shortcuts/shortcuts";
import type { Document } from "@/lib/api";
import { t } from "@/lib/i18n";
import { isMac } from "@/stores/selection";

import { closeSearch, runSearch, stepHit, useDocSearch } from "./search-store";

/** Pause after typing before searching. */
const SEARCH_DELAY_MS = 200;

interface FindBarProps {
  doc: Document;
  pdf: PDFDocumentProxy;
  /** The page the reader is on (the first hit shown is the next one from here). */
  currentPage: number;
  inputRef: RefObject<HTMLInputElement | null>;
  /** Called when the bar closes, to give focus back to the pages. */
  onClose: () => void;
}

/** Find in document: searches the PDF's text (including OCR text) and steps through hits. */
export function FindBar({ doc, pdf, currentPage, inputRef, onClose }: FindBarProps) {
  const search = useDocSearch(doc.id);
  const [draft, setDraft] = useState(search.query);
  const pageRef = useRef(currentPage);
  useEffect(() => {
    pageRef.current = currentPage;
  });

  // A query set from outside (e.g. "Find in document" on selected text) replaces the draft.
  const [seenQuery, setSeenQuery] = useState(search.query);
  if (search.query !== seenQuery) {
    setSeenQuery(search.query);
    setDraft(search.query);
  }

  // What the current results are for (reopening after a complete search keeps them; a new or interrupted query searches).
  const searchedFor = useRef(search.total > 0 && search.searched >= search.total ? search.query : null);
  useEffect(() => {
    if (draft === searchedFor.current) return;
    const timer = window.setTimeout(
      () => {
        searchedFor.current = draft;
        void runSearch(doc.id, pdf, draft, pageRef.current);
      },
      draft.trim() ? SEARCH_DELAY_MS : 0,
    );
    return () => window.clearTimeout(timer);
  }, [draft, doc.id, pdf]);

  const close = () => {
    closeSearch(doc.id);
    onClose();
  };
  const searching = draft.trim() !== "" && search.searched < search.total;
  const done = draft.trim() !== "" && search.total > 0 && search.searched >= search.total;
  const status = !draft.trim()
    ? ""
    : search.hits.length
      ? t("text.find.count", { current: Math.max(1, search.current + 1), total: search.hits.length })
      : searching
        ? t("text.find.searching")
        : t("text.find.noResults");
  const scanned = done && search.pagesWithoutText > 0;
  const allScanned = scanned && search.pagesWithoutText >= search.total;

  return (
    <div
      role="search"
      aria-label={t("text.find.label")}
      className="absolute top-2 right-4 z-20 flex w-[min(26rem,calc(100%-2rem))] flex-col gap-1.5 rounded-lg border bg-popover p-1.5 text-popover-foreground shadow-lg"
    >
      <div className="flex items-center gap-1">
        <Input
          ref={inputRef}
          value={draft}
          placeholder={t("text.find.placeholder")}
          aria-label={t("text.find.label")}
          aria-keyshortcuts={ariaKeyshortcuts(SHORTCUTS.findInDocument, isMac)}
          className="h-8 min-w-0 flex-1"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              stepHit(doc.id, e.shiftKey ? -1 : 1);
            } else if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              close();
            }
          }}
        />
        <span
          className="flex min-w-16 items-center justify-end gap-1 px-1 text-xs whitespace-nowrap text-muted-foreground tabular-nums"
          role="status"
          aria-live="polite"
        >
          {searching && <Loader2Icon className="size-3 animate-spin" aria-hidden />}
          {status}
        </span>
        <StepButton
          label={t("text.find.previous")}
          combo={SHORTCUTS.findPrevious}
          disabled={!search.hits.length}
          onClick={() => stepHit(doc.id, -1)}
        >
          <ChevronUpIcon />
        </StepButton>
        <StepButton
          label={t("text.find.next")}
          combo={SHORTCUTS.findNext}
          disabled={!search.hits.length}
          onClick={() => stepHit(doc.id, 1)}
        >
          <ChevronDownIcon />
        </StepButton>
        <StepButton label={t("text.find.close")} combo={SHORTCUTS.escape} onClick={close}>
          <XIcon />
        </StepButton>
      </div>
      {scanned && (
        <div className="flex items-center gap-2 rounded-md bg-muted px-2 py-1.5 text-xs text-muted-foreground">
          <ScanTextIcon className="size-4 shrink-0" aria-hidden />
          <span className="flex-1">
            {allScanned
              ? t("text.find.noText")
              : t("text.find.pagesWithoutText", { count: search.pagesWithoutText })}
          </span>
          {/* OCR creates a library document, so it's for library PDFs only. */}
          {!doc.external && (
            <Button size="sm" variant="secondary" className="h-7" onClick={() => void makeSearchable(doc)}>
              {t("text.find.runOcr")}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function StepButton({
  label,
  combo,
  disabled,
  onClick,
  children,
}: {
  label: string;
  combo: readonly string[];
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={label}
          aria-keyshortcuts={ariaKeyshortcuts(combo, isMac)}
          disabled={disabled}
          onClick={onClick}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>
        <LabelWithShortcut label={label} combo={combo} />
      </TooltipContent>
    </Tooltip>
  );
}
