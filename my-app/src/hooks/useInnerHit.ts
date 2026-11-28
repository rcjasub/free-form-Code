import { useEffect } from "react";
import { innerTarget } from "../lib/innerHit";

// Hands a press on a bigger box to the smaller thing inside it (see
// lib/innerHit). It listens on the window in the capture phase, so call it
// before useCanvasHistory: that selects whatever a mousedown's target is,
// and this has to change the target first.

const EVENTS = ["pointerdown", "mousedown", "mouseup", "click", "dblclick", "contextmenu"] as const;

export function useInnerHit(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    const resent = new WeakSet<Event>();
    function retarget(e: Event) {
      if (resent.has(e) || !(e instanceof MouseEvent) || !(e.target instanceof Element)) return;
      const inner = innerTarget(e.target, document.elementsFromPoint(e.clientX, e.clientY));
      if (!inner) return;
      // stop this one, and send the same event to the smaller thing
      e.stopImmediatePropagation();
      if (e.type === "contextmenu") e.preventDefault(); // our menu, not the browser's
      const Ctor = e.constructor as typeof MouseEvent;
      const copy = new Ctor(e.type, e);
      resent.add(copy);
      inner.dispatchEvent(copy);
    }
    for (const t of EVENTS) window.addEventListener(t, retarget, true);
    return () => {
      for (const t of EVENTS) window.removeEventListener(t, retarget, true);
    };
  }, [enabled]);
}
