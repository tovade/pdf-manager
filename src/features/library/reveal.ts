import { toast } from "sonner";

import { commands, errorMessage } from "@/lib/api";
import { isMac } from "@/stores/selection";

export const revealLabel = isMac
  ? "Show in Finder"
  : navigator.userAgent.includes("Windows")
    ? "Show in File Explorer"
    : "Show in file manager";

export async function revealDocument(id: string): Promise<void> {
  try {
    await commands.revealDocument(id);
  } catch (error) {
    toast.error("Couldn't show the file", { description: errorMessage(error) });
  }
}
