import { getCurrentWindow } from "@tauri-apps/api/window";
import { useState } from "react";

import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { exportCopy } from "@/features/viewer/export";
import type { Document } from "@/lib/api";
import { t } from "@/lib/i18n";
import { useUi } from "@/stores/ui";

import {
  discardExternal,
  dismissPrompt,
  externalDoc,
  saveExternalToLibrary,
  useExternalPrompt,
} from "./external";

/** Asks what to do with the edits of an opened (not imported) PDF before closing it. */
function CloseDialog({ id }: { id: string }) {
  const [busy, setBusy] = useState(false);
  const doc = externalDoc(id);
  const name = doc?.displayName ?? t("external.thisPdf");

  // After a successful export the edits are no longer needed; after saving to the library
  // they live on there, so only the tab closes.
  const run = (fn: (d: Document) => Promise<boolean>, after: () => Promise<void> | void) => {
    if (!doc) return;
    setBusy(true);
    void fn(doc)
      .then(async (done) => {
        if (!done) return;
        dismissPrompt();
        await after();
      })
      .finally(() => setBusy(false));
  };

  return (
    <AlertDialog open onOpenChange={(open) => !open && !busy && dismissPrompt()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("external.closeTitle", { name })}</AlertDialogTitle>
          <AlertDialogDescription>{t("external.closeDescription")}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="sm:justify-between">
          <Button
            variant="ghost"
            className="text-destructive"
            disabled={busy}
            onClick={() => {
              dismissPrompt();
              void discardExternal(id);
            }}
          >
            {t("external.discard")}
          </Button>
          <div className="flex flex-col-reverse gap-2 sm:flex-row">
            <Button variant="outline" disabled={busy} onClick={dismissPrompt}>
              {t("common.cancel")}
            </Button>
            <Button
              variant="outline"
              disabled={busy || !doc}
              onClick={() => run(exportCopy, () => discardExternal(id))}
            >
              {t("external.exportEllipsis")}
            </Button>
            <Button
              disabled={busy || !doc}
              onClick={() => run(saveExternalToLibrary, () => useUi.getState().closeDocument(id))}
            >
              {t("external.saveToLibrary")}
            </Button>
          </div>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function QuitDialog({ count }: { count: number }) {
  return (
    <AlertDialog open onOpenChange={(open) => !open && dismissPrompt()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("external.quitTitle")}</AlertDialogTitle>
          <AlertDialogDescription>{t("external.quitDescription", { count })}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <Button variant="outline" onClick={dismissPrompt}>
            {t("common.cancel")}
          </Button>
          <Button variant="destructive" onClick={() => void getCurrentWindow().destroy()}>
            {t("external.quitAnyway")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function ExternalDialogs() {
  const prompt = useExternalPrompt((s) => s.prompt);
  if (!prompt) return null;
  if (prompt.kind === "quit") return <QuitDialog count={prompt.count} />;
  return <CloseDialog key={prompt.id} id={prompt.id} />;
}
