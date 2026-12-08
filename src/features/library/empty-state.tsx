import { FileUpIcon, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

/** An empty view: a bare shelf (or the given icon) with a title, a hint and one action. */
export function EmptyState({
  title,
  description,
  action,
  icon: Icon = FileUpIcon,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
  icon?: LucideIcon;
}) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 p-8 text-center">
      <div className="flex w-48 flex-col items-center" aria-hidden>
        <Icon className="mb-2 size-7 text-muted-foreground" strokeWidth={1.5} />
        <div className="shelf-ledge h-2 w-full" />
      </div>
      <div className="space-y-1.5">
        <h2 className="font-heading text-[22px] leading-tight font-semibold">{title}</h2>
        {description && <p className="max-w-sm text-sm text-muted-foreground">{description}</p>}
      </div>
      {action}
    </div>
  );
}
