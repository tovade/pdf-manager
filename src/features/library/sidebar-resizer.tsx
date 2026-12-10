import { useRef, type KeyboardEvent, type PointerEvent } from "react";

import { useSidebar } from "@/components/ui/sidebar";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { clampSidebar, SIDEBAR_DEFAULT, SIDEBAR_MAX, SIDEBAR_MIN, useUi } from "@/stores/ui";

/** Drag handle on the sidebar's right edge. Arrow keys resize; double-click resets. */
export function SidebarResizer() {
  const width = useUi((s) => s.sidebarWidth);
  const setWidth = useUi((s) => s.setSidebarWidth);
  const { open, isMobile } = useSidebar();
  const drag = useRef<{
    x: number;
    width: number;
    current: number;
    wrapper: HTMLElement | null;
  } | null>(null);

  if (!open || isMobile) return null;

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const wrapper = e.currentTarget.closest<HTMLElement>('[data-slot="sidebar-wrapper"]');
    drag.current = { x: e.clientX, width, current: width, wrapper };
    document.body.dataset.sidebarResizing = "";
    document.body.style.cursor = "col-resize";
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const s = drag.current;
    if (!s) return;
    const next = clampSidebar(s.width + e.clientX - s.x);
    if (next === s.current) return;
    s.current = next;
    // Update the CSS variable and handle directly during drag; commit to persisted state once on release.
    s.wrapper?.style.setProperty("--sidebar-width", `${String(next)}px`);
    e.currentTarget.style.left = `${String(next - 3)}px`;
    e.currentTarget.setAttribute("aria-valuenow", String(next));
  };
  const end = () => {
    const s = drag.current;
    drag.current = null;
    delete document.body.dataset.sidebarResizing;
    document.body.style.cursor = "";
    if (s && s.current !== s.width) setWidth(s.current);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 40 : 10;
    if (e.key === "ArrowLeft") setWidth(width - step);
    else if (e.key === "ArrowRight") setWidth(width + step);
    else if (e.key === "Home") setWidth(SIDEBAR_MIN);
    else if (e.key === "End") setWidth(SIDEBAR_MAX);
    else return;
    e.preventDefault();
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={t("library.resizeSidebar")}
      aria-valuemin={SIDEBAR_MIN}
      aria-valuemax={SIDEBAR_MAX}
      aria-valuenow={width}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onPointerCancel={end}
      onDoubleClick={() => setWidth(SIDEBAR_DEFAULT)}
      onKeyDown={onKeyDown}
      style={{ left: width - 3 }}
      className={cn(
        "fixed inset-y-0 z-20 hidden w-1.5 cursor-col-resize outline-none md:block",
        "after:absolute after:inset-y-0 after:left-[2px] after:w-px after:transition-colors",
        "hover:after:bg-primary/60 focus-visible:after:w-0.5 focus-visible:after:bg-ring",
      )}
    />
  );
}
