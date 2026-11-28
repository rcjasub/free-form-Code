import { useRef, useEffect, useMemo, useState, useLayoutEffect } from "react";
import { SELECTION_OUTLINE } from "../lib/boxHandles";
import { dragFrom, trackDrag, zoomOf } from "../lib/dragMath";
import React from "react";
import CodeMirror, { type ReactCodeMirrorRef } from "@uiw/react-codemirror";
import { EditorView } from "@codemirror/view";
import type { Mode } from "../App";
import { LANGUAGE_OPTIONS, isRunnable, languageOption, type Language } from "../lib/languages";
import AnimatedDropdown from "./ui/animated-dropdown";
import { draculaDark, draculaLight } from "../lib/codeTheme";
import LinkBadge from "./LinkBadge";
import { GLIDE_TRANSITION, pauseGlide, resumeGlide } from "../lib/glide";
import { BOX_PAD, startResizeDrag, type ResizeHandle, type ResizeLimits } from "../lib/resize";
import { themeColor } from "../lib/colors";
import ResizeHandles from "./ResizeHandles";

const LANGUAGE_DROPDOWN_OPTIONS = LANGUAGE_OPTIONS.map((l) => ({ value: l.id, label: l.label }));

// While dragging, the pointer's visual position is applied straight to the
// DOM every frame (cheap, no re-render), while onMove — which updates React
// state, emits over the socket, and (debounced) persists to the DB — only
// fires at this rate. Without it, a busy canvas with many blocks and
// several connected viewers turns one drag into a flood of state updates
// and socket traffic on every client, which is what actually causes the lag.
const DRAG_SYNC_INTERVAL_MS = 40;

// Text size bounds for the resize handles; they match the backend's checks.
const DEFAULT_FONT_SIZE = 14;

// How much bigger than the default font a block's text is (--block-scale),
// and the gentler scale its run button and language picker take from it
// (--controls-scale): the text's scale to the power CONTROLS_GROWTH, so at
// twice the text they're about 1.75x, at four times about 3x, at half
// about 0.57x. They stay in proportion to the block without getting huge
// on a big one or unreadable on a small one.
const CONTROLS_GROWTH = 0.8;
const fontScale = (font: number | null | undefined) => (font ?? DEFAULT_FONT_SIZE) / DEFAULT_FONT_SIZE;
const controlsScale = (scale: number) => scale ** CONTROLS_GROWTH;
const TEXT_LIMITS: ResizeLimits = { minWidth: 40, maxWidth: 4000, minFont: 6, maxFont: 200 };

interface Props {
  id: string;
  x: number;
  y: number;
  content: string;
  language: Language;
  onChange: (id: string, content: string) => void;
  // Omitted for viewers who can't edit — the language then shows as a plain label.
  onLanguageChange?: (id: string, language: Language) => void;
  onMove: (id: string, x: number, y: number) => void;
  // every frame of a drag of this block, and once more (done) when it's let
  // go: lets the rest of a multi-selection move in step with it
  onDragFrame?: (id: string, x: number, y: number, done?: boolean) => void;
  onSaveSelection?: (content: string, el: HTMLElement) => void;
  onMarkErase: (id: string) => void;
  pendingErase: boolean;
  onRun: (id: string) => void;
  link?: string | null;
  // Put the cursor in the editor when it first appears (a just-made block).
  autoFocus?: boolean;
  // Wrap lines at this width (pasted text, or set with the side handle).
  // Without it the block grows to its longest line, so typing keeps going right.
  wrapWidth?: number;
  // px; the corner handle scales it. Defaults to 14.
  fontSize?: number;
  // Called while a resize handle is dragged (done on release), with the
  // block's position, which moves when resizing from the left or top.
  // Omitted for viewers, who get no handles.
  onResize?: (id: string, wrapWidth: number | null, fontSize: number | null, x: number, y: number, done: boolean) => void;
  // Selected (clicked, or Select all): a thin box and the resize handles.
  selected?: boolean;
  // Told when the cursor goes in/out of this block, so the toolbar can show T.
  onEditingChange?: (editing: boolean) => void;
  mode: Mode;
  isMouseDown: React.RefObject<boolean>;
  isDark: boolean;
  // stacking depth among blocks, from useStackOrder
  zIndex: number;
  // a plain text block's color (null/undefined: the theme's)
  color?: string | null;
}

function makeTheme(isDark: boolean) {
  return EditorView.theme({
    "&": {
      background: "transparent !important",
      // set per block (see the container's style), so a resize doesn't have
      // to rebuild the editor's theme on every frame
      fontSize: `var(--block-font-size, ${DEFAULT_FONT_SIZE}px)`,
      // just room for the cursor: the selection box hugs the text, and an
      // empty block still has its placeholder's width
      minWidth: "2ch",
      outline: "none !important",
    },
    ".cm-content": {
      background: "transparent",
      // --block-color is set per text block (see the container's style)
      color: `var(--block-color, ${isDark ? "#f5f5f5" : "#1f2937"})`,
      caretColor: `var(--block-color, ${isDark ? "#f5f5f5" : "#1f2937"})`,
      // Room on the right for the 2px cursor. Without it the cursor at the
      // end of a line sticks out, CodeMirror scrolls the line 2px to show
      // it, and typing to the right makes the text wobble back and forth.
      padding: "0 4px 0 0",
    },
    ".cm-editor": { background: "transparent" },
    ".cm-focused": { outline: "none !important" },
    ".cm-editor.cm-focused": { outline: "none !important" },
    ".cm-line": { padding: "0", lineHeight: "1.625" },
    ".cm-gutters": { display: "none" },
    // The font goes here, not on "&": CodeMirror's base theme sets
    // fontFamily: monospace on .cm-scroller, which would override it.
    ".cm-scroller": {
      overflow: "hidden !important",
      fontFamily: "var(--font-canvas)", // Excalifont — see index.css
    },
    ".cm-cursor": {
      borderLeftColor: isDark ? "#f5f5f5" : "#1f2937",
      borderLeftWidth: "2px",
    },
    ".cm-selectionBackground, ::selection": {
      background: isDark ? "#264f78 !important" : "#bfdbfe !important",
    },
  });
}

// React memo: is a wrapper that tells React "only re-render this component if its props actually changed"
export default React.memo(function FloatingNode({
  id,
  x,
  y,
  content,
  language,
  onChange,
  onLanguageChange,
  onMove,
  onDragFrame,
  onSaveSelection,
  onMarkErase,
  pendingErase,
  onRun,
  link,
  autoFocus,
  wrapWidth,
  fontSize,
  onResize,
  selected,
  onEditingChange,
  mode,
  isMouseDown,
  isDark,
  zIndex,
  color,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<ReactCodeMirrorRef>(null);
  const xRef = useRef(x);
  const yRef = useRef(y);
  const onMoveRef = useRef(onMove);
  const onDragFrameRef = useRef(onDragFrame);
  const isFocused = useRef(false);
  // Whether the cursor is in the editor. When it isn't, a cover over the
  // block takes the mouse: drag to move, double-click (or a click in text
  // mode) to start typing, like Excalidraw.
  const [editing, setEditing] = useState(false);
  xRef.current = x;
  yRef.current = y;
  onMoveRef.current = onMove;
  useLayoutEffect(() => {
    onDragFrameRef.current = onDragFrame;
  });

  // Use initial content only — let CodeMirror own its state so the cursor
  // doesn't reset on every keystroke via the controlled-value feedback loop.
  const [initialContent] = useState(content);

  // Sync content from socket updates without disrupting local typing
  useEffect(() => {
    if (isFocused.current) return; // don't overwrite while user is typing
    const view = editorRef.current?.view;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current === content) return;
    view.dispatch({
      changes: { from: 0, to: current.length, insert: content },
    });
  }, [content]);

  // A block removed while being typed in never gets a blur — clear it here.
  const onEditingChangeRef = useRef(onEditingChange);
  useEffect(() => {
    onEditingChangeRef.current = onEditingChange;
  }, [onEditingChange]);
  useEffect(() => {
    const focused = isFocused;
    return () => {
      if (focused.current) onEditingChangeRef.current?.(false);
    };
  }, []);

  const theme = useMemo(() => makeTheme(isDark), [isDark]);
  const highlight = useMemo(() => languageOption(language).highlight(), [language]);
  // Memoized: react-codemirror reconfigures the whole editor whenever these
  // props are new objects, which an inline array/object is on every render.
  // No lineWrapping unless the block has a wrap width: a line keeps going
  // right for as long as you type; Enter is the only thing that starts a new one.
  const wraps = wrapWidth !== undefined;
  const extensions = useMemo(
    () => [highlight, isDark ? draculaDark : draculaLight, theme, ...(wraps ? [EditorView.lineWrapping] : [])],
    [highlight, isDark, theme, wraps],
  );
  const runnable = isRunnable(language);
  const basicSetup = useMemo(
    () => ({
      lineNumbers: false,
      foldGutter: false,
      dropCursor: false,
      allowMultipleSelections: false,
      // code conveniences that just get in the way of prose
      indentOnInput: runnable,
      bracketMatching: runnable,
      closeBrackets: runnable,
      autocompletion: false,
      highlightActiveLine: false,
      highlightSelectionMatches: false,
      searchKeymap: false,
    }),
    [runnable],
  );

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    // Right-click drag → move node (universal fallback)
    function onMouseDown(e: MouseEvent) {
      if (e.button !== 2) return;
      e.preventDefault();

      const startX = e.clientX;
      const startY = e.clientY;
      const drag = dragFrom({ x: xRef.current, y: yRef.current }, { x: startX, y: startY }, zoomOf(el));
      let isDragging = false;
      let lastSync = 0;
      let latest = { x: xRef.current, y: yRef.current };

      function onMouseMove(mv: MouseEvent) {
        if (!isDragging) {
          const dx = mv.clientX - startX;
          const dy = mv.clientY - startY;
          if (Math.sqrt(dx * dx + dy * dy) > 5) {
            isDragging = true;
            pauseGlide(el);
          }
        }
        if (!isDragging) return;

        latest = drag(mv);
        onDragFrameRef.current?.(id, latest.x, latest.y);
        if (el) {
          el.style.left = `${latest.x}px`;
          el.style.top = `${latest.y}px`;
        }

        const now = performance.now();
        if (now - lastSync >= DRAG_SYNC_INTERVAL_MS) {
          lastSync = now;
          onMoveRef.current(id, latest.x, latest.y);
        }
      }

      function onMouseUp() {
        stopDrag();
        window.removeEventListener("mouseup", onMouseUp);
        if (isDragging) {
          onMoveRef.current(id, latest.x, latest.y);
          onDragFrameRef.current?.(id, latest.x, latest.y, true);
          resumeGlide(el);
        }
      }

      const stopDrag = trackDrag(e, onMouseMove);
      window.addEventListener("mouseup", onMouseUp);
    }

    function onContextMenu(e: MouseEvent) {
      e.preventDefault();
    }

    el.addEventListener("mousedown", onMouseDown, true);
    el.addEventListener("contextmenu", onContextMenu, true);
    return () => {
      el.removeEventListener("mousedown", onMouseDown, true);
      el.removeEventListener("contextmenu", onContextMenu, true);
    };
  }, [id]);

  // Left-click drag on the block's cover (select and text mode). A press that
  // never moves far enough to be a drag counts as a click: `onClick` runs.
  function handleDragMouseDown(e: React.MouseEvent, onClick?: (e: MouseEvent) => void) {
    if (e.button !== 0) return; // right-click drag has its own listener
    e.stopPropagation();
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const drag = dragFrom({ x: xRef.current, y: yRef.current }, { x: startX, y: startY }, zoomOf(containerRef.current));
    let isDragging = false;
    let lastSync = 0;
    let latest = { x: xRef.current, y: yRef.current };

    function onMouseMove(mv: MouseEvent) {
      if (!isDragging) {
        const dx = mv.clientX - startX;
        const dy = mv.clientY - startY;
        if (Math.sqrt(dx * dx + dy * dy) > 3) {
          isDragging = true;
          pauseGlide(containerRef.current);
        }
      }
      if (!isDragging) return;

      latest = drag(mv);
        onDragFrameRef.current?.(id, latest.x, latest.y);
      if (containerRef.current) {
        containerRef.current.style.left = `${latest.x}px`;
        containerRef.current.style.top = `${latest.y}px`;
      }

      const now = performance.now();
      if (now - lastSync >= DRAG_SYNC_INTERVAL_MS) {
        lastSync = now;
        onMoveRef.current(id, latest.x, latest.y);
      }
    }

    function onMouseUp(up: MouseEvent) {
      stopDrag();
      window.removeEventListener("mouseup", onMouseUp);
      if (isDragging) {
        onMoveRef.current(id, latest.x, latest.y);
        onDragFrameRef.current?.(id, latest.x, latest.y, true);
        resumeGlide(containerRef.current);
      } else {
        onClick?.(up);
      }
    }

    const stopDrag = trackDrag(e.nativeEvent, onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
  }

  // Puts the cursor in the editor where the pointer is.
  function startEditing(clientX: number, clientY: number) {
    const view = editorRef.current?.view;
    if (!view) return;
    const pos = view.posAtCoords({ x: clientX, y: clientY }) ?? view.state.doc.length;
    view.dispatch({ selection: { anchor: pos } });
    view.focus();
  }

  // How wide the block is with its text on one line: wrapping turned off for
  // a moment and the width read, all before the browser paints, so nothing
  // shows. (A side handle dragged out to it ends the wrap; lib/resize.)
  function naturalWidth(el: HTMLElement): number {
    const content = el.querySelector(".cm-content");
    const wrapped = content?.classList.contains("cm-lineWrapping") ?? false;
    const width = el.style.width;
    if (wrapped) content!.classList.remove("cm-lineWrapping");
    el.style.width = "max-content";
    const natural = el.offsetWidth;
    el.style.width = width;
    if (wrapped) content!.classList.add("cm-lineWrapping");
    return natural;
  }

  // Dragging a resize handle (see lib/resize).
  function handleResizePointerDown(e: React.PointerEvent, handle: ResizeHandle) {
    const el = containerRef.current;
    if (!el || !onResize || e.button !== 0) return;
    const side = handle === "left" || handle === "right";
    startResizeDrag(
      e,
      el,
      handle,
      {
        x: xRef.current,
        y: yRef.current,
        font: fontSize ?? null,
        defaultFont: DEFAULT_FONT_SIZE,
        wrap: wrapWidth ?? null,
        ...(side && { natural: naturalWidth(el) }),
      },
      TEXT_LIMITS,
      (r, done) => onResize?.(id, r.wrap, r.font, r.x, r.y, done),
      {
        preview: (r) => {
          el.style.left = `${r.x}px`;
          el.style.top = `${r.y}px`;
          // no wrap (dragged out past the text): the box fits the text
          el.style.width = r.wrap !== null ? `${r.wrap}px` : "max-content";
          el.style.setProperty("--block-font-size", `${r.font ?? DEFAULT_FONT_SIZE}px`);
          el.style.setProperty("--block-scale", String(fontScale(r.font)));
          el.style.setProperty("--controls-scale", String(controlsScale(fontScale(r.font))));
        },
      },
    );
  }

  return (
    <div
      ref={containerRef}
      data-node-id={id}
      data-language={language}
      // w-max: size to the longest line. Otherwise the browser shrink-wraps an
      // absolute box to the room left before the canvas's right edge, and a
      // block placed far right gets squeezed into a narrow vertical column.
      // While the language menu is open, the block goes above every other
      // block (beating the inline zIndex), or a block stacked higher would
      // cover the menu where it hangs below this one.
      className={`absolute group outline-none has-[[data-state=open]]:z-[1000000]! ${wraps ? "" : "w-max"}`}
      style={{
        left: x,
        top: y,
        ["--block-font-size" as string]: fontSize ? `${fontSize}px` : undefined,
        // the run button and the language picker grow and shrink with these
        ["--block-scale" as string]: fontSize ? fontScale(fontSize) : undefined,
        ["--controls-scale" as string]: fontSize ? controlsScale(fontScale(fontSize)) : undefined,
        // only plain text takes a color; code keeps its syntax colors
        ["--block-color" as string]: language === "text" && color ? themeColor(color, isDark) : undefined,
        // a wrapping block is exactly its wrap width, so its edge follows
        // the side handle both ways (like Excalidraw's text boxes)
        width: wraps ? wrapWidth : undefined,
        zIndex,
        opacity: pendingErase ? 0.3 : 1,
        // a dashed box tight around the text when selected, the same as
        // drawings and images; the resize handles sit on its edge
        outline: selected ? SELECTION_OUTLINE : undefined,
        outlineOffset: selected ? BOX_PAD : undefined,
        transition: GLIDE_TRANSITION, // see lib/glide
        // In draw mode, existing blocks shouldn't intercept clicks or steal
        // the crosshair cursor (e.g. via CodeMirror's own text cursor, or
        // the run button's cursor-pointer) — let strokes start and pass
        // straight through, the same as over empty canvas.
        pointerEvents: mode === "draw" ? "none" : undefined,
      }}
      onMouseDown={(e) => {
        if (mode === "erase") {
          e.stopPropagation();
          onMarkErase(id);
          return;
        }
        if (mode !== "hand") e.stopPropagation();
      }}
      onMouseEnter={() => {
        if (mode === "erase" && isMouseDown.current) onMarkErase(id);
      }}
    >
      {/* cover while not typing: drag to move; double-click to type (in
          text mode a single click does, like Excalidraw's text tool) */}
      {!editing && (mode === "select" || mode === "text") && (
        <div
          // the grab hand, like drawings and images
          data-box-hit // a press on something smaller inside goes to it (lib/innerHit)
          className={`absolute inset-0 z-10 ${mode === "text" ? "cursor-text" : "cursor-grab active:cursor-grabbing"}`}
          onMouseDown={(e) =>
            handleDragMouseDown(e, mode === "text" ? (up) => startEditing(up.clientX, up.clientY) : undefined)
          }
          onDoubleClick={(e) => startEditing(e.clientX, e.clientY)}
        />
      )}

      {/* resize handles — while selected in select and text mode, for
          editors: grab the left/right edge of the box to change where lines
          wrap, or a corner dot to scale the text */}
      {onResize && selected && (mode === "select" || mode === "text") && (
        <ResizeHandles
          isDark={isDark}
          onPointerDown={handleResizePointerDown}
          // wrapping at a set width: the fit line ends it, keeping the size
          onFit={wraps ? () => onResize?.(id, null, fontSize ?? null, xRef.current, yRef.current, true) : undefined}
        />
      )}

      {/* hand mode overlay */}
      {mode === "hand" && <div className="absolute inset-0 z-10 cursor-grab" />}

      {/* play button — plain text has nothing to run. Sized from the gentler
          --controls-scale, and centered on the first line, which follows
          the text's own --block-scale */}
      {isRunnable(language) && (
        <div
          data-run
          className={`absolute opacity-0 group-hover:opacity-40 hover:opacity-100 cursor-pointer transition-opacity ${isDark ? "text-gray-400" : "text-gray-400"}`}
          style={{
            // at the default size, what -left-5 top-1 text-xs gave it
            left: "calc(-1.25rem * var(--controls-scale, 1))",
            // the middle of a 1rem box at 0.25rem, scaled with the text,
            // less half of this (gentler-scaled) one
            top: "calc(0.75rem * var(--block-scale, 1) - 0.5rem * var(--controls-scale, 1))",
            fontSize: "calc(0.75rem * var(--controls-scale, 1))",
            lineHeight: "calc(1rem * var(--controls-scale, 1))",
          }}
          onClick={() => onRun(id)}
        >
          ▶
        </div>
      )}

      {/* language picker — below the block (clear of the selection box) in
          select and text mode; always faintly visible, brighter on hover.
          w-max + nowrap: it's positioned inside the block, so under a short
          line it would otherwise wrap to the block's narrow width */}
      {(mode === "select" || mode === "text") && (
        <div
          // No z-index while closed, so an image, output or block placed on
          // top covers the label instead of it showing through. While the
          // menu is open: fully opaque, or it would inherit the fade, and
          // raised above everything (the menu's own z-50 only counts inside
          // this wrapper). Its label grows and shrinks gently with the text
          // (--controls-scale): at the default size it's where -bottom-7 and
          // text-[11px] put it. Only the label: the menu that opens keeps
          // its usual size, so a big block doesn't get a giant menu.
          data-language-picker
          // (line height too: otherwise it inherits the page's fixed 1.45rem)
          style={{
            bottom: "calc(-1.75rem * var(--controls-scale, 1))",
            fontSize: "calc(11px * var(--controls-scale, 1))",
            lineHeight: "calc(1.45rem * var(--controls-scale, 1))",
          }}
          className={`absolute left-0 w-max whitespace-nowrap font-canvas opacity-40 group-hover:opacity-70 hover:opacity-100 has-[[data-state=open]]:opacity-100 transition-opacity has-[[data-state=open]]:z-50 ${isDark ? "text-gray-400" : "text-gray-500"}`}
        >
          {onLanguageChange ? (
            <AnimatedDropdown
              options={LANGUAGE_DROPDOWN_OPTIONS}
              value={language}
              onChange={(lang) => onLanguageChange(id, lang)}
              ariaLabel="Block language"
              // the chevron in step with the label (its h-3 w-3 at 11px)
              triggerClassName="[&_svg]:h-[1.227em] [&_svg]:w-[1.227em]"
              menuClassName="text-xs"
            />
          ) : (
            languageOption(language).label
          )}
        </div>
      )}

      <CodeMirror
        ref={editorRef}
        value={initialContent}
        autoFocus={autoFocus}
        extensions={extensions}
        onFocus={() => {
          isFocused.current = true;
          setEditing(true);
          onEditingChange?.(true);
        }}
        onBlur={() => {
          isFocused.current = false;
          setEditing(false);
          onEditingChange?.(false);
        }}
        onChange={(val) => onChange(id, val)}
        onStatistics={(data) => {
          if (!containerRef.current) return;
          const selected = data.selectionCode.trim();
          const toSave = selected || content.trim();
          if (toSave) onSaveSelection?.(toSave, containerRef.current);
        }}
        basicSetup={basicSetup}
        placeholder="type here..."
      />

      {link && <LinkBadge link={link} isDark={isDark} />}
    </div>
  );
});
