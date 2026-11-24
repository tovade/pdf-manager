import type { AppError } from "@/bindings";

import { t } from "./i18n";

export { commands } from "@/bindings";
export type * from "@/bindings";

export function isAppError(value: unknown): value is AppError {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return typeof v.kind === "string" && typeof v.message === "string";
}

/** Human-readable message for anything a command (or JS) might throw. */
export function errorMessage(error: unknown): string {
  if (isAppError(error)) return error.message;
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  return t("common.somethingWentWrong");
}
