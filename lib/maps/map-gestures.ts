/**
 * Tells a map move the visitor made apart from one the code made — client
 * notes 2026-10-25 ("search this area"). Both map libraries report every
 * viewport change the same way (Google's `idle`, Leaflet's `moveend`), whether
 * it came from a drag or from the map framing new results, and only the first
 * kind should offer to search the area.
 *
 * So the map's own element is watched, in the capture phase (Leaflet's
 * controls stop propagation, Google's swallow events): a drag, a wheel or a
 * map key counts as a move; a press that only changes the zoom (the +/−
 * buttons, a double tap) counts when the zoom actually changed. A plain tap —
 * opening a pin, whose popup may pan the map to fit — does not.
 */

const MAP_KEYS = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "+", "-", "=", "_"]);
/** px of pointer travel before a press counts as a drag rather than a tap. */
const DRAG_THRESHOLD = 6;

export interface MapGestureTracker {
  /**
   * Called on each settled move with the zoom it settled at: true when the
   * visitor caused it. Clears what it saw either way.
   */
  consume(zoom: number | undefined): boolean;
  /** Before the code moves the map itself, so a stale tap isn't credited to it. */
  reset(zoom?: number): void;
  dispose(): void;
}

export function trackMapGestures(element: HTMLElement): MapGestureTracker {
  let moved = false;
  let pressed = false;
  let start: { x: number; y: number } | null = null;
  let lastZoom: number | undefined;

  const onPointerDown = (event: PointerEvent) => {
    // Each gesture starts clean, so a pinch that scrolled the page in Google's
    // "cooperative" mode isn't credited to a later tap's popup pan.
    moved = false;
    pressed = true;
    start = { x: event.clientX, y: event.clientY };
  };
  const onPointerMove = (event: PointerEvent) => {
    if (!start || moved) return;
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > DRAG_THRESHOLD) moved = true;
  };
  const onPointerUp = () => {
    start = null;
  };
  const onWheel = () => {
    moved = true;
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (MAP_KEYS.has(event.key)) moved = true;
  };

  const options = { capture: true, passive: true } as const;
  element.addEventListener("pointerdown", onPointerDown, options);
  element.addEventListener("pointermove", onPointerMove, options);
  element.addEventListener("pointerup", onPointerUp, options);
  element.addEventListener("pointercancel", onPointerUp, options);
  element.addEventListener("wheel", onWheel, options);
  element.addEventListener("keydown", onKeyDown, options);

  return {
    consume(zoom) {
      const zoomChanged = zoom !== undefined && lastZoom !== undefined && zoom !== lastZoom;
      const byVisitor = moved || (pressed && zoomChanged);
      moved = false;
      pressed = false;
      lastZoom = zoom;
      return byVisitor;
    },
    reset(zoom) {
      moved = false;
      pressed = false;
      start = null;
      if (zoom !== undefined) lastZoom = zoom;
    },
    dispose() {
      element.removeEventListener("pointerdown", onPointerDown, options);
      element.removeEventListener("pointermove", onPointerMove, options);
      element.removeEventListener("pointerup", onPointerUp, options);
      element.removeEventListener("pointercancel", onPointerUp, options);
      element.removeEventListener("wheel", onWheel, options);
      element.removeEventListener("keydown", onKeyDown, options);
    },
  };
}
