import { useQueryClient } from "@tanstack/react-query";
import { ArrowRightIcon, TriangleAlertIcon } from "lucide-react";
import { useDeferredValue, useId, useMemo, useState } from "react";
import { toast } from "sonner";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cancelSaves } from "@/features/annotations/autosave";
import { useAnnotationStore } from "@/features/annotations/store";
import { forgetHistory } from "@/features/history/timeline";
import { forgetSearch } from "@/features/text/search-store";
import { errorMessage } from "@/lib/api";
import { patternTokens, previewBatch } from "@/lib/batch-rename";
import { t } from "@/lib/i18n";
import { queryKeys, useBatchRename, useDeleteDocuments, useDocuments } from "@/lib/queries";
import { cn } from "@/lib/utils";
import { useLibraryActions } from "@/stores/library-actions";
import { useSelection } from "@/stores/selection";
import { useUi } from "@/stores/ui";
import { useViewerStore } from "@/stores/viewer";

function DeleteDialog({ ids }: { ids: string[] }) {
  const close = useLibraryActions((s) => s.closeDialog);
  const qc = useQueryClient();
  const { data: docs } = useDocuments();
  const del = useDeleteDocuments();
  const names = useMemo(() => {
    const set = new Set(ids);
    return (docs ?? []).filter((d) => set.has(d.id)).map((d) => d.displayName);
  }, [docs, ids]);

  const confirm = () => {
    close();
    del.mutate(ids, {
      onSuccess: () => {
        useUi.getState().closeDocuments(ids);
        cancelSaves(ids);
        useAnnotationStore.getState().forget(ids);
        forgetHistory(ids);
        forgetSearch(ids);
        useViewerStore.getState().forget(ids);
        for (const id of ids) qc.removeQueries({ queryKey: queryKeys.annotations(id) });
        useSelection.getState().clear();
        toast.success(
          names.length === 1
            ? t("documents.deletedOne", { name: names[0] ?? "" })
            : t("documents.deletedMany", { count: names.length }),
        );
      },
    });
  };

  return (
    <AlertDialog open onOpenChange={(open) => !open && close()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {names.length === 1
              ? t("documents.deleteTitleOne", { name: names[0] ?? "" })
              : t("documents.deleteTitleMany", { count: names.length })}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {names.length === 1 ? t("documents.deleteDescriptionOne") : t("documents.deleteDescriptionMany")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {names.length > 1 && (
          <ul className="max-h-40 overflow-y-auto rounded-md border bg-muted/40 px-3 py-2 text-sm">
            {names.slice(0, 50).map((n) => (
              <li key={n} className="truncate">
                {n}
              </li>
            ))}
            {names.length > 50 && (
              <li className="text-muted-foreground">{t("common.andMore", { count: names.length - 50 })}</li>
            )}
          </ul>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={confirm}>
            {t("common.delete")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function BatchRenameDialog({ ids }: { ids: string[] }) {
  const close = useLibraryActions((s) => s.closeDialog);
  const { data: docs } = useDocuments();
  const batch = useBatchRename();
  const [pattern, setPattern] = useState("{name}");
  const [start, setStart] = useState(1);
  const [find, setFind] = useState("");
  const [replace, setReplace] = useState("");
  const [serverError, setServerError] = useState<string | null>(null);
  const patternId = useId();
  const startId = useId();
  const findId = useId();
  const replaceId = useId();

  const rawOpts = useMemo(() => ({ pattern, start, find, replace }), [pattern, start, find, replace]);
  const opts = useDeferredValue(rawOpts);
  const { items, others } = useMemo(() => {
    const byId = new Map((docs ?? []).map((d) => [d.id, d]));
    const set = new Set(ids);
    return {
      // Keep the visible order the user selected in.
      items: ids.flatMap((id) => {
        const d = byId.get(id);
        return d ? [d] : [];
      }),
      others: (docs ?? []).filter((d) => !set.has(d.id)),
    };
  }, [docs, ids]);
  const rows = useMemo(() => previewBatch(items, others, opts), [items, others, opts]);
  const errors = rows.filter((r) => r.error).length;
  const changed = rows.filter((r) => r.changed).length;

  const apply = async () => {
    try {
      await batch.mutateAsync(rows.map((r) => ({ id: r.id, name: r.to })));
      close();
      toast.success(t("batchRename.renamed", { count: changed }));
    } catch (err) {
      setServerError(errorMessage(err));
    }
  };

  const insertToken = (token: string) => setPattern((p) => p + token);

  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("batchRename.title", { count: items.length })}</DialogTitle>
          <DialogDescription>{t("batchRename.description")}</DialogDescription>
        </DialogHeader>

        <form
          className="grid gap-3 sm:grid-cols-[1fr_6rem]"
          onSubmit={(e) => {
            e.preventDefault();
            if (!errors && changed) void apply();
          }}
        >
          <div className="grid gap-1.5">
            <Label htmlFor={patternId}>{t("batchRename.pattern")}</Label>
            <Input
              id={patternId}
              value={pattern}
              autoFocus
              spellCheck={false}
              onChange={(e) => {
                setPattern(e.target.value);
                setServerError(null);
              }}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor={startId}>{t("batchRename.startAt")}</Label>
            <Input
              id={startId}
              type="number"
              min={0}
              value={start}
              onChange={(e) => setStart(Math.max(0, Math.floor(Number(e.target.value) || 0)))}
            />
          </div>
          <div className="flex flex-wrap gap-1.5 sm:col-span-2">
            {patternTokens().map((tok) => (
              <Button
                key={tok.token}
                type="button"
                variant="outline"
                size="xs"
                onClick={() => insertToken(tok.token)}
                title={tok.help}
                aria-label={`${tok.token}: ${tok.help}`}
                className="font-mono"
              >
                {tok.token}
              </Button>
            ))}
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor={findId}>{t("batchRename.find")}</Label>
            <Input id={findId} value={find} onChange={(e) => setFind(e.target.value)} spellCheck={false} />
          </div>
          <div className="grid gap-1.5 sm:col-span-1">
            <Label htmlFor={replaceId}>{t("batchRename.replace")}</Label>
            <Input
              id={replaceId}
              value={replace}
              onChange={(e) => setReplace(e.target.value)}
              spellCheck={false}
              disabled={!find}
            />
          </div>
          <button type="submit" hidden />
        </form>

        <div
          className="min-h-0 flex-1 overflow-y-auto rounded-md border"
          role="table"
          aria-label={t("batchRename.preview")}
        >
          {rows.map((r) => (
            <div
              key={r.id}
              role="row"
              className={cn(
                "grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 border-b px-3 py-1.5 text-sm last:border-b-0",
                r.error && "bg-destructive/5",
              )}
            >
              <span role="cell" className="truncate text-muted-foreground">
                {r.from}
              </span>
              <ArrowRightIcon className="size-3.5 text-muted-foreground" aria-hidden />
              <span role="cell" className="min-w-0">
                <span className={cn("block truncate", !r.changed && "text-muted-foreground")}>
                  {r.to || "—"}
                </span>
                {r.error && (
                  <span className="flex items-center gap-1 text-xs text-destructive">
                    <TriangleAlertIcon className="size-3" aria-hidden /> {r.error}
                  </span>
                )}
              </span>
            </div>
          ))}
        </div>

        {serverError && (
          <p role="alert" className="text-sm text-destructive">
            {serverError}
          </p>
        )}
        <DialogFooter className="items-center">
          <p className="mr-auto text-xs text-muted-foreground" role="status">
            {errors
              ? t("batchRename.needsFixing", { count: errors })
              : t("batchRename.willRename", { count: changed })}
          </p>
          <Button variant="ghost" onClick={close}>
            {t("common.cancel")}
          </Button>
          <Button disabled={errors > 0 || changed === 0 || batch.isPending} onClick={() => void apply()}>
            {t("common.rename")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function LibraryDialogs() {
  const dialog = useLibraryActions((s) => s.dialog);
  if (!dialog) return null;
  if (dialog.kind === "delete") return <DeleteDialog ids={dialog.ids} />;
  return <BatchRenameDialog ids={dialog.ids} />;
}
