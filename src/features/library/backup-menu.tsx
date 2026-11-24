import { useQueryClient } from "@tanstack/react-query";
import { ArchiveRestoreIcon, DatabaseBackupIcon, EllipsisVerticalIcon } from "lucide-react";
import { useState } from "react";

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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

import { t } from "@/lib/i18n";

import { backUpLibrary, pickBackupFile, restoreLibrary } from "./backup";

/** Sidebar-footer menu: back up the whole library, or merge a backup back in. */
export function BackupMenu() {
  const qc = useQueryClient();
  const [toRestore, setToRestore] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    try {
      await task();
    } finally {
      setBusy(false);
    }
  };

  const confirmRestore = () => {
    const src = toRestore;
    setToRestore(null);
    if (src) void run(() => restoreLibrary(qc, src));
  };

  return (
    <>
      <DropdownMenu>
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label={t("backup.menu")} disabled={busy}>
                <EllipsisVerticalIcon />
              </Button>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent>{t("backup.menu")}</TooltipContent>
        </Tooltip>
        <DropdownMenuContent align="end" side="top">
          <DropdownMenuItem onSelect={() => void run(backUpLibrary)}>
            <DatabaseBackupIcon /> {t("backup.backUp")}
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() =>
              void pickBackupFile().then((path) => {
                if (path) setToRestore(path);
              })
            }
          >
            <ArchiveRestoreIcon /> {t("backup.restoreFrom")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <AlertDialog open={toRestore !== null} onOpenChange={(open) => !open && setToRestore(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("backup.confirmTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("backup.confirmDescription")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={confirmRestore}>{t("common.restore")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
