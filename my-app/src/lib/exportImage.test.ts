import { describe, expect, test } from "vitest";
import { fitScale, imageFileName, keepInPicture } from "./exportImage";

// a canvas layer: a wrapper holding two blocks (one with a run button),
// run output, and a remote cursor and a guide that aren't content
function layer() {
  const root = document.createElement("div");
  root.innerHTML = `
    <div id="wrap">
      <div data-node-id="a"><span id="a-text">hi</span><button data-run>run</button></div>
      <div data-node-id="b"><span id="b-text">there</span></div>
    </div>
    <div data-output-id="o1"><span id="o-text">42</span></div>
    <div id="cursor"><svg></svg></div>
    <svg id="guides"><line /></svg>`;
  return root;
}
const $ = (root: Element, sel: string) => root.querySelector(sel)!;

describe("keepInPicture", () => {
  test("exporting everything: blocks, what's in them and run output go in; cursors and guides stay out", () => {
    const root = layer();
    const keep = (sel: string) => keepInPicture($(root, sel), root, null);
    expect(keep("#wrap")).toBe(true); // holds blocks
    expect(keep("[data-node-id=a]")).toBe(true);
    expect(keep("#a-text")).toBe(true);
    expect(keep("[data-output-id]")).toBe(true);
    expect(keep("#o-text")).toBe(true);
    expect(keep("#cursor")).toBe(false);
    expect(keep("#guides")).toBe(false);
  });

  test("a block's run button isn't part of the drawing", () => {
    const root = layer();
    expect(keepInPicture($(root, "[data-run]"), root, null)).toBe(false);
  });

  test("only selected: just those blocks, no other blocks and no run output", () => {
    const root = layer();
    const only = new Set(["b"]);
    const keep = (sel: string) => keepInPicture($(root, sel), root, only);
    expect(keep("[data-node-id=b]")).toBe(true);
    expect(keep("#b-text")).toBe(true);
    expect(keep("#wrap")).toBe(true); // still holds b
    expect(keep("[data-node-id=a]")).toBe(false);
    expect(keep("#a-text")).toBe(false);
    expect(keep("[data-output-id]")).toBe(false);
  });
});

describe("fitScale", () => {
  test("the size asked for, when the picture fits", () => {
    expect(fitScale(800, 600, 2)).toBe(2);
  });

  test("a picture too big for the browser is drawn smaller instead of failing", () => {
    expect(fitScale(20000, 100, 2)).toBeCloseTo(0.8); // 16000 px a side at most
    const s = fitScale(10000, 10000, 3);
    expect(10000 * s * 10000 * s).toBeLessThanOrEqual(100_000_000 + 1);
  });
});

test("the file is named for the app and the day", () => {
  expect(imageFileName(new Date("2026-11-29T12:00:00Z"))).toBe("free-form-2026-11-29.png");
});
