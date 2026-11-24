import { Kbd, KbdGroup } from "@/components/ui/kbd";
import { isMac } from "@/stores/selection";

import { comboKeys, formatCombo, type Combo } from "./keys";

/** A key combination as `<kbd>` keys. Screen readers get it as one phrase ("Ctrl+Z"). */
export function ShortcutKeys({ combo, className }: { combo: Combo; className?: string }) {
  return (
    <KbdGroup className={className}>
      <span className="sr-only">{formatCombo(combo, isMac)}</span>
      {comboKeys(combo, isMac).map((key, i) => (
        <Kbd key={i} aria-hidden>
          {key}
        </Kbd>
      ))}
    </KbdGroup>
  );
}

/** Tooltip body: a label followed by its shortcut. */
export function LabelWithShortcut({ label, combo }: { label: string; combo?: Combo }) {
  return (
    <>
      {label}
      {combo && <ShortcutKeys combo={combo} className="ml-1" />}
    </>
  );
}
