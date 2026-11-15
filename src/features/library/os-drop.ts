import { getCurrentWebview } from "@tauri-apps/api/webview";
import { useEffect, useRef } from "react";
import { create } from "zustand";

import { useUi } from "@/stores/ui";

/**
 * Elements that accept OS file drops carry `data-os-drop="<categoryId>"`, or
 * `data-os-drop=""` for "Uncategorized".
 */
export const OS_DROP_ATTR = "data-os-drop";

interface OsDragState {
  active: boolean;
  /** Number of dragged files that look like PDFs. */
  pdfCount: number;
  /** undefined = no specific target (drop into the current view); null = uncategorized. */
  target: string | null | undefined;
}

export const useOsDrag = create<OsDragState>()(() => ({ active: false, pdfCount: 0, target: undefined }));

function targetAt(physicalX: number, physicalY: number): string | null | undefined {
  // Tauri reports physical pixels relative to the webview.
  const ratio = window.devicePixelRatio || 1;
  const el = document.elementFromPoint(physicalX / ratio, physicalY / ratio);
  const host = el?.closest<HTMLElement>(`[${OS_DROP_ATTR}]`);
  if (!host) return undefined;
  const value = host.getAttribute(OS_DROP_ATTR) ?? "";
  return value === "" ? null : value;
}

const isPdf = (p: string) => p.toLowerCase().endsWith(".pdf");

/** Wires Tauri's native drag-drop events to `onDrop(paths, categoryId)`. Mount once. */
export function useOsFileDrop(onDrop: (paths: string[], categoryId: string | null) => void): void {
  const onDropRef = useRef(onDrop);
  useEffect(() => {
    onDropRef.current = onDrop;
  });

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;

    void getCurrentWebview()
      .onDragDropEvent(({ payload }) => {
        switch (payload.type) {
          case "enter":
            useOsDrag.setState({
              active: true,
              pdfCount: payload.paths.filter(isPdf).length,
              target: targetAt(payload.position.x, payload.position.y),
            });
            break;
          case "over":
            useOsDrag.setState({ target: targetAt(payload.position.x, payload.position.y) });
            break;
          case "drop": {
            const target = targetAt(payload.position.x, payload.position.y);
            useOsDrag.setState({ active: false, pdfCount: 0, target: undefined });
            let categoryId: string | null;
            if (target !== undefined) categoryId = target;
            else {
              const view = useUi.getState().view;
              categoryId = view.kind === "category" ? view.id : null;
            }
            // Non-PDFs are passed along too so the import report can say why they were skipped.
            if (payload.paths.length) onDropRef.current(payload.paths, categoryId);
            break;
          }
          case "leave":
            useOsDrag.setState({ active: false, pdfCount: 0, target: undefined });
            break;
        }
      })
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      });

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);
}
