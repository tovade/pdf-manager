import {
  FileSpreadsheetIcon,
  FileTextIcon,
  FileWarningIcon,
  PresentationIcon,
  type LucideIcon,
} from "lucide-react";
import { useState } from "react";

import type { Document, DocumentFormat } from "@/lib/api";
import { cn } from "@/lib/utils";

import { thumbnailUrl } from "./thumbnail-url";

interface ThumbnailProps {
  doc: Document;
  /** Requested pixel width (snapped to buckets by the backend). */
  width: number;
  page?: number;
  className?: string;
  /**
   * "fill" (default) letterboxes the page in the box `className` gives; "natural" sizes the image
   * to the page's own shape within its parent (for the library shelf).
   */
  fit?: "fill" | "natural";
}

const FORMAT_ICONS: Record<DocumentFormat, LucideIcon> = {
  pdf: FileTextIcon,
  docx: FileTextIcon,
  pptx: PresentationIcon,
  xlsx: FileSpreadsheetIcon,
};

/** Accent of each Office format's badge (the colors their apps are known by). */
const FORMAT_BADGE: Record<Exclude<DocumentFormat, "pdf">, string> = {
  docx: "bg-blue-600",
  pptx: "bg-orange-600",
  xlsx: "bg-green-700",
};

/** Small "DOCX"/"PPTX"/"XLSX" tag, so Office documents stand out from PDFs. */
export function FormatBadge({ format, className }: { format: DocumentFormat; className?: string }) {
  if (format === "pdf") return null;
  return (
    <span
      className={cn(
        "rounded-sm px-1 py-px text-[10px] leading-none font-semibold tracking-wide text-white uppercase",
        FORMAT_BADGE[format],
        className,
      )}
    >
      {format}
    </span>
  );
}

function ThumbnailImage({ doc, width, page = 0, className, fit = "fill" }: ThumbnailProps) {
  const natural = fit === "natural";
  const [state, setState] = useState<"loading" | "loaded" | "failed">("loading");
  // Office documents only have a preview when their app embedded one when saving.
  if (doc.missing || state === "failed") {
    const Icon = doc.missing ? FileWarningIcon : FORMAT_ICONS[doc.format];
    return (
      <div
        className={cn(
          "flex items-center justify-center bg-muted text-muted-foreground",
          natural && "aspect-[3/4] h-full max-w-full",
          className,
        )}
        aria-hidden
      >
        <Icon className="size-1/4 max-h-8 max-w-8 min-w-4" />
      </div>
    );
  }
  return (
    <img
      src={thumbnailUrl(doc, page, width)}
      alt=""
      loading="lazy"
      decoding="async"
      draggable={false}
      onLoad={() => setState("loaded")}
      onError={() => setState("failed")}
      className={cn(
        "bg-white object-contain transition-opacity duration-200",
        natural && "max-h-full max-w-full",
        state === "loading" ? "animate-pulse bg-muted opacity-60" : "opacity-100",
        // Until it loads the image has no size, so hold a page-shaped placeholder.
        natural && state === "loading" && "aspect-[3/4] h-full",
        className,
      )}
    />
  );
}

/** First-page thumbnail with loading/fallback states. Remounts when the content changes. */
export function Thumbnail(props: ThumbnailProps) {
  return <ThumbnailImage key={`${props.doc.hash}:${String(props.doc.missing)}`} {...props} />;
}
