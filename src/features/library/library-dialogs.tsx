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
import { errorMessage } from "@/lib/api";
import { PATTERN_TOKENS, previewBatch } from "@/lib/batch-rename";
import { pluralize } from "@/lib/format";
import { useBatchRename, useDeleteDocuments, useDocuments } from "@/lib/queries";
import { cn } from "@/lib/utils";
import { useLibraryActions } from "@/stores/library-actions";
import { useSelection } from "@/stores/selection";
import { useUi } from "@/stores/ui";

function DeleteDialog({ ids }: { ids: string[] }) {
  const close = useLibraryActions((s) => s.closeDialog);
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
        useSelection.getState().clear();
        toast.success(
          names.length === 1 ? `Deleted “${names[0] ?? ""}”` : `Deleted ${pluralize(names.length, "PDF")}`,
        );
      },
    });
  };

  return (
    <AlertDialog open onOpenChange={(open) => !open && close()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {names.length === 1 ? `Delete “${names[0] ?? ""}”?` : `Delete ${pluralize(names.length, "PDF")}?`}
          </AlertDialogTitle>
          <AlertDialogDescription>
            This removes the library’s copy of {names.length === 1 ? "the file" : "these files"} and{" "}
            {names.length === 1 ? "its" : "their"} annotations. This can’t be undone. Files you imported from
            elsewhere on your computer are not affected.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {names.length > 1 && (
          <ul className="max-h-40 overflow-y-auto rounded-md border bg-muted/40 px-3 py-2 text-sm">
            {names.slice(0, 50).map((n) => (
              <li key={n} className="truncate">
                {n}
              </li>
            ))}
            {names.length > 50 && <li className="text-muted-foreground">…and {names.length - 50} more</li>}
          </ul>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={confirm}>
            Delete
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

  const opts = useDeferredValue({ pattern, start, find, replace });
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
      toast.success(`Renamed ${pluralize(changed, "PDF")}`);
    } catch (err) {
      setServerError(errorMessage(err));
    }
  };

  const insertToken = (token: string) => setPattern((p) => p + token);

  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Rename {pluralize(items.length, "PDF")}</DialogTitle>
          <DialogDescription>Build new names from a pattern. Changes are previewed below.</DialogDescription>
        </DialogHeader>

        <form
          className="grid gap-3 sm:grid-cols-[1fr_6rem]"
          onSubmit={(e) => {
            e.preventDefault();
            if (!errors && changed) void apply();
          }}
        >
          <div className="grid gap-1.5">
            <Label htmlFor={patternId}>Pattern</Label>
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
            <Label htmlFor={startId}>Start at</Label>
            <Input
              id={startId}
              type="number"
              min={0}
              value={start}
              onChange={(e) => setStart(Math.max(0, Math.floor(Number(e.target.value) || 0)))}
            />
          </div>
          <div className="flex flex-wrap gap-1.5 sm:col-span-2">
            {PATTERN_TOKENS.map((t) => (
              <Button
                key={t.token}
                type="button"
                variant="outline"
                size="xs"
                onClick={() => insertToken(t.token)}
                title={t.help}
                className="font-mono"
              >
                {t.token}
              </Button>
            ))}
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor={findId}>Find in name (optional)</Label>
            <Input id={findId} value={find} onChange={(e) => setFind(e.target.value)} spellCheck={false} />
          </div>
          <div className="grid gap-1.5 sm:col-span-1">
            <Label htmlFor={replaceId}>Replace with</Label>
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
          aria-label="Rename preview"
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
                    <TriangleAlertIcon className="size-3" /> {r.error}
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
          <p className="mr-auto text-xs text-muted-foreground">
            {errors
              ? `${pluralize(errors, "name")} need${errors === 1 ? "s" : ""} fixing`
              : `${pluralize(changed, "PDF")} will be renamed`}
          </p>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button disabled={errors > 0 || changed === 0 || batch.isPending} onClick={() => void apply()}>
            Rename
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
