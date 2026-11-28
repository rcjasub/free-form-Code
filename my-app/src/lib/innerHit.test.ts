import { describe, expect, test } from "vitest";
import { BOX_HIT, innerTarget } from "./innerHit";

// a node of a given size (jsdom has no layout, so the size is set by hand)
function node(id: string, w: number, h: number, boxHit = false) {
  const el = document.createElement("div");
  el.dataset.nodeId = id;
  if (boxHit) el.setAttribute(BOX_HIT, "");
  el.getBoundingClientRect = () => ({ width: w, height: h }) as DOMRect;
  const inner = document.createElement("span");
  el.append(inner);
  return { el, inner };
}

describe("innerTarget", () => {
  test("a press inside a big unfilled box goes to the smaller thing under it", () => {
    const big = node("big", 400, 300, true);
    const small = node("small", 40, 30);
    expect(innerTarget(big.el, [big.el, small.inner])).toBe(small.inner);
  });

  test("nothing smaller there: the press stays on the big box", () => {
    const big = node("big", 400, 300, true);
    const bigger = node("bigger", 800, 600);
    expect(innerTarget(big.el, [big.el, bigger.el])).toBeNull();
    expect(innerTarget(big.el, [big.el])).toBeNull();
  });

  test("a solid hit (a filled shape, an outline) is never handed on", () => {
    const filled = node("filled", 400, 300);
    const small = node("small", 40, 30);
    expect(innerTarget(filled.el, [filled.el, small.el])).toBeNull();
  });

  test("parts of the same node don't count", () => {
    const big = node("big", 400, 300, true);
    expect(innerTarget(big.el, [big.el, big.inner])).toBeNull();
  });
});
