import {
  FileWarningIcon,
  LayoutGridIcon,
  LibraryBigIcon,
  Loader2Icon,
  MessageSquareTextIcon,
  SearchIcon,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Toggle } from "@/components/ui/toggle";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useDocumentAnnotations } from "@/features/annotations/autosave";
import { AnnotationLayer } from "@/features/annotations/layer";
import { annotationFraction } from "@/features/annotations/list";
import { AnnotationsPanel } from "@/features/annotations/panel";
import { useAnnotationUi, useToolStore } from "@/features/annotations/store";
import { AnnotationToolbar } from "@/features/annotations/toolbar";
import { useAnnotationShortcuts } from "@/features/annotations/use-annotation-shortcuts";
import { requestCloseTab, saveExternalToLibrary } from "@/features/external/external";
import { FormLayer } from "@/features/forms/form-layer";
import { useDocumentForms } from "@/features/forms/use-document-forms";
import { LinkLayer } from "@/features/links/link-layer";
import type { DocPosition } from "@/features/links/use-page-links";
import { openOrganizer } from "@/features/organizer/store";
import { LabelWithShortcut } from "@/features/shortcuts/shortcut-keys";
import { ariaKeyshortcuts } from "@/features/shortcuts/keys";
import { SHORTCUTS } from "@/features/shortcuts/shortcuts";
import { FindBar } from "@/features/text/find-bar";
import { TextLayerView } from "@/features/text/text-layer";
import { useFindInDocument } from "@/features/text/use-find";
import type { Annotation, Document } from "@/lib/api";
import { t } from "@/lib/i18n";
import { useDocument } from "@/lib/queries";
import { useLibraryActions } from "@/stores/library-actions";
import { isMac } from "@/stores/selection";
import { LIBRARY_TAB, useUi } from "@/stores/ui";
import { DEFAULT_VIEW, useViewerStore } from "@/stores/viewer";

import { ExportMenu } from "./export-menu";
import { clampZoom, zoomIn, zoomOut, type FitMode } from "./layout";
import { PagesView, type PagesViewApi } from "./pages-view";
import { usePdfDocument, type PageInfo } from "./pdf";
import { ThumbnailRail } from "./thumbnail-rail";
import { ViewerToolbar } from "./viewer-toolbar";

function ViewerMessage({
  title,
  message,
  docId,
  external,
}: {
  title: string;
  message: string;
  docId: string;
  external: boolean;
}) {
  const openDialog = useLibraryActions((s) => s.openDialog);
  const setActiveTab = useUi((s) => s.setActiveTab);
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 bg-canvas p-8 text-center">
      <FileWarningIcon className="size-10 text-muted-foreground" aria-hidden />
      <div className="space-y-1">
        <h2 className="font-medium">{title}</h2>
        <p className="max-w-md text-sm text-muted-foreground">{message}</p>
      </div>
      <div className="flex gap-2">
        <Button variant="outline" onClick={() => setActiveTab(LIBRARY_TAB)}>
          {t("viewer.backToLibrary")}
        </Button>
        {external ? (
          <Button variant="ghost" onClick={() => void requestCloseTab(docId)}>
            {t("common.close")}
          </Button>
        ) : (
          <Button
            variant="ghost"
            className="text-destructive"
            onClick={() => {
              setActiveTab(LIBRARY_TAB);
              openDialog({ kind: "delete", ids: [docId] });
            }}
          >
            {t("viewer.removeFromLibrary")}
          </Button>
        )}
      </div>
    </div>
  );
}

const NO_PAGES: PageInfo[] = [];

/** Toolbar controls for a PDF opened from outside the library. */
function ExternalActions({ doc }: { doc: Document }) {
  const [busy, setBusy] = useState(false);
  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <Badge variant="outline" className="mr-1 hidden text-muted-foreground @4xl:inline-flex">
            {t("viewer.notInLibrary")}
          </Badge>
        </TooltipTrigger>
        <TooltipContent className="max-w-64">
          {t("viewer.notInLibraryTooltip", { path: doc.path })}
        </TooltipContent>
      </Tooltip>
      <Button
        size="sm"
        className="mr-1 h-8"
        aria-label={t("viewer.saveToLibrary")}
        disabled={busy || doc.missing}
        onClick={() => {
          setBusy(true);
          void saveExternalToLibrary(doc).finally(() => setBusy(false));
        }}
      >
        <LibraryBigIcon />
        <span className="hidden @3xl:inline">{t("viewer.saveToLibrary")}</span>
      </Button>
    </>
  );
}

export function Viewer({ docId }: { docId: string }) {
  const { doc, settled } = useDocument(docId);
  const pdfState = usePdfDocument(doc);
  const viewZoom = useViewerStore((s) => (s.byDoc[docId] ?? DEFAULT_VIEW).zoom);
  const viewFit = useViewerStore((s) => (s.byDoc[docId] ?? DEFAULT_VIEW).fit);
  const showThumbnails = useViewerStore((s) => (s.byDoc[docId] ?? DEFAULT_VIEW).showThumbnails);
  const showAnnotations = useViewerStore((s) => (s.byDoc[docId] ?? DEFAULT_VIEW).showAnnotations);
  const update = useViewerStore((s) => s.update);
  const closeDocument = useUi((s) => s.closeDocument);
  const isActive = useUi((s) => s.activeTab === docId);
  const api = useRef<PagesViewApi>(null);
  const [page, setPage] = useState(() => (useViewerStore.getState().byDoc[docId] ?? DEFAULT_VIEW).page);
  const [effectiveZoom, setEffectiveZoom] = useState(viewZoom);
  const saveTimer = useRef<number | undefined>(undefined);
  const pendingPosition = useRef<{ page: number; fraction: number } | null>(null);

  // The document was deleted from the library (or the opened PDF discarded): close its tab.
  useEffect(() => {
    if (settled && !doc) closeDocument(docId);
  }, [settled, doc, docId, closeDocument]);

  const onPositionChange = useCallback(
    (p: number, fraction: number) => {
      setPage(p);
      pendingPosition.current = { page: p, fraction };
      window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(() => {
        pendingPosition.current = null;
        update(docId, { page: p, fraction });
      }, 250);
    },
    [docId, update],
  );
  useEffect(() => () => window.clearTimeout(saveTimer.current), []);

  const setZoom = useCallback(
    (zoom: number) => update(docId, { zoom: clampZoom(zoom), fit: null }),
    [docId, update],
  );
  const setFit = useCallback((fit: Exclude<FitMode, null>) => update(docId, { fit }), [docId, update]);
  const doZoomIn = useCallback(() => setZoom(zoomIn(effectiveZoom)), [setZoom, effectiveZoom]);
  const doZoomOut = useCallback(() => setZoom(zoomOut(effectiveZoom)), [setZoom, effectiveZoom]);
  const goToPage = useCallback((i: number) => api.current?.scrollToPage(i), []);

  // Zoom shortcuts while this tab is active.
  useEffect(() => {
    if (!isActive) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = isMac ? e.metaKey : e.ctrlKey;
      if (!mod || e.altKey) return;
      if (e.key === "=" || e.key === "+") doZoomIn();
      else if (e.key === "-" || e.key === "_") doZoomOut();
      else if (e.key === "0") setFit("width");
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isActive, doZoomIn, doZoomOut, setFit]);

  // Give the page area keyboard focus once loaded (arrows / PageUp / PageDown scroll).
  const ready = pdfState.status === "ready";
  // The PDF reloads when its file changes (e.g. an opened PDF saved to the library now reads
  // from its library copy), which remounts the pages at the stored position: store the
  // latest one right away so the reader stays where they were.
  useEffect(() => {
    if (ready || !pendingPosition.current) return;
    window.clearTimeout(saveTimer.current);
    update(docId, pendingPosition.current);
    pendingPosition.current = null;
  }, [ready, docId, update]);
  const formPageRevisions = useDocumentForms(
    docId,
    ready ? pdfState.pdf : null,
    ready ? pdfState.pages : null,
  );
  const annotations = useDocumentAnnotations(docId);
  useAnnotationShortcuts(docId, isActive, ready ? pdfState.pages : NO_PAGES);
  // Leaving the document drops the annotation selection.
  useEffect(() => () => useAnnotationUi.getState().clear(), [docId]);
  const loadedPdf = ready ? pdfState.pdf : null;
  const loadedPages = ready ? pdfState.pages : NO_PAGES;
  const initialPosition = useMemo(() => {
    const v = loadedPdf ? (useViewerStore.getState().byDoc[docId] ?? DEFAULT_VIEW) : DEFAULT_VIEW;
    return { page: v.page, fraction: v.fraction };
  }, [docId, loadedPdf]);
  const navigateTo = useCallback((to: DocPosition) => {
    if (to.fraction > 0) api.current?.scrollToPoint(to.pageIndex, to.fraction);
    else api.current?.scrollToPage(to.pageIndex);
  }, []);
  const renderOverlay = useCallback(
    (index: number, info: PageInfo, zoom: number) => (
      <>
        <FormLayer docId={docId} pageIndex={index} info={info} zoom={zoom} part="drawing" />
        <AnnotationLayer docId={docId} pageIndex={index} info={info} zoom={zoom} />
        {loadedPdf && (
          <TextLayerView docId={docId} pdf={loadedPdf} pageIndex={index} info={info} zoom={zoom} />
        )}
        {loadedPdf && (
          <LinkLayer
            docId={docId}
            pdf={loadedPdf}
            pages={loadedPages}
            pageIndex={index}
            info={info}
            zoom={zoom}
            onNavigate={navigateTo}
          />
        )}
        <FormLayer docId={docId} pageIndex={index} info={info} zoom={zoom} part="controls" />
      </>
    ),
    [docId, loadedPdf, loadedPages, navigateTo],
  );
  const find = useFindInDocument(docId, isActive, loadedPages, navigateTo);
  useEffect(() => {
    if (ready) api.current?.focus();
  }, [ready]);
  const pages = ready ? pdfState.pages : NO_PAGES;
  const jumpTo = useCallback(
    (a: Annotation) => {
      const info = pages[a.pageIndex];
      const fraction = info ? annotationFraction(a, { view: info.view, rotation: info.rotation }) : 0;
      api.current?.scrollToPoint(a.pageIndex, fraction);
      useToolStore.getState().set({ tool: "select" });
      useAnnotationUi.getState().select(docId, [a.id]);
    },
    [docId, pages],
  );

  if (!doc) return null;
  if (pdfState.status === "error")
    return (
      <ViewerMessage
        title={pdfState.title}
        message={pdfState.message}
        docId={docId}
        external={doc.external}
      />
    );

  const pageCount = ready ? pdfState.pages.length : doc.pageCount;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ViewerToolbar
        title={doc.displayName}
        page={page}
        pageCount={pageCount}
        zoom={effectiveZoom}
        fit={viewFit}
        showThumbnails={showThumbnails}
        onToggleThumbnails={() => update(docId, { showThumbnails: !showThumbnails })}
        onGoToPage={goToPage}
        onZoom={setZoom}
        onZoomIn={doZoomIn}
        onZoomOut={doZoomOut}
        onFit={setFit}
        annotate={annotations.loading ? undefined : <AnnotationToolbar docId={docId} />}
      >
        <Tooltip>
          <TooltipTrigger asChild>
            <Toggle
              size="sm"
              pressed={showAnnotations}
              onPressedChange={() => update(docId, { showAnnotations: !showAnnotations })}
              aria-label={t("annotations.panel.toggle")}
            >
              <MessageSquareTextIcon />
            </Toggle>
          </TooltipTrigger>
          <TooltipContent>{t("annotations.panel.toggle")}</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Toggle
              size="sm"
              pressed={find.open}
              disabled={!ready}
              onPressedChange={(pressed) => (pressed ? find.openFind() : find.close())}
              aria-label={t("text.find.button")}
              aria-keyshortcuts={ariaKeyshortcuts(SHORTCUTS.findInDocument, isMac)}
            >
              <SearchIcon />
            </Toggle>
          </TooltipTrigger>
          <TooltipContent>
            <LabelWithShortcut label={t("text.find.button")} combo={SHORTCUTS.findInDocument} />
          </TooltipContent>
        </Tooltip>
        {doc.external && <ExternalActions doc={doc} />}
        {/* Organizing creates a library document, so it's for library PDFs only. */}
        {!doc.external && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t("viewer.organizePages")}
                disabled={doc.missing}
                onClick={() => openOrganizer([doc.id])}
              >
                <LayoutGridIcon />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t("viewer.organizePages")}</TooltipContent>
          </Tooltip>
        )}
        <ExportMenu doc={doc} />
      </ViewerToolbar>
      {/* Panels fit themselves to this area's width (container queries), not the window's. */}
      <div className="@container relative flex min-h-0 flex-1">
        {ready && showThumbnails && (
          <div className="hidden @lg:block">
            <ThumbnailRail doc={doc} pages={pdfState.pages} current={page} onSelect={goToPage} />
          </div>
        )}
        <div className="relative min-w-0 flex-1">
          {ready && find.open && (
            <FindBar
              doc={doc}
              pdf={pdfState.pdf}
              currentPage={page}
              inputRef={find.inputRef}
              onClose={() => api.current?.focus()}
            />
          )}
          {ready ? (
            <PagesView
              apiRef={api}
              pdf={pdfState.pdf}
              pages={pdfState.pages}
              zoom={viewZoom}
              fit={viewFit}
              initial={initialPosition}
              onZoomRequest={setZoom}
              onEffectiveZoom={setEffectiveZoom}
              onPositionChange={onPositionChange}
              renderOverlay={renderOverlay}
              pageRevisions={formPageRevisions}
            />
          ) : (
            <div
              className="flex h-full items-center justify-center gap-2 bg-canvas text-sm text-muted-foreground"
              role="status"
              aria-busy
            >
              <Loader2Icon className="size-4 animate-spin" aria-hidden />{" "}
              {t("viewer.opening", { name: doc.displayName })}
            </div>
          )}
        </div>
        {ready && showAnnotations && !annotations.loading && (
          // Beside the pages when there's room, otherwise over them.
          <div className="absolute inset-y-0 right-0 z-20 max-w-full shadow-xl @3xl:static @3xl:shadow-none">
            <AnnotationsPanel docId={docId} pages={pages} onJump={jumpTo} />
          </div>
        )}
      </div>
    </div>
  );
}
