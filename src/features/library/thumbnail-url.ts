import { convertFileSrc } from "@tauri-apps/api/core";

import type { Document } from "@/lib/api";

/** URL for the lazily rendered, cached `thumb://` protocol. `v` busts the cache on content change. */
export function thumbnailUrl(doc: Pick<Document, "id" | "hash">, page: number, width: number): string {
  return `${convertFileSrc(doc.id, "thumb")}?page=${page}&w=${width}&v=${doc.hash.slice(0, 12)}`;
}
