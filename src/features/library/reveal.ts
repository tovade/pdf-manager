import { toast } from "sonner";

import { commands, errorMessage } from "@/lib/api";
import { t } from "@/lib/i18n";
import { isMac } from "@/stores/selection";

export const revealLabel = isMac
  ? t("library.menu.revealMac")
  : navigator.userAgent.includes("Windows")
    ? t("library.menu.revealWindows")
    : t("library.menu.revealOther");

export async function revealDocument(id: string): Promise<void> {
  try {
    await commands.revealDocument(id);
  } catch (error) {
    toast.error(t("library.revealFailed"), { description: errorMessage(error) });
  }
}
