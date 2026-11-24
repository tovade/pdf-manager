import type { KeyboardEvent } from "react";

const MOVE_KEYS = new Set(["ArrowLeft", "ArrowRight", "Home", "End"]);

/**
 * `onKeyDown` for a `role="toolbar"`: ←/→ move focus between its controls, Home/End jump to
 * the first/last (WAI-ARIA toolbar pattern). Tab still visits every control, text fields keep
 * their arrow keys, and nested groups that handle arrows themselves (toggle groups) win.
 */
export function toolbarKeyDown(e: KeyboardEvent<HTMLElement>): void {
  if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || !MOVE_KEYS.has(e.key)) return;
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
  const items = [
    ...e.currentTarget.querySelectorAll<HTMLElement>("button, input, select, [tabindex]"),
  ].filter((el) => el.tabIndex >= 0 && !el.matches(":disabled") && el.getClientRects().length > 0);
  if (!items.length) return;
  const current = items.findIndex((el) => el === e.target || el.contains(e.target as Node));
  let next: number;
  if (e.key === "Home") next = 0;
  else if (e.key === "End") next = items.length - 1;
  else if (current === -1) next = 0;
  else next = Math.max(0, Math.min(items.length - 1, current + (e.key === "ArrowRight" ? 1 : -1)));
  e.preventDefault();
  items[next]?.focus();
}
