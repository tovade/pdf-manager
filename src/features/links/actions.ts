import { toast } from "sonner";

import { commands, errorMessage } from "@/lib/api";
import { t } from "@/lib/i18n";

import { linkLabel } from "./links";

/** Opens a web/mail link in the system's default app (the backend checks the scheme). */
export async function openLink(url: string) {
  try {
    await commands.openUrl(url);
  } catch (error) {
    toast.error(t("links.openFailed"), { description: errorMessage(error) });
  }
}

/** Copies a link's address (mail links without `mailto:`). */
export async function copyLink(url: string) {
  try {
    await navigator.clipboard.writeText(linkLabel(url));
    toast.success(t("links.copied"));
  } catch {
    toast.error(t("links.copyFailed"));
  }
}
