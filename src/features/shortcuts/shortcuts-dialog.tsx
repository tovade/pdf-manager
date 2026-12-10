import { Fragment, useMemo } from "react";

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { t } from "@/lib/i18n";

import { ShortcutKeys } from "./shortcut-keys";
import { shortcutGroups } from "./shortcuts";
import { useShortcutsDialog } from "./store";

/** Keyboard shortcut cheat sheet. Mounted once at the app root. */
export function ShortcutsDialog() {
  const open = useShortcutsDialog((s) => s.open);
  const setOpen = useShortcutsDialog((s) => s.setOpen);
  if (!open) return null;
  return <ShortcutsDialogContent onOpenChange={setOpen} />;
}

function ShortcutsDialogContent({ onOpenChange }: { onOpenChange: (open: boolean) => void }) {
  const groups = useMemo(() => shortcutGroups(), []);
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{t("shortcuts.title")}</DialogTitle>
          <DialogDescription>{t("shortcuts.description")}</DialogDescription>
        </DialogHeader>
        <div className="-mx-1 min-h-0 flex-1 columns-1 gap-8 overflow-y-auto px-1 md:columns-2">
          {groups.map((group) => (
            <section
              key={group.id}
              aria-labelledby={`shortcuts-${group.id}`}
              className="mb-6 break-inside-avoid"
            >
              <h3 id={`shortcuts-${group.id}`} className="mb-2 text-sm font-semibold">
                {group.title}
              </h3>
              <dl className="divide-y text-sm">
                {group.items.map((item) => (
                  <div key={item.label} className="flex items-center justify-between gap-4 py-1.5">
                    <dt className="min-w-0">{item.label}</dt>
                    <dd className="flex shrink-0 flex-wrap items-center justify-end gap-1 text-xs text-muted-foreground">
                      {item.combos.map((combo, i) => (
                        <Fragment key={i}>
                          {i > 0 && <span>{t("shortcuts.or")}</span>}
                          <ShortcutKeys combo={combo} />
                        </Fragment>
                      ))}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
