import { QueryClient } from "@tanstack/react-query";

import type { Document } from "@/lib/api";

import { queryKeys } from "./queries";

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Local backend: data only changes through our own mutations.
      staleTime: Infinity,
      refetchOnWindowFocus: false,
      retry: false,
    },
  },
});

/** Current documents by id, for event handlers outside React render. */
export function queryClientDocs(): Map<string, Document> {
  const docs = queryClient.getQueryData<Document[]>(queryKeys.documents) ?? [];
  return new Map(docs.map((d) => [d.id, d]));
}
