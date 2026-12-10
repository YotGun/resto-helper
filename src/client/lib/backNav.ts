import { useEffect, useRef } from "react";

interface BackEntry {
  id: number;
  onBack: () => void;
}

const MAX_TAB_HISTORY = 25;

let initialized = false;
let nextId = 1;
let pendingProgrammaticPops = 0;
let deferredPops = 0;
let flushScheduled = false;
let needsGuardReArm = false;

const layers: BackEntry[] = [];
const tabLayers: BackEntry[] = [];

function isGuardState(state: unknown): boolean {
  return Boolean(
    state && typeof state === "object" && (state as { __tansen?: string }).__tansen === "guard"
  );
}

function armGuard() {
  try {
    window.history.pushState({ __tansen: "guard" }, "");
    needsGuardReArm = false;
  } catch {
    // Ignore history API errors in restricted contexts
  }
}

function scheduleDeferredPops() {
  if (flushScheduled) return;
  flushScheduled = true;
  queueMicrotask(() => {
    flushScheduled = false;
    const count = deferredPops;
    deferredPops = 0;
    if (count <= 0) return;
    pendingProgrammaticPops += 1;
    try {
      window.history.go(-count);
    } catch {
      pendingProgrammaticPops = Math.max(0, pendingProgrammaticPops - 1);
    }
  });
}

function handlePopState(event: PopStateEvent) {
  if (pendingProgrammaticPops > 0) {
    pendingProgrammaticPops--;
    return;
  }

  // 1. Close top-most modal or sub-view first
  if (layers.length > 0) {
    const top = layers.pop()!;
    top.onBack();
    return;
  }

  // 2. Step back to previous tab
  if (tabLayers.length > 0) {
    const prevTab = tabLayers.pop()!;
    prevTab.onBack();
    return;
  }

  // 3. At the front-most root page: stay in app instead of closing
  if (!isGuardState(event.state)) {
    needsGuardReArm = true;
    armGuard();
  }
}

function handleUserGesture() {
  if (needsGuardReArm && layers.length === 0 && tabLayers.length === 0) {
    if (!isGuardState(window.history.state)) {
      armGuard();
    } else {
      needsGuardReArm = false;
    }
  }
}

/**
 * Initializes the root History API back-navigation guard once per page session.
 * Safe under React StrictMode double-invocation.
 */
export function initBackNav(): void {
  if (initialized || typeof window === "undefined") return;
  initialized = true;

  try {
    window.history.replaceState({ __tansen: "root" }, "");
    window.history.pushState({ __tansen: "guard" }, "");
  } catch {
    // Ignore
  }

  window.addEventListener("popstate", handlePopState);
  window.addEventListener("pointerdown", handleUserGesture, { passive: true });
}

/**
 * Records a tab switch so Android Back / iOS swipe returns to the previous tab.
 * Cleanly detaches any sub-views belonging to the outgoing tab without racing history.back().
 */
export function pushTabBack(onRestorePreviousTab: () => void): void {
  const id = nextId++;
  const detachedCount = layers.length;
  layers.length = 0; // Outgoing tab's sub-views are unmounting; don't pop history for them

  tabLayers.push({ id, onBack: onRestorePreviousTab });
  if (tabLayers.length > MAX_TAB_HISTORY) {
    tabLayers.shift();
  }

  try {
    if (deferredPops > 0) {
      deferredPops--;
      window.history.replaceState({ __tansen: "tab", id }, "");
    } else if (detachedCount > 0) {
      // Reuse the outgoing sub-view's history slot to avoid racing pushState with history.back()
      window.history.replaceState({ __tansen: "tab", id }, "");
    } else {
      window.history.pushState({ __tansen: "tab", id }, "");
    }
  } catch {
    // Ignore
  }
}

/** Clears tracked back layers (e.g. when locking the app) */
export function resetBackNav(): void {
  layers.length = 0;
  tabLayers.length = 0;
  deferredPops = 0;
}

/**
 * Registers an active modal or sub-view on the browser's back stack.
 * - Hardware Back / swipe closes it cleanly via `onBack`.
 * - Closing via UI (`active` -> false) pops its history entry cleanly without firing `onBack`.
 * - Same-tick close + open (e.g. closing New Count Day modal while opening the new day)
 *   coalesces into replaceState with zero race conditions.
 */
export function useBackLayer(active: boolean, onBack: () => void): void {
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;

  useEffect(() => {
    if (!active) return;

    const id = nextId++;
    layers.push({
      id,
      onBack: () => onBackRef.current(),
    });

    try {
      if (deferredPops > 0) {
        deferredPops--;
        window.history.replaceState({ __tansen: "layer", id }, "");
      } else {
        window.history.pushState({ __tansen: "layer", id }, "");
      }
    } catch {
      // Ignore
    }

    return () => {
      const idx = layers.findIndex((l) => l.id === id);
      if (idx !== -1) {
        layers.splice(idx, 1);
        deferredPops++;
        scheduleDeferredPops();
      }
    };
  }, [active]);
}
