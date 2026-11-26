import { normalizeUnicode } from "pdfjs-dist";
import { toast } from "sonner";

import { t } from "@/lib/i18n";

/** Ligatures split, odd spaces made plain (pdf.js's own clean-up for copied text). */
const tidy = (text: string): string => normalizeUnicode(text) as string;

/** The selected text if the selection is in a page's text layer, else "". */
export function selectedPdfText(): string {
  const selection = document.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return "";
  const node = selection.getRangeAt(0).commonAncestorContainer;
  const el = node instanceof Element ? node : node.parentElement;
  // Selections across pages share an ancestor above the layers: check both ends instead.
  const inLayer = (n: Node | null) =>
    !!(n instanceof Element ? n : n?.parentElement)?.closest(".pdf-text-layer");
  if (!el?.closest(".pdf-text-layer") && !(inLayer(selection.anchorNode) && inLayer(selection.focusNode)))
    return "";
  return selection.toString().replace(/\0/g, "");
}

export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(tidy(text));
    toast.success(t("text.copied"));
  } catch {
    toast.error(t("text.copyFailed"));
  }
}

let installed = false;

/** Copying from page text puts tidied text on the clipboard (ligatures, odd spaces, NULs). */
export function installCopyHandler() {
  if (installed) return;
  installed = true;
  document.addEventListener("copy", (e) => {
    const text = selectedPdfText();
    if (!text || !e.clipboardData) return;
    e.clipboardData.setData("text/plain", tidy(text));
    e.preventDefault();
  });
}
