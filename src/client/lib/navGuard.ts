/**
 * Lets a page with unsaved edits ask before the user switches tabs.
 * Only one guard is active at a time (the page currently on screen).
 */
type Guard = () => Promise<boolean>;

let guard: Guard | null = null;

export function setNavigationGuard(next: Guard | null): void {
  guard = next;
}

/** Resolves true when it's fine to leave the current page */
export async function canLeavePage(): Promise<boolean> {
  return guard ? guard() : true;
}
