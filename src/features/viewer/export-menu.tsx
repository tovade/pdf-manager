import { ChevronDownIcon, CopyPlusIcon, FileDownIcon, ShareIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { Document } from "@/lib/api";

import { exportCopy, saveAsNewVersion } from "./export";

/** "Export" menu in the viewer toolbar. The original file is never modified. */
export function ExportMenu({ doc }: { doc: Document }) {
  const [busy, setBusy] = useState(false);
  const run = (fn: (d: Document) => Promise<void>) => {
    setBusy(true);
    void fn(doc).finally(() => setBusy(false));
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" variant="outline" className="ml-1 h-8" disabled={busy}>
          <ShareIcon />
          <span className="hidden md:inline">Export</span>
          <ChevronDownIcon className="opacity-60" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
          Annotations are flattened into a new PDF. The original stays unchanged.
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => run(exportCopy)}>
          <FileDownIcon /> Export copy…
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => run(saveAsNewVersion)}>
          <CopyPlusIcon /> Save as new version in library
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
