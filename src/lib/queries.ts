import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { toast } from "sonner";

import { commands, errorMessage, type Category, type CategoryInput, type Document } from "@/lib/api";
import { t } from "@/lib/i18n";

export const queryKeys = {
  documents: ["documents"] as const,
  categories: ["categories"] as const,
  annotations: (documentId: string) => ["annotations", documentId] as const,
  /** PDFs opened from outside the library (not part of the collection). */
  externalDocuments: ["externalDocuments"] as const,
};

export function useDocuments() {
  return useQuery({ queryKey: queryKeys.documents, queryFn: () => commands.listDocuments() });
}

export function useExternalDocuments() {
  return useQuery({
    queryKey: queryKeys.externalDocuments,
    queryFn: () => commands.listExternalDocuments(),
  });
}

/**
 * A document by id, whether in the library or opened from outside it. `settled` is true
 * once both lists are loaded (so a missing `doc` really means it's gone).
 */
export function useDocument(id: string): { doc: Document | undefined; settled: boolean } {
  const { data: docs } = useDocuments();
  const { data: external } = useExternalDocuments();
  const doc = docs?.find((d) => d.id === id) ?? external?.find((d) => d.id === id);
  return { doc, settled: docs !== undefined && external !== undefined };
}

/** Every known document (library and opened from outside it) by id. */
export function useAllDocumentsById(): Map<string, Document> {
  const { data: docs } = useDocuments();
  const { data: external } = useExternalDocuments();
  return useMemo(() => {
    const map = new Map<string, Document>();
    if (docs) for (const d of docs) map.set(d.id, d);
    if (external) for (const d of external) map.set(d.id, d);
    return map;
  }, [docs, external]);
}

export function useCategories() {
  return useQuery({ queryKey: queryKeys.categories, queryFn: () => commands.listCategories() });
}

export function invalidateLibrary(qc: QueryClient): Promise<void> {
  return qc.invalidateQueries({ queryKey: queryKeys.documents });
}

const toastError = (title: string) => (error: unknown) => {
  toast.error(title, { description: errorMessage(error) });
};

// ---- categories ---------------------------------------------------------------------

export function useCreateCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CategoryInput) => commands.createCategory(input),
    onSuccess: (created) => {
      qc.setQueryData<Category[]>(queryKeys.categories, (old) => [...(old ?? []), created]);
    },
  });
}

export function useUpdateCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: CategoryInput }) => commands.updateCategory(id, input),
    onSuccess: (updated) => {
      qc.setQueryData<Category[]>(queryKeys.categories, (old) =>
        old?.map((c) => (c.id === updated.id ? updated : c)),
      );
    },
  });
}

export function useDeleteCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => commands.deleteCategory(id),
    onSuccess: async () => {
      await Promise.all([qc.invalidateQueries({ queryKey: queryKeys.categories }), invalidateLibrary(qc)]);
    },
    onError: toastError(t("categories.deleteFailed")),
  });
}

export function useReorderCategories() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (ids: string[]) => commands.reorderCategories(ids),
    onMutate: async (ids) => {
      await qc.cancelQueries({ queryKey: queryKeys.categories });
      const previous = qc.getQueryData<Category[]>(queryKeys.categories);
      if (previous) {
        const byId = new Map(previous.map((c) => [c.id, c]));
        const next = ids.flatMap((id, i) => {
          const c = byId.get(id);
          return c ? [{ ...c, sortOrder: i }] : [];
        });
        qc.setQueryData(queryKeys.categories, next);
      }
      return { previous };
    },
    onError: (error, _ids, ctx) => {
      if (ctx?.previous) qc.setQueryData(queryKeys.categories, ctx.previous);
      toastError(t("categories.reorderFailed"))(error);
    },
  });
}

// ---- documents ----------------------------------------------------------------------

export function useMoveDocuments() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ ids, categoryId }: { ids: string[]; categoryId: string | null }) =>
      commands.moveDocuments(ids, categoryId),
    onMutate: async ({ ids, categoryId }) => {
      await qc.cancelQueries({ queryKey: queryKeys.documents });
      const previous = qc.getQueryData<Document[]>(queryKeys.documents);
      const set = new Set(ids);
      qc.setQueryData<Document[]>(queryKeys.documents, (old) =>
        old?.map((d) => (set.has(d.id) ? { ...d, categoryId } : d)),
      );
      return { previous };
    },
    onError: (error, _vars, ctx) => {
      if (ctx?.previous) qc.setQueryData(queryKeys.documents, ctx.previous);
      toastError(t("documents.moveFailed"))(error);
    },
    onSettled: () => invalidateLibrary(qc),
  });
}

/** Replaces documents in the cache with fresh copies returned by a command. */
export function mergeDocuments(qc: QueryClient, updated: readonly Document[]): void {
  const byId = new Map(updated.map((d) => [d.id, d]));
  qc.setQueryData<Document[]>(queryKeys.documents, (old) => old?.map((d) => byId.get(d.id) ?? d));
}

export function useRenameDocument() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) => commands.renameDocument(id, name),
    onSuccess: (doc) => mergeDocuments(qc, [doc]),
  });
}

export function useBatchRename() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (items: { id: string; name: string }[]) => commands.batchRename(items),
    onSuccess: (docs) => mergeDocuments(qc, docs),
  });
}

export function useDeleteDocuments() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (ids: string[]) => commands.deleteDocuments(ids),
    onSettled: () => invalidateLibrary(qc),
    onError: toastError(t("documents.deleteFailed")),
  });
}
