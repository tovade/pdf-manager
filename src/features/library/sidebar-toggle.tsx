import { SidebarTrigger, useSidebar } from "@/components/ui/sidebar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ariaKeyshortcuts } from "@/features/shortcuts/keys";
import { LabelWithShortcut } from "@/features/shortcuts/shortcut-keys";
import { SHORTCUTS } from "@/features/shortcuts/shortcuts";
import { t } from "@/lib/i18n";
import { isMac } from "@/stores/selection";

/** Collapses the sidebar to icons or expands it again (Ctrl/⌘+B), with a tooltip. */
export function SidebarToggle({ className }: { className?: string }) {
  const { open, isMobile, openMobile } = useSidebar();
  const expanded = isMobile ? openMobile : open;
  const label = expanded ? t("sidebar.collapse") : t("sidebar.expand");
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <SidebarTrigger
          className={className}
          aria-label={label}
          aria-expanded={expanded}
          aria-keyshortcuts={ariaKeyshortcuts(SHORTCUTS.toggleSidebar, isMac)}
        />
      </TooltipTrigger>
      <TooltipContent side="right">
        <LabelWithShortcut label={label} combo={SHORTCUTS.toggleSidebar} />
      </TooltipContent>
    </Tooltip>
  );
}
