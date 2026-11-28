// Clicking something small that sits inside something bigger picks the small
// thing, even when the bigger one is on top. Only where the bigger one is
// hit across its whole box: the inside of an unfilled shape, a text block's
// box, a selected drawing's box. Marked with data-box-hit. Its outline, a
// filled shape, or an empty spot inside it still pick the bigger one.

export const BOX_HIT = "data-box-hit";

const area = (el: Element) => {
  const r = el.getBoundingClientRect();
  return r.width * r.height;
};

// The element a press at (x, y) on `target` should go to instead, or null
// to leave it where it is. `under` is everything at the point, topmost
// first (document.elementsFromPoint).
export function innerTarget(target: Element, under: Element[]): Element | null {
  if (!target.closest(`[${BOX_HIT}]`)) return null;
  const self = target.closest("[data-node-id]");
  if (!self) return null;
  const selfArea = area(self);
  for (const el of under) {
    const node = el.closest("[data-node-id]");
    if (!node || node === self) continue;
    // the smallest wins: a bigger one underneath doesn't take it
    if (area(node) < selfArea) return el;
  }
  return null;
}
