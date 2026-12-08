import { FileIcon, FileTextIcon, LibraryIcon, XIcon } from "lucide-react";
import { useEffect, useRef, type KeyboardEvent } from "react";

import { requestCloseTab } from "@/features/external/external";
import { t } from "@/lib/i18n";
import { useAllDocumentsById } from "@/lib/queries";
import { cn } from "@/lib/utils";
import { SidebarToggle } from "@/features/library/sidebar-toggle";
import { isMac } from "@/stores/selection";
import { LIBRARY_TAB, tabId, tabPanelId, useUi } from "@/stores/ui";

/** Tabs: Library + one per open document. ⌘/Ctrl+W closes, Ctrl+Tab cycles. */
export function TabStrip() {
  const openDocs = useUi((s) => s.openDocs);
  const activeTab = useUi((s) => s.activeTab);
  const setActiveTab = useUi((s) => s.setActiveTab);
  const docs = useAllDocumentsById();
  const closeDocument = (id: string) => void requestCloseTab(id);
  const tabs = [LIBRARY_TAB, ...openDocs];
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      const mod = isMac ? e.metaKey : e.ctrlKey;
      const { activeTab: active, openDocs: open } = useUi.getState();
      const all = [LIBRARY_TAB, ...open];
      if (mod && e.key.toLowerCase() === "w" && active !== LIBRARY_TAB) {
        e.preventDefault();
        void requestCloseTab(active);
      } else if (e.ctrlKey && e.key === "Tab" && all.length > 1) {
        e.preventDefault();
        const i = all.indexOf(active);
        const next = all[(i + (e.shiftKey ? -1 : 1) + all.length) % all.length];
        if (next) useUi.getState().setActiveTab(next);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Arrow keys move between tabs (WAI-ARIA tabs pattern).
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = tabs.indexOf(activeTab);
    let next: number | null = null;
    if (e.key === "ArrowRight") next = (i + 1) % tabs.length;
    else if (e.key === "ArrowLeft") next = (i - 1 + tabs.length) % tabs.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = tabs.length - 1;
    const id = next === null ? undefined : tabs[next];
    if (!id) return;
    e.preventDefault();
    setActiveTab(id);
    requestAnimationFrame(() =>
      listRef.current?.querySelector<HTMLElement>(`[data-tab="${CSS.escape(id)}"]`)?.focus(),
    );
  };

  const libraryActive = activeTab === LIBRARY_TAB;
  return (
    <div className="flex h-9 shrink-0 items-stretch border-b bg-sidebar">
      {/* The library header has its own sidebar toggle; a document needs one here. */}
      {!libraryActive && (
        <div className="flex shrink-0 items-center pl-1.5">
          <SidebarToggle className="size-7" />
        </div>
      )}
      <div
        ref={listRef}
        role="tablist"
        aria-label={t("tabs.label")}
        onKeyDown={onKeyDown}
        className="flex min-w-0 flex-1 items-stretch pl-1.5"
      >
        {/* Library: a fixed "home" button, set apart from the document tabs. */}
        <div className="flex shrink-0 items-center">
          <button
            type="button"
            role="tab"
            data-tab={LIBRARY_TAB}
            id={tabId(LIBRARY_TAB)}
            aria-selected={libraryActive}
            aria-controls={libraryActive ? tabPanelId(LIBRARY_TAB) : undefined}
            tabIndex={libraryActive ? 0 : -1}
            onClick={() => setActiveTab(LIBRARY_TAB)}
            className={cn(
              "flex h-7 items-center gap-1.5 rounded-md px-2.5 text-sm font-medium outline-none",
              "focus-visible:ring-2 focus-visible:ring-ring",
              libraryActive
                ? "bg-background text-foreground shadow-xs ring-1 ring-border"
                : "text-muted-foreground hover:bg-sidebar-accent hover:text-foreground",
            )}
          >
            <LibraryIcon className="size-4 shrink-0" aria-hidden />
            <span>{t("tabs.library")}</span>
          </button>
          <div aria-hidden className="mx-2 h-5 w-px bg-border" />
        </div>
        <div className="flex min-w-0 flex-1 [scrollbar-width:thin] items-end gap-0.5 overflow-x-auto overflow-y-hidden pt-1 pr-1.5">
          {openDocs.map((id) => {
            const active = id === activeTab;
            const doc = docs.get(id);
            const external = doc?.external ?? false;
            const label = doc?.displayName ?? t("tabs.document");
            // Opened (not imported) PDFs get a plain file icon and say so in the tooltip.
            const Icon = external ? FileIcon : FileTextIcon;
            return (
              <div
                key={id}
                className={cn(
                  // Tabs shrink (down to a short label) before the strip has to scroll.
                  "group relative flex h-8 max-w-56 min-w-28 shrink items-center rounded-t-md border border-b-0 text-sm",
                  active
                    ? "border-border bg-background text-foreground after:absolute after:inset-x-0 after:-bottom-px after:h-px after:bg-background"
                    : "border-transparent text-muted-foreground hover:bg-accent/60",
                )}
              >
                <button
                  type="button"
                  role="tab"
                  data-tab={id}
                  id={tabId(id)}
                  aria-selected={active}
                  aria-controls={active ? tabPanelId(id) : undefined}
                  tabIndex={active ? 0 : -1}
                  title={external ? t("tabs.notInLibrary", { name: label }) : label}
                  onClick={() => setActiveTab(id)}
                  onAuxClick={(e) => {
                    if (e.button === 1) closeDocument(id);
                  }}
                  className="flex h-full min-w-0 items-center gap-1.5 rounded-t-md pr-1 pl-2.5 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                >
                  <Icon className="size-3.5 shrink-0" />
                  <span className={cn("truncate", external && "italic")}>{label}</span>
                </button>
                <button
                  type="button"
                  aria-label={t("tabs.close", { name: label })}
                  tabIndex={-1}
                  onClick={() => closeDocument(id)}
                  className={cn(
                    "mr-1 flex size-5 shrink-0 items-center justify-center rounded hover:bg-muted",
                    active ? "opacity-70" : "opacity-0 group-hover:opacity-70",
                  )}
                >
                  <XIcon className="size-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
