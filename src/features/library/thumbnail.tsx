import { FileTextIcon, FileWarningIcon } from "lucide-react";
import { useState } from "react";

import type { Document } from "@/lib/api";
import { cn } from "@/lib/utils";

import { thumbnailUrl } from "./thumbnail-url";

interface ThumbnailProps {
  doc: Document;
  /** Requested pixel width (snapped to buckets by the backend). */
  width: number;
  page?: number;
  className?: string;
}

function ThumbnailImage({ doc, width, page = 0, className }: ThumbnailProps) {
  const [state, setState] = useState<"loading" | "loaded" | "failed">("loading");
  if (doc.missing || state === "failed") {
    const Icon = doc.missing ? FileWarningIcon : FileTextIcon;
    return (
      <div
        className={cn("flex items-center justify-center bg-muted text-muted-foreground", className)}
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
        state === "loading" ? "animate-pulse bg-muted opacity-60" : "opacity-100",
        className,
      )}
    />
  );
}

/** First-page thumbnail with loading/fallback states. Remounts when the content changes. */
export function Thumbnail(props: ThumbnailProps) {
  return <ThumbnailImage key={`${props.doc.hash}:${String(props.doc.missing)}`} {...props} />;
}
