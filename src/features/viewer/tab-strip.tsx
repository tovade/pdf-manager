import { FileIcon, FileTextIcon, LibraryIcon, XIcon } from "lucide-react";
import { useEffect, useRef, type KeyboardEvent } from "react";

import { requestCloseTab } from "@/features/external/external";
import { t } from "@/lib/i18n";
import { useAllDocumentsById } from "@/lib/queries";
import { cn } from "@/lib/utils";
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

  return (
    <div
      ref={listRef}
      role="tablist"
      aria-label={t("tabs.label")}
      onKeyDown={onKeyDown}
      className="flex h-9 shrink-0 items-end gap-0.5 overflow-x-auto border-b bg-sidebar px-1.5 pt-1"
    >
      {tabs.map((id) => {
        const isLibrary = id === LIBRARY_TAB;
        const active = id === activeTab;
        const doc = docs.get(id);
        const external = doc?.external ?? false;
        const label = isLibrary ? t("tabs.library") : (doc?.displayName ?? t("tabs.document"));
        // Opened (not imported) PDFs get a plain file icon and say so in the tooltip.
        const Icon = isLibrary ? LibraryIcon : external ? FileIcon : FileTextIcon;
        return (
          <div
            key={id}
            className={cn(
              "group relative flex h-8 max-w-56 min-w-0 shrink-0 items-center rounded-t-md border border-b-0 text-sm",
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
                if (e.button === 1 && !isLibrary) closeDocument(id);
              }}
              className="flex h-full min-w-0 items-center gap-1.5 rounded-t-md pr-1 pl-2.5 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            >
              <Icon className="size-3.5 shrink-0" />
              <span className={cn("truncate", external && "italic")}>{label}</span>
            </button>
            {!isLibrary && (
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
            )}
          </div>
        );
      })}
    </div>
  );
}
