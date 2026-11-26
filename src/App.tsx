import { lazy, Suspense, type CSSProperties } from "react";

import { ErrorBoundary } from "@/components/error-boundary";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { useExternalOpens } from "@/features/external/external";
import { ExternalDialogs } from "@/features/external/external-dialogs";
import { AppSidebar } from "@/features/library/app-sidebar";
import { LibraryDnd } from "@/features/library/dnd";
import { useImport } from "@/features/library/import";
import { LibraryView } from "@/features/library/library-view";
import { useOsFileDrop } from "@/features/library/os-drop";
import { SidebarResizer } from "@/features/library/sidebar-resizer";
import { OrganizerDialog } from "@/features/organizer/organizer-dialog";
import { ShortcutsDialog } from "@/features/shortcuts/shortcuts-dialog";
import { useShortcutsHotkey } from "@/features/shortcuts/store";
import { TabStrip } from "@/features/viewer/tab-strip";
import { t } from "@/lib/i18n";
import { LIBRARY_TAB, tabId, tabPanelId, useUi } from "@/stores/ui";

// pdf.js is large: load the viewer only when a document is first opened.
const Viewer = lazy(() => import("@/features/viewer/viewer").then((m) => ({ default: m.Viewer })));

export default function App() {
  const sidebarWidth = useUi((s) => s.sidebarWidth);
  const sidebarOpen = useUi((s) => s.sidebarOpen);
  const setSidebarOpen = useUi((s) => s.setSidebarOpen);
  const activeTab = useUi((s) => s.activeTab);
  const hasOpenDocs = useUi((s) => s.openDocs.length > 0);
  const { importPaths } = useImport();
  useOsFileDrop((paths, categoryId) => void importPaths(paths, categoryId));
  useExternalOpens();
  useShortcutsHotkey();

  const inLibrary = activeTab === LIBRARY_TAB;
  return (
    <LibraryDnd>
      <SidebarProvider
        className="h-full min-h-0"
        open={sidebarOpen}
        onOpenChange={setSidebarOpen}
        style={{ "--sidebar-width": `${sidebarWidth}px` } as CSSProperties}
      >
        <AppSidebar />
        <SidebarResizer />
        <SidebarInset className="flex min-w-0 flex-col overflow-hidden">
          {hasOpenDocs && <TabStrip />}
          <div className="relative min-h-0 flex-1">
            {/* The library stays mounted (scroll position, selection) while a viewer is open. */}
            <div
              className="h-full"
              hidden={!inLibrary}
              {...(hasOpenDocs
                ? { role: "tabpanel", id: tabPanelId(LIBRARY_TAB), "aria-labelledby": tabId(LIBRARY_TAB) }
                : { role: "region", "aria-label": t("tabs.library") })}
            >
              <ErrorBoundary label="library">
                <LibraryView />
              </ErrorBoundary>
            </div>
            {!inLibrary && (
              <div
                className="h-full"
                role="tabpanel"
                id={tabPanelId(activeTab)}
                aria-labelledby={tabId(activeTab)}
              >
                <ErrorBoundary label="viewer" resetKey={activeTab}>
                  <Suspense fallback={<div className="h-full bg-canvas" />}>
                    <Viewer key={activeTab} docId={activeTab} />
                  </Suspense>
                </ErrorBoundary>
              </div>
            )}
          </div>
        </SidebarInset>
      </SidebarProvider>
      <OrganizerDialog />
      <ExternalDialogs />
      <ShortcutsDialog />
    </LibraryDnd>
  );
}
