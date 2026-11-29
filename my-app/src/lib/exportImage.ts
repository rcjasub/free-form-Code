import { toCanvas } from "html-to-image";

// The canvas as a picture (Export image in the side bar): what's drawn on it
// (blocks, shapes, drawings, arrows, images, run output) cropped to fit with
// a margin, without the editing aids around it (cursors, guides, the run
// button and language picker, selection handles). The picture is made from
// the page itself (html-to-image), so it looks exactly like the canvas.

export const EXPORT_PADDING = 24; // canvas px of margin around the content
// Browsers refuse canvases past about 16k px a side or 268M px in all; stay
// well under, so a huge canvas exports smaller instead of failing.
const MAX_SIDE = 16000;
const MAX_AREA = 100_000_000;

export type ExportOptions = {
  // only these blocks (by id); null for everything on the canvas
  only: ReadonlySet<string> | null;
  background: string | null; // a color, or null for see-through
  scale: number; // 1, 2 or 3
};

export type Box = { x: number; y: number; w: number; h: number };

// what's in a picture: a block, or run output when exporting everything
function isContent(el: Element, only: ReadonlySet<string> | null) {
  const id = el.getAttribute("data-node-id");
  if (id !== null) return only === null || only.has(id);
  return only === null && el.hasAttribute("data-output-id");
}

// Editing aids inside a block that aren't part of the drawing.
const CHROME = "[data-run], [data-language-picker], [data-fit], .node-handle";

// Whether html-to-image copies an element into the picture. Content and what
// it holds (minus its editing aids) go in; the layer's own wrappers go in only
// when they hold content; everything else in the layer (cursors, guides,
// snap ghosts, selection boxes) stays out.
export function keepInPicture(el: Element, root: Element, only: ReadonlySet<string> | null): boolean {
  if (el === root) return true;
  if (el.matches(CHROME)) return false;
  const owner = el.closest("[data-node-id], [data-output-id]");
  if (owner && owner !== el) return isContent(owner, only) && root.contains(owner);
  if (owner === el) return isContent(el, only);
  return [...el.querySelectorAll("[data-node-id], [data-output-id]")].some((c) => isContent(c, only));
}

// The content's box in canvas coordinates: every visible piece of it,
// including what spills out of a block's box (a tile's name under it, an
// arrow's head, a label).
export function contentBounds(layer: HTMLElement, scale: number, only: ReadonlySet<string> | null): Box | null {
  const origin = layer.getBoundingClientRect();
  let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
  for (const el of layer.querySelectorAll("[data-node-id], [data-output-id]")) {
    if (!isContent(el, only)) continue;
    for (const part of [el, ...el.querySelectorAll("*")]) {
      if (part.closest(CHROME)) continue;
      const rect = part.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) continue;
      l = Math.min(l, rect.left); t = Math.min(t, rect.top);
      r = Math.max(r, rect.right); b = Math.max(b, rect.bottom);
    }
  }
  if (l === Infinity) return null;
  return { x: (l - origin.left) / scale, y: (t - origin.top) / scale, w: (r - l) / scale, h: (b - t) / scale };
}

// The pixel ratio to draw at: the one asked for, unless the picture would be
// too big for the browser, then the largest that fits.
export function fitScale(w: number, h: number, scale: number) {
  return Math.min(scale, MAX_SIDE / w, MAX_SIDE / h, Math.sqrt(MAX_AREA / (w * h)));
}

// Draws the picture. `layer` is the canvas layer (the panned and zoomed div
// holding the blocks); `scale` is the current zoom, only to measure with.
export async function renderCanvasImage(
  layer: HTMLElement,
  zoom: number,
  opts: ExportOptions,
): Promise<HTMLCanvasElement | null> {
  const box = contentBounds(layer, zoom, opts.only);
  if (!box) return null;
  const width = Math.ceil(box.w + 2 * EXPORT_PADDING);
  const height = Math.ceil(box.h + 2 * EXPORT_PADDING);
  return toCanvas(layer, {
    width,
    height,
    pixelRatio: fitScale(width, height, opts.scale),
    backgroundColor: opts.background ?? undefined,
    // the copy is moved so the content sits in the picture at 100% zoom,
    // wherever the canvas is panned or zoomed to now
    style: {
      transform: `translate(${EXPORT_PADDING - box.x}px, ${EXPORT_PADDING - box.y}px)`,
      transformOrigin: "0 0",
      width: `${width}px`,
      height: `${height}px`,
    },
    filter: (node) => !(node instanceof Element) || keepInPicture(node, layer, opts.only),
  });
}

export function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Couldn't make the image"))), "image/png"),
  );
}

export function imageFileName(date = new Date()) {
  return `free-form-${date.toISOString().slice(0, 10)}.png`;
}
