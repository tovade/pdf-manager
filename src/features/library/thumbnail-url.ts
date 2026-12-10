import { convertFileSrc } from "@tauri-apps/api/core";

import type { Document } from "@/lib/api";

/** Width buckets matching the backend (`src-tauri/src/pdf/thumbs.rs`), so resizes hit browser cache. */
export const THUMB_BUCKETS = [96, 160, 240, 360, 512] as const;

export function snapThumbWidth(width: number): number {
  for (const b of THUMB_BUCKETS) {
    if (width <= b) return b;
  }
  return THUMB_BUCKETS[THUMB_BUCKETS.length - 1] ?? 512;
}

/** URL for the lazily rendered, cached `thumb://` protocol. `v` busts the cache on content change. */
export function thumbnailUrl(doc: Pick<Document, "id" | "hash">, page: number, width: number): string {
  const w = snapThumbWidth(width);
  return `${convertFileSrc(doc.id, "thumb")}?page=${page}&w=${w}&v=${doc.hash.slice(0, 12)}`;
}
