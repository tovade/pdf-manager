import { ChevronDownIcon, CopyPlusIcon, FileDownIcon, ScanTextIcon, ShareIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useFormStore } from "@/features/forms/store";
import { makeSearchable } from "@/features/library/ocr";
import type { Document } from "@/lib/api";
import { t } from "@/lib/i18n";

import { exportCopy, saveAsNewVersion, useExportPrefs } from "./export";

/** "Export" menu in the viewer toolbar. The original file is never modified. */
export function ExportMenu({ doc }: { doc: Document }) {
  const [busy, setBusy] = useState(false);
  const hasForm = useFormStore((s) => (s.docs[doc.id]?.fields.length ?? 0) > 0);
  const fillable = useExportPrefs((s) => s.fillableForms);
  const setFillable = useExportPrefs((s) => s.setFillableForms);
  const run = (fn: (d: Document) => Promise<unknown>) => {
    setBusy(true);
    void fn(doc).finally(() => setBusy(false));
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          size="sm"
          variant="outline"
          className="ml-1 h-8"
          disabled={busy}
          aria-label={t("export.button")}
        >
          <ShareIcon />
          <span className="hidden @3xl:inline">{t("export.button")}</span>
          <ChevronDownIcon className="opacity-60" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
          {t("export.hint")}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => run(exportCopy)}>
          <FileDownIcon /> {t("export.copy")}
        </DropdownMenuItem>
        {!doc.external && (
          <DropdownMenuItem onSelect={() => run(saveAsNewVersion)}>
            <CopyPlusIcon /> {t("export.newVersion")}
          </DropdownMenuItem>
        )}
        {hasForm && (
          <DropdownMenuCheckboxItem
            checked={fillable}
            onCheckedChange={(checked) => setFillable(checked)}
            // Keep the menu open so the choice is visible before exporting.
            onSelect={(e) => e.preventDefault()}
          >
            {t("export.keepFillable")}
          </DropdownMenuCheckboxItem>
        )}
        {/* OCR adds a new library document, so it's for library PDFs only. */}
        {!doc.external && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => run(makeSearchable)}>
              <ScanTextIcon /> {t("export.makeSearchable")}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
