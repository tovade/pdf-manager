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
import { pluralize } from "@/lib/format";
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
  const name = doc?.displayName ?? "this PDF";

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
          <AlertDialogTitle>Keep your changes to “{name}”?</AlertDialogTitle>
          <AlertDialogDescription>
            This PDF isn’t in your library, so its annotations and form entries will be lost when you close
            it. The original file is never changed.
          </AlertDialogDescription>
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
            Discard
          </Button>
          <div className="flex flex-col-reverse gap-2 sm:flex-row">
            <Button variant="outline" disabled={busy} onClick={dismissPrompt}>
              Cancel
            </Button>
            <Button
              variant="outline"
              disabled={busy || !doc}
              onClick={() => run(exportCopy, () => discardExternal(id))}
            >
              Export…
            </Button>
            <Button
              disabled={busy || !doc}
              onClick={() => run(saveExternalToLibrary, () => useUi.getState().closeDocument(id))}
            >
              Save to library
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
          <AlertDialogTitle>Quit and lose your changes?</AlertDialogTitle>
          <AlertDialogDescription>
            {count === 1 ? "An opened PDF has" : `${pluralize(count, "opened PDF")} have`} edits that aren’t
            saved to your library or exported. They’ll be lost if you quit now.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <Button variant="outline" onClick={dismissPrompt}>
            Cancel
          </Button>
          <Button variant="destructive" onClick={() => void getCurrentWindow().destroy()}>
            Quit anyway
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
