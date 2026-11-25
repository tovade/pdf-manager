import { toast } from "sonner";

import { commands, errorMessage, type Document } from "@/lib/api";
import { isPdf } from "@/lib/document-format";
import { t } from "@/lib/i18n";
import { useUi } from "@/stores/ui";

/** Opening more than this many tabs at once asks the user to narrow the selection. */
const MAX_OPEN_AT_ONCE = 10;

/**
 * Opens documents: PDFs in viewer tabs (the last one becomes active), Office documents in
 * the app the system associates with them (Word, PowerPoint, Excel).
 */
export function openDocuments(docs: readonly Document[]): void {
  const available = docs.filter((d) => !d.missing);
  if (available.length < docs.length) {
    const missing = docs.find((d) => d.missing);
    toast.error(t("library.openMissingTitle"), {
      description: t("library.openMissingDescription", { name: missing?.displayName ?? "" }),
    });
  }
  if (available.length > MAX_OPEN_AT_ONCE) {
    toast.info(t("library.openTooMany", { count: MAX_OPEN_AT_ONCE }));
    return;
  }
  const { openDocument } = useUi.getState();
  for (const d of available) {
    if (isPdf(d)) openDocument(d.id);
    else void openInApp(d);
  }
}

async function openInApp(doc: Document): Promise<void> {
  try {
    await commands.openDocumentInApp(doc.id);
  } catch (error) {
    toast.error(t("library.openInAppFailed", { name: doc.displayName }), {
      description: errorMessage(error),
    });
  }
}
