import { describe, expect, test } from "vitest";
import { MAX_SCALE, MIN_SCALE, zoomAt } from "./useWheelZoom";

const VIEW = { scale: 1, offset: { x: 100, y: 50 } };

describe("zoomAt", () => {
  test("scrolling up zooms in, down zooms out, about 10% a mouse notch", () => {
    expect(zoomAt(VIEW, -100, 0, 0).scale).toBeCloseTo(Math.exp(0.1));
    expect(zoomAt(VIEW, 100, 0, 0).scale).toBeCloseTo(Math.exp(-0.1));
  });

  test("the canvas point under the pointer stays under it", () => {
    const [px, py] = [640, 360];
    const before = { x: (px - VIEW.offset.x) / VIEW.scale, y: (py - VIEW.offset.y) / VIEW.scale };
    const next = zoomAt(VIEW, -100, px, py);
    expect((px - next.offset.x) / next.scale).toBeCloseTo(before.x);
    expect((py - next.offset.y) / next.scale).toBeCloseTo(before.y);
  });

  test("small pinch deltas zoom a little", () => {
    expect(zoomAt(VIEW, -2, 0, 0).scale).toBeCloseTo(Math.exp(0.02));
  });

  test("zoom stays within its limits", () => {
    expect(zoomAt({ ...VIEW, scale: MAX_SCALE }, -100, 0, 0).scale).toBe(MAX_SCALE);
    expect(zoomAt({ ...VIEW, scale: MIN_SCALE }, 100, 0, 0).scale).toBe(MIN_SCALE);
  });
});
