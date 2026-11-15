import { CheckIcon } from "lucide-react";
import { useId, useState, type SyntheticEvent } from "react";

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
import { errorMessage, type Category } from "@/lib/api";
import { useCreateCategory, useUpdateCategory } from "@/lib/queries";
import { cn } from "@/lib/utils";
import { useUi } from "@/stores/ui";

import { CATEGORY_COLORS, CATEGORY_ICONS } from "./category-style";

interface CategoryDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Edit this category; omit to create a new one. */
  category?: Category;
}

function CategoryForm({ category, onDone }: { category?: Category; onDone: () => void }) {
  const [name, setName] = useState(category?.name ?? "");
  const [color, setColor] = useState<string | null>(category?.color ?? CATEGORY_COLORS[0]);
  const [icon, setIcon] = useState<string>(category?.icon ?? "folder");
  const [error, setError] = useState<string | null>(null);
  const create = useCreateCategory();
  const update = useUpdateCategory();
  const setView = useUi((s) => s.setView);
  const nameId = useId();
  const errorId = useId();
  const pending = create.isPending || update.isPending;

  const submit = async (e: SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    const input = { name, color, icon };
    try {
      if (category) {
        await update.mutateAsync({ id: category.id, input });
      } else {
        const created = await create.mutateAsync(input);
        setView({ kind: "category", id: created.id });
      }
      onDone();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="grid gap-5">
      <div className="grid gap-2">
        <Label htmlFor={nameId}>Name</Label>
        <Input
          id={nameId}
          value={name}
          autoFocus
          maxLength={60}
          placeholder="e.g. Taxes"
          aria-invalid={error !== null}
          aria-describedby={error ? errorId : undefined}
          onChange={(e) => {
            setName(e.target.value);
            setError(null);
          }}
        />
        {error && (
          <p id={errorId} className="text-sm text-destructive" role="alert">
            {error}
          </p>
        )}
      </div>

      <fieldset className="grid gap-2">
        <legend className="mb-2 text-sm font-medium">Color</legend>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Color">
          {CATEGORY_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={color === c}
              aria-label={c}
              onClick={() => setColor(c)}
              className="flex size-7 items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
              style={{ backgroundColor: c }}
            >
              {color === c && <CheckIcon className="size-4 text-white" />}
            </button>
          ))}
          <button
            type="button"
            role="radio"
            aria-checked={color === null}
            onClick={() => setColor(null)}
            className={cn(
              "h-7 rounded-full border px-2.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring",
              color === null && "border-primary bg-selection",
            )}
          >
            None
          </button>
        </div>
      </fieldset>

      <fieldset className="grid gap-2">
        <legend className="mb-2 text-sm font-medium">Icon</legend>
        <div className="grid grid-cols-7 gap-1.5" role="radiogroup" aria-label="Icon">
          {Object.entries(CATEGORY_ICONS).map(([key, Icon]) => (
            <button
              key={key}
              type="button"
              role="radio"
              aria-checked={icon === key}
              aria-label={key.replace("-", " ")}
              onClick={() => setIcon(key)}
              className={cn(
                "flex aspect-square items-center justify-center rounded-md border outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring",
                icon === key && "border-primary bg-selection",
              )}
            >
              <Icon className="size-4" style={color && icon === key ? { color } : undefined} />
            </button>
          ))}
        </div>
      </fieldset>

      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending || !name.trim()}>
          {category ? "Save" : "Create"}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function CategoryDialog({ open, onOpenChange, category }: CategoryDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{category ? "Edit category" : "New category"}</DialogTitle>
          <DialogDescription>
            {category ? "Change the name, color or icon." : "Group related PDFs together."}
          </DialogDescription>
        </DialogHeader>
        {/* Remount per open so the form starts fresh. */}
        {open && <CategoryForm category={category} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}
