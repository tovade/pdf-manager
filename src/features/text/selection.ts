/**
 * Smooth text selection across a page's gaps, ported from pdf.js's TextLayerBuilder: each
 * text layer has an invisible "end of content" sheet. While a selection is being made it
 * covers the layer and is moved right after the selection's end, so dragging over the
 * blank space between lines (or past the last line) extends the selection instead of
 * snapping back or jumping to the end of the page.
 */

interface Layer {
  /** The element that gets the `selecting` class (the CSS shows the sheet while it's set). */
  root: HTMLElement;
  /** The text container (with its pdf.js-set size). */
  content: HTMLElement;
  end: HTMLElement;
}

const layers = new Map<HTMLElement, Layer>();
let prevRange: Range | null = null;
let listening = false;

function reset({ root, content, end }: Layer) {
  content.append(end);
  end.style.width = "";
  end.style.height = "";
  end.style.userSelect = "";
  root.classList.remove("selecting");
}

function onSelectionChange() {
  const selection = document.getSelection();
  if (!selection || selection.rangeCount === 0) {
    for (const layer of layers.values()) reset(layer);
    prevRange = null;
    return;
  }
  const range = selection.getRangeAt(0);
  for (const layer of layers.values()) {
    if (range.intersectsNode(layer.content)) layer.root.classList.add("selecting");
    else reset(layer);
  }

  // Which end of the selection is moving: the start if the end stayed put.
  if (prevRange && !prevRange.startContainer.isConnected) prevRange = null;
  const modifyStart =
    prevRange !== null &&
    (range.compareBoundaryPoints(Range.END_TO_END, prevRange) === 0 ||
      range.compareBoundaryPoints(Range.START_TO_END, prevRange) === 0);
  let anchor: Node | null = modifyStart ? range.startContainer : range.endContainer;
  if (anchor.nodeType === Node.TEXT_NODE) anchor = anchor.parentNode;
  const own = anchor;
  if (!modifyStart && range.endOffset === 0 && anchor) {
    // The selection ends at the very start of a node: use the previous node with content.
    do {
      while (anchor && !anchor.previousSibling) anchor = anchor.parentNode;
      anchor = anchor?.previousSibling ?? null;
    } while (anchor && !anchor.childNodes.length);
    // Nothing before it on this page (e.g. pressing on the first letter): stay with it.
    if (!anchor?.parentElement?.closest(".pdf-text-content")) anchor = own;
  }
  const parent = anchor?.parentElement;
  const content = parent?.closest<HTMLElement>(".pdf-text-content");
  const layer = content ? layers.get(content) : undefined;
  if (anchor && parent && layer) {
    layer.end.style.width = layer.content.style.width;
    layer.end.style.height = layer.content.style.height;
    layer.end.style.userSelect = "text";
    parent.insertBefore(layer.end, modifyStart ? anchor : anchor.nextSibling);
  }
  prevRange = range.cloneRange();
}

/** Registers a rendered text layer; returns the unregister function. */
export function trackTextLayer(root: HTMLElement, content: HTMLElement, end: HTMLElement): () => void {
  const layer = { root, content, end };
  layers.set(content, layer);
  if (!listening) {
    listening = true;
    document.addEventListener("selectionchange", onSelectionChange);
  }
  // Pressing starts a selection: show the sheet right away (selectionchange comes later).
  const onDown = (e: PointerEvent) => {
    if (e.button === 0) root.classList.add("selecting");
  };
  const onUp = () => {
    if (!root.classList.contains("selecting")) return;
    const selection = document.getSelection();
    if (!selection || selection.isCollapsed) reset(layer);
  };
  root.addEventListener("pointerdown", onDown);
  window.addEventListener("pointerup", onUp);
  return () => {
    root.removeEventListener("pointerdown", onDown);
    window.removeEventListener("pointerup", onUp);
    reset(layer);
    layers.delete(content);
    if (prevRange && (!prevRange.startContainer.isConnected || content.contains(prevRange.startContainer))) {
      prevRange = null;
    }
    if (layers.size === 0 && listening) {
      listening = false;
      document.removeEventListener("selectionchange", onSelectionChange);
      prevRange = null;
    }
  };
}
