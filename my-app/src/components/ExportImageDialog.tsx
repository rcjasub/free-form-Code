import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Copy, Download, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { canvasToBlob, imageFileName, renderCanvasImage } from "../lib/exportImage";

// Export image: a preview of the canvas as a picture, a few choices (the
// background, its size, only what's selected) and two ways out: download a
// PNG or copy it to paste somewhere. Like the share panel, a small dialog.

const SCALES = [1, 2, 3] as const;

export default function ExportImageDialog({
  open,
  onClose,
  layer,
  zoom,
  selectedIds,
  background,
  isDark,
}: {
  open: boolean;
  onClose: () => void;
  layer: () => HTMLElement | null;
  zoom: number;
  // what was selected when the dialog opened (it clears the selection, so
  // no outlines or handles end up in the picture)
  selectedIds: readonly string[];
  background: string; // the canvas color
  isDark: boolean;
}) {
  const [withBackground, setWithBackground] = useState(true);
  const [scale, setScale] = useState<(typeof SCALES)[number]>(2);
  const [onlySelected, setOnlySelected] = useState(true);
  const [preview, setPreview] = useState<string | null>(null);
  const [empty, setEmpty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  const copiedTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const hasSelection = selectedIds.length > 0;
  // the choices as plain values, so the preview redraws only when one changes
  const onlyKey = hasSelection && onlySelected ? selectedIds.join(" ") : null;
  const fill = withBackground ? background : null;
  const onlySet = (key: string | null) => (key === null ? null : new Set(key.split(" ")));
  const options = () => ({ only: onlySet(onlyKey), background: fill });
  // the latest layer getter, without redrawing whenever the page re-renders
  const layerRef = useRef(layer);
  useEffect(() => {
    layerRef.current = layer;
  });

  // the preview, redrawn when a choice changes (at 1x: it's shown small)
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const el = layerRef.current();
    if (!el) return;
    const only = onlyKey === null ? null : new Set(onlyKey.split(" "));
    // after the dialog opens and the selection's outlines are gone
    const t = setTimeout(async () => {
      try {
        const canvas = await renderCanvasImage(el, zoom, { only, background: fill, scale: 1 });
        if (cancelled) return;
        setEmpty(!canvas);
        setPreview(canvas ? canvas.toDataURL("image/png") : null);
        setError("");
      } catch {
        if (!cancelled) setError("Couldn't draw the preview.");
      }
    }, 120);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [open, onlyKey, fill, zoom]);

  useEffect(() => () => clearTimeout(copiedTimer.current), []);

  async function render() {
    const el = layerRef.current();
    if (!el) return null;
    return renderCanvasImage(el, zoom, { ...options(), scale });
  }

  async function download() {
    setBusy(true);
    setError("");
    try {
      const canvas = await render();
      if (!canvas) return;
      const url = URL.createObjectURL(await canvasToBlob(canvas));
      const a = document.createElement("a");
      a.href = url;
      a.download = imageFileName();
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      setError("Couldn't make the image. Try a smaller size.");
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    setBusy(true);
    setError("");
    try {
      // the promise goes straight into the ClipboardItem: Safari only allows
      // the write while the click is still being handled
      const blob = render().then((c) => {
        if (!c) throw new Error("empty");
        return canvasToBlob(c);
      });
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      setCopied(true);
      clearTimeout(copiedTimer.current);
      copiedTimer.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Couldn't copy the image. Download it instead.");
    } finally {
      setBusy(false);
    }
  }

  const muted = isDark ? "text-[#9b9ba8]" : "text-gray-500";
  const strong = isDark ? "text-white" : "text-gray-900";
  const row = "flex items-center justify-between gap-4 py-1.5";

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            className="fixed inset-0 z-40 bg-black/30 backdrop-blur-sm"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
          />
          <motion.div
            role="dialog"
            aria-label="Export image"
            className={cn(
              "fixed z-50 left-1/2 top-1/2 w-[calc(100%-32px)] max-w-md rounded-2xl shadow-xl p-6",
              isDark ? "bg-[#232329]" : "bg-white",
            )}
            initial={{ opacity: 0, scale: 0.95, x: "-50%", y: "-50%" }}
            animate={{ opacity: 1, scale: 1, x: "-50%", y: "-50%" }}
            exit={{ opacity: 0, scale: 0.95, x: "-50%", y: "-50%" }}
            transition={{ type: "spring", stiffness: 300, damping: 25 }}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <h2 className={cn("text-sm font-semibold", strong)}>Export image</h2>
              <button
                onClick={onClose}
                aria-label="Close"
                className={cn("p-1 rounded-lg transition-colors", isDark ? "text-[#9b9ba8] hover:text-white" : "text-gray-400 hover:text-gray-700")}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* the preview, on a checkerboard so a see-through picture reads as one */}
            <div
              data-export-preview
              className={cn(
                "flex h-52 items-center justify-center overflow-hidden rounded-xl p-3",
                isDark ? "bg-[#1a1a22]" : "bg-gray-50",
              )}
              style={{
                backgroundImage: `repeating-conic-gradient(${isDark ? "#2a2a33" : "#e5e7eb"} 0% 25%, transparent 0% 50%)`,
                backgroundSize: "16px 16px",
              }}
            >
              {empty ? (
                <p className={cn("text-xs", muted)}>Nothing on the canvas to export yet.</p>
              ) : preview ? (
                <img src={preview} alt="Preview of the exported image" className="max-h-full max-w-full object-contain shadow-sm" />
              ) : (
                <p className={cn("text-xs", muted)}>Drawing the preview…</p>
              )}
            </div>

            <div className="mt-4">
              <label className={row}>
                <span className={cn("text-sm", strong)}>Background</span>
                <input
                  type="checkbox"
                  checked={withBackground}
                  onChange={(e) => setWithBackground(e.target.checked)}
                  className="size-4 accent-[#4fb4f2]"
                />
              </label>
              {hasSelection && (
                <label className={row}>
                  <span className={cn("text-sm", strong)}>Only selected</span>
                  <input
                    type="checkbox"
                    checked={onlySelected}
                    onChange={(e) => setOnlySelected(e.target.checked)}
                    className="size-4 accent-[#4fb4f2]"
                  />
                </label>
              )}
              <div className={row}>
                <span className={cn("text-sm", strong)}>Size</span>
                <div role="radiogroup" aria-label="Image size" className={cn("flex gap-0.5 rounded-md p-0.5", isDark ? "bg-[#2c2c36]" : "bg-gray-100")}>
                  {SCALES.map((s) => (
                    <button
                      key={s}
                      type="button"
                      role="radio"
                      aria-checked={scale === s}
                      onClick={() => setScale(s)}
                      className={cn(
                        "rounded px-2.5 py-0.5 text-xs transition-colors",
                        scale === s
                          ? isDark ? "bg-[#4a4a58] text-white" : "bg-white text-gray-900 shadow-sm"
                          : muted,
                      )}
                    >
                      {s}×
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {error && <p className="mt-2 text-xs text-[#FF3B6B]">{error}</p>}

            <div className="mt-5 flex gap-2">
              <button
                onClick={download}
                disabled={busy || empty}
                className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-[#4fb4f2] py-2 text-sm font-medium text-[#0b1a24] transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                <Download className="size-4" /> PNG
              </button>
              <button
                onClick={copy}
                disabled={busy || empty}
                className={cn(
                  "flex flex-1 items-center justify-center gap-2 rounded-lg py-2 text-sm font-medium transition-colors disabled:opacity-50",
                  isDark ? "bg-[#2c2c36] text-white hover:bg-[#363642]" : "bg-gray-100 text-gray-900 hover:bg-gray-200",
                )}
              >
                <Copy className="size-4" /> {copied ? "Copied" : "Copy to clipboard"}
              </button>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
