import { useEffect, useRef, type Dispatch, type RefObject, type SetStateAction } from "react";

// Ctrl (or Cmd) + scroll zooms the canvas toward the pointer, the way
// whiteboard apps do. A trackpad pinch arrives as the same thing (a wheel
// event with ctrlKey set), so it zooms too.
//
// The listener is added by hand, not through React's onWheel: React's wheel
// listeners are passive, so they can't stop the browser zooming the whole
// page on Ctrl + scroll.

type Offset = { x: number; y: number };

export const MIN_SCALE = 0.2;
export const MAX_SCALE = 3;
// how much one wheel event can zoom: a mouse notch (deltaY 100) is capped
// here, so it's about 10% a notch; a pinch sends small deltas and zooms
// smoothly
const MAX_STEP = 10;
const LINE_PX = 33; // Firefox can report the wheel in lines, not pixels

// The view after zooming by one wheel event, keeping the canvas point under
// the pointer (px, py) where it is on screen.
export function zoomAt(
  view: { scale: number; offset: Offset },
  deltaY: number,
  px: number,
  py: number,
): { scale: number; offset: Offset } {
  const step = Math.max(-MAX_STEP, Math.min(MAX_STEP, deltaY));
  const scale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, view.scale * Math.exp(-step / 100)));
  const k = scale / view.scale;
  return {
    scale,
    offset: { x: px - (px - view.offset.x) * k, y: py - (py - view.offset.y) * k },
  };
}

export function useWheelZoom({
  rootRef,
  offsetRef,
  scaleRef,
  setOffset,
  setScale,
  endPan,
}: {
  rootRef: RefObject<HTMLElement | null>;
  offsetRef: RefObject<Offset>;
  scaleRef: RefObject<number>;
  setOffset: Dispatch<SetStateAction<Offset>>;
  setScale: Dispatch<SetStateAction<number>>;
  endPan: () => void;
}) {
  // the latest endPan without re-adding the listener each render
  const endPanRef = useRef(endPan);
  useEffect(() => {
    endPanRef.current = endPan;
  }, [endPan]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    function onWheel(e: WheelEvent) {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      endPanRef.current(); // a pan still settling: zoom from where it is now
      const deltaY = e.deltaMode === 1 ? e.deltaY * LINE_PX : e.deltaY;
      const next = zoomAt({ scale: scaleRef.current, offset: offsetRef.current }, deltaY, e.clientX, e.clientY);
      // the refs move now, so the next wheel event (often before React
      // renders) zooms from here
      scaleRef.current = next.scale;
      offsetRef.current = next.offset;
      setScale(next.scale);
      setOffset(next.offset);
    }
    root.addEventListener("wheel", onWheel, { passive: false });
    return () => root.removeEventListener("wheel", onWheel);
  }, [rootRef, offsetRef, scaleRef, setOffset, setScale]);
}
