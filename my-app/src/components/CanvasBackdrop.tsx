import { patternStyle, type CanvasBackground } from "../lib/canvasBackground";

// The canvas's dots or grid, each on its own layer so switching between them
// (or to blank) fades instead of snapping: a background image can't fade into
// another, but a layer's opacity can. The canvas root sets the color and the
// pan's background-position; the layers inherit that position, so they
// scroll with the canvas, live pan included (useLivePan moves the root's).
// The root needs `isolate`, so these sit behind its content but above its
// color.

const PATTERNS = ["dots", "grid"] as const;

export default function CanvasBackdrop({
  background,
  isDark,
  scale,
}: {
  background: CanvasBackground;
  isDark: boolean;
  scale: number;
}) {
  return (
    <>
      {PATTERNS.map((p) => (
        <div
          key={p}
          aria-hidden
          data-backdrop={p}
          className="pointer-events-none absolute inset-0 -z-10 transition-opacity duration-300 ease-out motion-reduce:transition-none"
          style={{ ...patternStyle(p, isDark, scale), backgroundPosition: "inherit", opacity: background === p ? 1 : 0 }}
        />
      ))}
    </>
  );
}
