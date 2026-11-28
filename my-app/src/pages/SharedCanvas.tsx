import React, { useState, useEffect, useRef, useCallback } from "react";
import SelectionBox from "@/components/SelectionBox";
import { useGroupResize } from "@/hooks/useGroupResize";
import { useGroupDragFrames } from "@/hooks/useGroupDragFrames";
import { useDragAssist } from "@/hooks/useDragAssist";
import AlignmentGuides from "@/components/AlignmentGuides";
import { movingWith } from "@/lib/containment";
import { useParams, useNavigate, useSearchParams, useLocation } from "react-router-dom";
import { useTheme } from "next-themes";
import FloatingNode from "@/components/FloatingNode";
import EraserTrail from "@/components/EraserTrail";
import SnapGhosts from "@/components/SnapGhost";
import { useSnapGhosts, SNAP_FADED_OPACITY } from "@/hooks/useSnapGhosts";
import ScrollToContent from "@/components/ScrollToContent";
import { useSavedView } from "@/hooks/useSavedView";
import { useLivePan } from "@/hooks/useLivePan";
import { useWheelZoom } from "@/hooks/useWheelZoom";
import { useInnerHit } from "@/hooks/useInnerHit";
import DrawingNode, { type Point } from "@/components/DrawingNode";
import ImageNode from "@/components/ImageNode";
import CanvasContextMenu from "@/components/CanvasContextMenu";
import ConfirmDialog from "@/components/ConfirmDialog";
import RemoteCursorMarker from "@/components/RemoteCursorMarker";
import OutputBubble from "@/components/OutputBubble";
import PresenceMenu from "@/components/PresenceMenu";
import ShareDrawer from "@/components/ShareDrawer";
import { LinkIcon, type LinkIconHandle } from "@/components/ui/link-icon";
import { ThemeToggleButton } from "@/components/ThemeToggle";
import socket from "@/lib/guestSocket";
import type { Mode } from "@/App";
import BackgroundPicker from "../components/BackgroundPicker";
import { useCanvasBackground } from "../hooks/useCanvasBackground";
import { canvasColor } from "../lib/canvasBackground";
import CanvasBackdrop from "../components/CanvasBackdrop";
import { detectShapeKind } from "@/lib/shapeDetection";
import { snappedShapeBlock } from "@/hooks/useShapeTool";
import { DEFAULT_DRAW_STYLE, drawStrokeProps, parseDrawing, parsePoints, serializeDrawing } from "@/lib/points";
import { jsonOrThrow, saveErrorMessage } from "@/lib/saveErrors";
import { LANGUAGE_OPTIONS, isRunnable, languageOption, type Language } from "@/lib/languages";
import { requestRun } from "@/lib/runCode";
import { getMe } from "@/API/auth";
import { useCanvasHistory, useCanvasShortcuts, type CanvasNode } from "@/hooks/useCanvasHistory";
import { useFreehandStroke } from "@/hooks/useFreehandStroke";
import { useStackOrder } from "@/hooks/useStackOrder";
import { createKeyedThrottle } from "@/lib/throttle";
import { chunkForRestore, toRestorePayload } from "@/lib/restore";
import { storedType } from "@/lib/blockTypes";
import { parseArrow, parseShape, serializeShape } from "@/lib/shapes";
import { isShapeTool } from "@/hooks/useShapeTool";
import { useDiagram, type NewBlock } from "@/hooks/useDiagram";
import ShapeDraftPreview from "@/components/ShapeDraftPreview";
import CanvasToolbar from "@/components/CanvasToolbar";
import { toolForKey } from "@/lib/toolKeys";
import PropertiesPanel from "@/components/PropertiesPanel";
import ShapeNode from "@/components/ShapeNode";
import ArrowNode from "@/components/ArrowNode";
import { type Output, makeRunKey, isAlreadyShown, placeOutput, outputFontSize } from "@/lib/runOutputs";

// a block as this page holds it — see hooks/useCanvasHistory
type Node = CanvasNode;

// shape of a block as returned by GET /canvases/:id/blocks — only the
// fields this file actually reads off it.
interface ApiBlock {
  id: string;
  x: number;
  y: number;
  content: string;
  type?: string;
  language?: Language;
  width?: number;
  link?: string | null;
  wrap_width?: number | null;
  font_size?: number | null;
  color?: string | null;
}

// draw blocks store their stroke as a JSON-encoded points array in `content`
function blockToNode(b: ApiBlock): Node {
  const common = { id: b.id, x: b.x, y: b.y, content: b.content, link: b.link ?? null };
  if (b.type === "draw") return { ...common, type: "draw", points: parsePoints(b.content) ?? [] };
  if (b.type === "image") return { ...common, type: "image", width: b.width };
  // shape/arrow geometry and styling stay JSON in content (lib/shapes)
  if (b.type === "shape" || b.type === "arrow") return { ...common, type: b.type };
  return { ...common, language: b.language, wrapWidth: b.wrap_width ?? null, fontSize: b.font_size ?? null, color: b.color ?? null };
}

interface RemoteCursor {
  userId: string;
  username: string;
  x: number;
  y: number;
}

// Outputs only ever leave the array via manual dismiss — without a cap, a
// user running many nodes accumulates output bubbles forever.
const MAX_OUTPUTS = 20;

const CURSOR_COLORS = ["#3b82f6", "#ef4444", "#10b981", "#f59e0b", "#8b5cf6", "#ec4899", "#06b6d4", "#f97316"];
function getCursorColor(userId: string): string {
  let hash = 0;
  for (let i = 0; i < userId.length; i++) hash = userId.charCodeAt(i) + ((hash << 5) - hash);
  return CURSOR_COLORS[Math.abs(hash) % CURSOR_COLORS.length];
}

const RemoteCursors = React.memo(function RemoteCursors({
  cursors,
  mySocketId,
}: {
  cursors: Map<string, RemoteCursor>;
  mySocketId: string | undefined;
}) {
  return (
    <>
      {Array.from(cursors.values())
        .filter((c) => c.userId !== mySocketId)
        .map((cursor) => (
          <RemoteCursorMarker
            key={cursor.userId}
            x={cursor.x}
            y={cursor.y}
            username={cursor.username}
            color={getCursorColor(cursor.userId)}
          />
        ))}
    </>
  );
});

export default function SharedCanvas() {
  const { shareId } = useParams<{ shareId: string }>();
  const [searchParams] = useSearchParams();
  const canEdit = searchParams.get("edit") === "true";
  const navigate = useNavigate();
  const location = useLocation();
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === "dark";
  // the Share button's link animates while the button is hovered
  const shareIcon = useRef<LinkIconHandle>(null);

  const [nodes, setNodes] = useState<Node[]>([]);
  const [outputs, setOutputs] = useState<Output[]>([]);
  const clearOutputs = useCallback(() => setOutputs([]), []);
  const nextId = useRef(1);
  // Latest outputs for handleRunNode's duplicate check, and runs still
  // waiting on a result.
  const outputsRef = useRef<Output[]>([]);
  const pendingRunKeys = useRef(new Set<string>());
  useEffect(() => {
    outputsRef.current = outputs;
  }, [outputs]);
  const [canvasId, setCanvasId] = useState<string | null>(null);
  const [username, setUsername] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  // View-only visitors are held in hand mode (they get no toolbar or mode
  // keys to leave it): blocks can't be dragged or typed into, and dragging
  // pans the canvas instead.
  const [mode, setMode] = useState<Mode>(canEdit ? "select" : "hand");
  const modeRef = useRef<Mode>(canEdit ? "select" : "hand");
  const stroke = useFreehandStroke();
  const { ghosts: snapGhosts, addGhost, drawingIn, drawIn } = useSnapGhosts();
  const [snapShapes, setSnapShapes] = useState(false);
  const contentSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const moveSaveTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  // Live socket updates while dragging/resizing, at most every 40ms per block
  // (the rate drags already send at), always ending on the final value.
  const [emitThrottle] = useState(() => createKeyedThrottle(40));
  const [pendingErase, setPendingErase] = useState<Set<string>>(new Set());
  const [remoteCursors, setRemoteCursors] = useState<Map<string, RemoteCursor>>(new Map());
  // everyone in the room right now, from the server's "presence" broadcasts
  const [people, setPeople] = useState<{ userId: string; username: string }[]>([]);
  const lastCursorEmit = useRef(0);
  const canvasIdRef = useRef<string | null>(null);
  const [errorToast, setErrorToast] = useState<string | null>(null);
  const errorToastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // the code last selected inside a block, for Ctrl+Enter (see saveSelection)
  const lastSelection = useRef<{ content: string; el: HTMLElement } | null>(null);

  useEffect(() => { modeRef.current = mode; }, [mode]);
  // The block just made by a text click — it opens with the cursor in it.
  const [focusNodeId, setFocusNodeId] = useState<string | null>(null);
  const lastTextCreate = useRef(0);
  // While the cursor is in a block, or in a shape's or arrow's label (see
  // diagram.labelEditId, at the toolbar), the toolbar shows T, whatever the mode.
  const [editingText, setEditingText] = useState(false);
  const activeTool: Mode = editingText ? "text" : mode;

  // undo stack — see hooks/useCanvasHistory
  // before useCanvasHistory: a press inside a bigger box goes to the smaller thing in it
  useInnerHit(mode === "select" || mode === "text");
  const history = useCanvasHistory(nodes);
  // each drawing being resized right now -> how it looked before the drag
  const resizeStart = useRef<Record<string, Node>>({});

  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const { background, setBackground } = useCanvasBackground();
  const offsetRef = useRef({ x: 0, y: 0 });
  const scaleRef = useRef(1);
  const spaceHeld = useRef(false);
  const isMouseDown = useRef(false);
  // Whether the left button is held, for erase-by-sweeping. Tracked on the
  // window in the capture phase: blocks stop mousedown from bubbling, so a
  // press that started on a block never reached the canvas, and sweeping on
  // from it erased nothing but that first block.
  useEffect(() => {
    const down = (e: MouseEvent) => {
      if (e.button === 0) isMouseDown.current = true;
    };
    const up = (e: MouseEvent) => {
      if (e.button === 0) isMouseDown.current = false;
    };
    window.addEventListener("mousedown", down, true);
    window.addEventListener("mouseup", up, true);
    return () => {
      window.removeEventListener("mousedown", down, true);
      window.removeEventListener("mouseup", up, true);
    };
  }, []);
  const canvasRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  // reopening the link puts you back where you were on it
  useSavedView(shareId ? `share:${shareId}` : null, scale, offset, setScale, setOffset);
  // panning moves the canvas directly; the offset state follows when it settles
  const { panTo, endPan, panning } = useLivePan({ canvasRef, rootRef, offsetRef, scaleRef, setOffset });
  useWheelZoom({ rootRef, offsetRef, scaleRef, setOffset, setScale, endPan });
  // mid-pan, offsetRef is ahead of the state (see useLivePan)
  useEffect(() => { if (!panning.current) offsetRef.current = offset; }, [offset, panning]);
  useEffect(() => { scaleRef.current = scale; }, [scale]);

  useEffect(() => {
    function onMouseUp() {
      if (pendingErase.size === 0) return;
      const erased = history.nodesRef.current.filter((n) => pendingErase.has(n.id));
      if (erased.length > 0) history.record({ kind: "delete", nodes: erased });
      pendingErase.forEach(id => deleteNode(id, false));
      setPendingErase(new Set());
    }
    window.addEventListener("mouseup", onMouseUp);
    return () => window.removeEventListener("mouseup", onMouseUp);
  }, [pendingErase]);

  // check if user is logged in — guests come back from /me too, but they
  // have no dashboard, so they count as signed out here
  useEffect(() => {
    getMe()
      .then((user) => setUsername(user && !user.isGuest ? user.username : null))
      .catch(() => setUsername(null));
  }, []);

  // load canvas metadata + blocks
  useEffect(() => {
    if (!shareId) return;

    fetch(`/api/canvases/share/${shareId}`)
      .then((r) => {
        if (!r.ok) { setNotFound(true); setLoading(false); return null; }
        return r.json();
      })
      .then((canvas) => {
        if (!canvas) return;
        const id = String(canvas.id);
        canvasIdRef.current = id;
        setCanvasId(id);

        return fetch(`/api/canvases/${canvas.id}/blocks`, { credentials: "include" })
          .then((r) => r.json())
          .then((blocks) => {
            setNodes(blocks.map((b: ApiBlock) => blockToNode(b)));
            setLoading(false);
          });
      });
  }, [shareId]);

  // socket: join room + wire all real-time events
  useEffect(() => {
    if (!canvasId) return;

    // rejoin on every connect — a reconnect isn't in any room
    const joinCanvas = () =>
      socket.emit("canvas:join", canvasId, (res: { ok: boolean; error?: string }) => {
        if (!res.ok) console.error("[socket] canvas:join failed:", res.error);
      });
    socket.on("connect", joinCanvas);
    socket.connect();

    socket.on("block:created", (block) => {
      setNodes((prev) => [...prev, blockToNode(block)]);
    });
    socket.on("block:moved", (data) => {
      setNodes((prev) => prev.map((n) => n.id === data.id ? { ...n, x: data.x, y: data.y } : n));
    });
    socket.on("block:updated", (data) => {
      setNodes((prev) => prev.map((n) =>
        n.id === data.id
          ? {
              ...n,
              content: "content" in data ? data.content : n.content,
              language: data.language ?? n.language,
              // a drawing's stroke lives in its content (e.g. after a resize)
              points: n.type === "draw" && "content" in data ? parsePoints(data.content) ?? n.points : n.points,
              link: "link" in data ? data.link : n.link,
              wrapWidth: "wrapWidth" in data ? data.wrapWidth : n.wrapWidth,
              color: "color" in data ? data.color : n.color,
              fontSize: "fontSize" in data ? data.fontSize : n.fontSize,
            }
          : n,
      ));
    });
    socket.on("block:deleted", (blockId) => {
      setNodes((prev) => prev.filter((n) => n.id !== blockId));
    });
    socket.on("cursor:move", (data: RemoteCursor) => {
      setRemoteCursors((prev) => {
        const next = new Map(prev);
        next.set(data.userId, data);
        return next;
      });
    });
    socket.on("presence", (list: { userId: string; username: string }[]) => {
      setPeople(list);
    });
    socket.on("cursor:leave", ({ userId }: { userId: string }) => {
      setRemoteCursors((prev) => {
        const next = new Map(prev);
        next.delete(userId);
        return next;
      });
    });

    return () => {
      socket.off("connect", joinCanvas);
      socket.off("block:created");
      socket.off("block:moved");
      socket.off("block:updated");
      socket.off("block:deleted");
      socket.off("cursor:move");
      socket.off("cursor:leave");
      socket.off("presence");
      socket.disconnect();
      setPeople([]);
    };
  }, [canvasId]);

  // pan + zoom keys
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.code === "Space" && !e.repeat) {
        e.preventDefault();
        spaceHeld.current = true;
        document.body.style.cursor = "grab";
      }
      if (canEdit) {
        const tag = (e.target as HTMLElement)?.tagName;
        const isEditable = (e.target as HTMLElement)?.isContentEditable;
        const inEditor = tag === "TEXTAREA" || tag === "INPUT" || isEditable;
        if (!inEditor && !e.ctrlKey && !e.metaKey && !e.repeat) {
          const tool = toolForKey(e.key);
          if (tool) setMode(tool);
        }
      }
    }
    function onKeyUp(e: KeyboardEvent) {
      if (e.code === "Space") {
        spaceHeld.current = false;
        document.body.style.cursor = "";
      }
    }
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, []);

  function handleWheel(e: React.WheelEvent) {
    if (e.ctrlKey || e.metaKey) return; // zooms instead (useWheelZoom)
    e.preventDefault();
    panTo({ x: offsetRef.current.x - e.deltaX, y: offsetRef.current.y - e.deltaY }, true);
  }

  function handlePanStart(e: React.MouseEvent) {
    const isMiddle = e.button === 1;
    const isSpaceDrag = e.button === 0 && spaceHeld.current;
    const isHandMode = e.button === 0 && modeRef.current === "hand";
    if (!isMiddle && !isSpaceDrag && !isHandMode) return;
    e.preventDefault();
    document.body.style.cursor = "grabbing";
    // a closed hand over everything while panning (see .canvas-panning in
    // index.css): the canvas and blocks set their own open-hand cursors,
    // which would otherwise win over the body's
    document.body.classList.add("canvas-panning");
    const startX = e.clientX - offsetRef.current.x;
    const startY = e.clientY - offsetRef.current.y;
    function onMouseMove(e: MouseEvent) {
      panTo({ x: e.clientX - startX, y: e.clientY - startY });
    }
    function onMouseUp() {
      const m = modeRef.current;
      document.body.style.cursor = spaceHeld.current || m === "hand" ? "grab" : "";
      document.body.classList.remove("canvas-panning");
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
      endPan();
    }
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
  }

  function zoomIn() {
    endPan(); // a pan still settling: zoom from where it is now
    const next = Math.min(+(scaleRef.current + 0.1).toFixed(1), 3);
    const cx = window.innerWidth / 2;
    const cy = window.innerHeight / 2;
    setOffset((prev) => ({
      x: cx - (cx - prev.x) * (next / scaleRef.current),
      y: cy - (cy - prev.y) * (next / scaleRef.current),
    }));
    setScale(next);
  }

  function zoomOut() {
    endPan(); // a pan still settling: zoom from where it is now
    const next = Math.max(+(scaleRef.current - 0.1).toFixed(1), 0.2);
    const cx = window.innerWidth / 2;
    const cy = window.innerHeight / 2;
    setOffset((prev) => ({
      x: cx - (cx - prev.x) * (next / scaleRef.current),
      y: cy - (cy - prev.y) * (next / scaleRef.current),
    }));
    setScale(next);
  }

  function showError(message: string) {
    setErrorToast(message);
    if (errorToastTimer.current) clearTimeout(errorToastTimer.current);
    errorToastTimer.current = setTimeout(() => setErrorToast(null), 4000);
  }

  // Fetch with a bounded timeout — a hung backend (e.g. a downstream
  // dependency like Redis stuck instead of failing fast) would otherwise
  // leave an awaited fetch pending forever, silently dropping whatever the
  // user just did with no error and no way to retry.
  async function fetchWithTimeout(input: string, init: RequestInit, timeoutMs = 10000): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(input, { ...init, signal: controller.signal });
      if (!res.ok) throw new Error(`Request failed (${res.status})`);
      return res;
    } finally {
      clearTimeout(timer);
    }
  }

  // updateNode/moveNode/deleteNode below are optimistic-only: local state
  // updates immediately, the network write fires after with no rollback
  // and no error surfaced to the user if it fails (fetch errors are
  // swallowed). Acceptable for now, but a real gap — a failed write here
  // leaves the client's view permanently out of sync with the DB until
  // the next reload.
  const updateNode = useCallback((id: string, content: string) => {
    if (!canEdit) return;
    history.touch(id);
    setNodes((prev) => prev.map((n) => (n.id === id ? { ...n, content } : n)));
    if (contentSaveTimer.current) clearTimeout(contentSaveTimer.current);
    contentSaveTimer.current = setTimeout(() => {
      const cid = canvasIdRef.current;
      if (cid) {
        fetch(`/api/canvases/${cid}/blocks/${id}/content`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ content }),
        })
          .then(jsonOrThrow)
          .catch((err) => showError(saveErrorMessage(err, "Couldn't save your changes — check your connection and try again.")));
        socket.emit("block:updated", cid, { id, content });
      }
    }, 800);
  }, [canEdit, history]);

  // `record` is false when undo itself is doing the move/delete, so undoing
  // doesn't push a new history entry.
  const moveNode = useCallback((id: string, x: number, y: number, record = true, group?: number) => {
    if (!canEdit) return;
    // A drag calls this many times; only its first call (no save pending
    // yet) records where the block started.
    if (record && !moveSaveTimers.current[id]) {
      const before = history.nodesRef.current.find((n) => n.id === id);
      if (before) history.record({ kind: "move", id, x: before.x, y: before.y, group });
    }
    setNodes((prev) => prev.map((n) => (n.id === id ? { ...n, x, y } : n)));
    const cid = canvasIdRef.current;
    if (!cid) return;
    // Other viewers see the drag live (throttled, ending on the final
    // position); only the DB write is debounced, since only the settled
    // position needs to be persisted.
    emitThrottle(`move:${id}`, () => socket.emit("block:moved", cid, { id, x, y }));
    clearTimeout(moveSaveTimers.current[id]);
    moveSaveTimers.current[id] = setTimeout(() => {
      delete moveSaveTimers.current[id];
      fetch(`/api/canvases/${cid}/blocks/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ x, y }),
      });
    }, 300);
  }, [canEdit, history]);

  const deleteNode = useCallback((id: string, record = true) => {
    if (!canEdit) return;
    const node = history.nodesRef.current.find((n) => n.id === id);
    if (record && node) history.record({ kind: "delete", nodes: [node] });
    // a move still waiting to be saved would hit a block that's gone (404)
    clearTimeout(moveSaveTimers.current[id]);
    delete moveSaveTimers.current[id];
    setNodes((prev) => prev.filter((n) => n.id !== id));
    const cid = canvasIdRef.current;
    if (cid) {
      fetch(`/api/canvases/${cid}/blocks/${id}`, { method: "DELETE", credentials: "include" });
      socket.emit("block:deleted", cid, id);
    }
  }, [canEdit, history]);

  // Sets a drawing's position and stroke (its content) — for resizing and
  // for undoing a resize. `save` is false for the in-between frames of a drag.
  const applyShape = useCallback((id: string, x: number, y: number, content: string, save = true) => {
    const cid = canvasIdRef.current;
    if (!canEdit || !cid) return;
    setNodes((prev) => prev.map((n) => (n.id === id ? { ...n, x, y, content, points: n.type === "draw" ? parsePoints(content) ?? n.points : n.points } : n)));
    socket.emit("block:moved", cid, { id, x, y });
    socket.emit("block:updated", cid, { id, content });
    if (save) {
      const send = (path: string, method: string, body: object) =>
        fetch(`/api/canvases/${cid}/blocks/${id}${path}`, {
          method,
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify(body),
        });
      send("", "PUT", { x, y });
      send("/content", "PATCH", { content });
    }
  }, [canEdit]);

  // One drag of a drawing's resize handle: every call shows the new shape
  // here and to everyone else; the last one (done) saves it and records a
  // single undo step back to the shape it started from.
  // Shapes reshape the same way, with their whole new content (size or label).
  const reshapeBlock = useCallback((id: string, x: number, y: number, content: string, done: boolean, group?: number) => {
    if (!resizeStart.current[id]) {
      const before = history.nodesRef.current.find((n) => n.id === id);
      if (before) resizeStart.current[id] = before;
    }
    applyShape(id, x, y, content, done);
    if (!done) return;
    const before = resizeStart.current[id];
    delete resizeStart.current[id];
    if (before) history.record({ kind: "reshape", id, x: before.x, y: before.y, content: before.content, group });
  }, [history, applyShape]);

  const resizeDrawing = useCallback((id: string, x: number, y: number, points: Point[], done: boolean) => {
    // keep the drawing's style; only its points change
    const node = history.nodesRef.current.find((n) => n.id === id);
    const style = node ? parseDrawing(node.content).style : DEFAULT_DRAW_STYLE;
    reshapeBlock(id, x, y, serializeDrawing(points, style), done);
  }, [reshapeBlock, history]);

  // Saves a copy of a block as a brand-new block at (x, y) — for paste and
  // for undoing a delete. The server hands back a new id.
  // Sets a text block's wrap width and font size — for its handles and for
  // undo. `save` is false for the in-between frames of a drag.
  // (A block made this moment isn't in nodesRef yet; new text gets its size
  // here right away, so there's no "does it exist" check.)
  const applySize = useCallback((id: string, wrapWidth: number | null, fontSize: number | null, save = true) => {
    const cid = canvasIdRef.current;
    if (!canEdit || !cid) return;
    setNodes((prev) => prev.map((n) => (n.id === id ? { ...n, wrapWidth, fontSize } : n)));
    // just the size (not the content again), throttled while dragging and
    // sent right away for the final one
    emitThrottle(`size:${id}`, () => socket.emit("block:updated", cid, { id, wrapWidth, fontSize }), save);
    if (save) {
      fetch(`/api/canvases/${cid}/blocks/${id}/size`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ wrapWidth, fontSize }),
      })
        .then(jsonOrThrow)
        .catch((err) => showError(saveErrorMessage(err, "Couldn't save the new size — check your connection and try again.")));
    }
  }, [canEdit, history]);

  // One drag of a text block's handles: every call shows the new size here
  // and to everyone else; the last one (done) saves it and records a single
  // undo step back to the size it started at.
  const textResizeStart = useRef<Record<string, { wrapWidth: number | null; fontSize: number | null; x: number; y: number }>>({});
  const resizeText = useCallback((id: string, wrapWidth: number | null, fontSize: number | null, x: number, y: number, done: boolean, group?: number) => {
    const before = history.nodesRef.current.find((n) => n.id === id);
    if (!textResizeStart.current[id] && before) {
      textResizeStart.current[id] = { wrapWidth: before.wrapWidth ?? null, fontSize: before.fontSize ?? null, x: before.x, y: before.y };
    }
    applySize(id, wrapWidth, fontSize, done);
    // resizing from the left or top moves the block (one undo step with the resize)
    if (before && (before.x !== x || before.y !== y)) moveNode(id, x, y, false);
    if (!done) return;
    const start = textResizeStart.current[id];
    delete textResizeStart.current[id];
    if (start) history.record({ kind: "resize", id, ...start, group });
  }, [history, applySize, moveNode]);

  // Sets or removes a block's link — for the right-click menu and for undo.
  // Sets a text block's color (null: back to the theme's) — for the
  // properties panel and for undo.
  const applyColor = useCallback((id: string, color: string | null) => {
    const cid = canvasIdRef.current;
    if (!canEdit || !cid) return;
    setNodes((prev) => prev.map((n) => (n.id === id ? { ...n, color } : n)));
    fetch(`/api/canvases/${cid}/blocks/${id}/color`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ color }),
    })
      .then(jsonOrThrow)
      .catch((err) => showError(saveErrorMessage(err, "Couldn't save the color — check your connection and try again.")));
    socket.emit("block:updated", cid, { id, color });
  }, [canEdit]);

  const applyLink = useCallback((id: string, link: string | null) => {
    const cid = canvasIdRef.current;
    const node = history.nodesRef.current.find((n) => n.id === id);
    if (!canEdit || !cid || !node) return;
    setNodes((prev) => prev.map((n) => (n.id === id ? { ...n, link } : n)));
    fetch(`/api/canvases/${cid}/blocks/${id}/link`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ link }),
    });
    // block:updated requires content; resending the current content changes nothing
    socket.emit("block:updated", cid, { id, content: node.content, link });
  }, [canEdit, history]);

  const recreateBlock = useCallback(async (src: Node, x: number, y: number) => {
    const cid = canvasIdRef.current;
    if (!canEdit || !cid) return null;
    const type = storedType(src);
    try {
      const res = await fetchWithTimeout(`/api/canvases/${cid}/blocks`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          type,
          content: src.content,
          x,
          y,
          width: type === "draw" ? Math.max(...(src.points ?? []).map((p) => p.x), 1) : src.width ?? 300,
        }),
      });
      const data = await jsonOrThrow(res);
      // the create endpoint ignores language and link, so set them in follow-up calls
      const patch = (path: string, body: object) =>
        fetchWithTimeout(`/api/canvases/${cid}/blocks/${data.id}/${path}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify(body),
        });
      if (src.language) await patch("language", { language: src.language });
      if (src.link) await patch("link", { link: src.link });
      if (src.color) await patch("color", { color: src.color });
      const size = { wrapWidth: src.wrapWidth ?? null, fontSize: src.fontSize ?? null };
      if (size.wrapWidth !== null || size.fontSize !== null) await patch("size", size);
      const block = { ...data, language: src.language, link: src.link ?? null, wrap_width: size.wrapWidth, font_size: size.fontSize, color: src.color ?? null };
      setNodes((prev) => [...prev, blockToNode(block)]);
      socket.emit("block:created", cid, block);
      return String(data.id);
    } catch (err) {
      showError(saveErrorMessage(err, "Couldn't restore the block — check your connection and try again."));
      return null;
    }
  }, [canEdit]);

  // Puts deleted blocks back (undoing a delete), as few requests as the
  // restore route allows. Resolves to each block's new id, null if it failed.
  const restoreBlocks = useCallback(async (srcs: Node[]) => {
    const ids: (string | null)[] = [];
    const cid = canvasIdRef.current;
    if (canEdit && cid) {
      try {
        for (const chunk of chunkForRestore(srcs.map(toRestorePayload))) {
          const res = await fetchWithTimeout(`/api/canvases/${cid}/blocks/restore`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            credentials: "include",
            body: JSON.stringify({ blocks: chunk }),
          });
          const data: ApiBlock[] = await jsonOrThrow(res);
          setNodes((prev) => [...prev, ...data.map(blockToNode)]);
          for (const row of data) {
            socket.emit("block:created", cid, row);
            ids.push(String(row.id));
          }
        }
      } catch (err) {
        showError(saveErrorMessage(err, "Couldn't restore the blocks — check your connection and try again."));
      }
    }
    while (ids.length < srcs.length) ids.push(null);
    return ids;
  }, [canEdit]);

  // Sets a block's language and content — saving content only if it changed.
  const applyLanguage = useCallback((id: string, language: Language, content: string) => {
    const cid = canvasIdRef.current;
    if (!canEdit || !cid) return;
    const before = history.nodesRef.current.find((n) => n.id === id);
    setNodes((prev) => prev.map((n) => (n.id === id ? { ...n, language, content } : n)));
    const patch = (path: string, body: object) =>
      fetch(`/api/canvases/${cid}/blocks/${id}/${path}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(body),
      });
    patch("language", { language });
    if (content !== before?.content) patch("content", { content });
    socket.emit("block:updated", cid, { id, content, language });
  }, [canEdit, history]);

  // Ctrl+Z undo, click-to-select, Ctrl+C / Ctrl+V on blocks
  const { selectedIds, select, pointer, contextMenu, marquee, deleteAllPrompt } = useCanvasShortcuts({
    enabled: canEdit,
    nodes,
    history,
    ops: { deleteNode, moveNode, applyLanguage, applyShape, applyLink, applyColor, applySize, recreateBlock, restoreBlocks, clearOutputs },
    onError: showError,
    canvasRef,
    rootRef,
    canMarquee: () => canEdit && modeRef.current === "select" && !spaceHeld.current,
  });

  // which block draws over which: selecting one brings it to the front
  const stackOrder = useStackOrder(nodes.map((n) => n.id), selectedIds);

  // Dragging one block of a multi-selection moves the whole selection by the
  // same amount; one undo puts them all back.
  const selectedIdsRef = useRef(selectedIds);
  useEffect(() => {
    selectedIdsRef.current = selectedIds;
  }, [selectedIds]);
  const groupDrag = useRef<{ id: string; group: number } | null>(null);

  // the diagram tools: shapes, arrows, their style and labels
  const diagram = useDiagram({
    enabled: canEdit,
    nodes,
    nodesRef: history.nodesRef,
    selectedIds,
    select,
    mode,
    setMode,
    toCanvas: (cx, cy) => ({ x: (cx - offsetRef.current.x) / scaleRef.current, y: (cy - offsetRef.current.y) / scaleRef.current }),
    reshapeBlock,
    createBlock: saveNewShape,
    applyColor,
    applySize,
    record: history.record,
    deleteNode,
  });
  // a text block's editing changing: the toolbar shows the text tool while
  // one is being typed in
  const handleTextEditing = setEditingText;

  // Moves a dragged block, or the whole selection it's part of, or a group
  // frame and what's inside it (lib/containment movingWith). (A shape's text
  // is its label, so text a shape sits on or passes over stays put.)
  const moveSelection = useCallback((id: string, x: number, y: number) => {
    const moving = movingWith(id, selectedIdsRef.current, history.nodesRef.current);
    // a new drag starts once the last one's position has been saved
    if (!moveSaveTimers.current[id] || groupDrag.current?.id !== id) {
      groupDrag.current = { id, group: Date.now() };
    }
    if (moving.length === 1) {
      // grouped, so a drop into a group's frame undoes with it (regroup)
      moveNode(id, x, y, true, groupDrag.current.group);
      return;
    }
    const all = history.nodesRef.current;
    const dragged = all.find((n) => n.id === id);
    if (!dragged) return;
    const dx = x - dragged.x;
    const dy = y - dragged.y;
    const group = groupDrag.current.group;
    for (const n of all) {
      if (!moving.includes(n.id)) continue;
      if (n.id === id) moveNode(id, x, y, true, group);
      else moveNode(n.id, n.x + dx, n.y + dy, true, group);
    }
  }, [moveNode, history]);
  // ...and every frame of that drag moves the rest of the selection with it
  const dragFrame = useGroupDragFrames({ nodesRef: history.nodesRef, selectedIdsRef });
  // a shape dropped into or out of a group's frame (hooks/useDragAssist):
  // its new group, undone in one step with the move
  const regroup = useCallback((id: string, x: number, y: number, group: string | null) => {
    const node = history.nodesRef.current.find((n) => n.id === id);
    if (!node) return;
    reshapeBlock(id, x, y, serializeShape({ ...parseShape(node.content), group }), true, groupDrag.current?.group);
  }, [history, reshapeBlock]);
  const dragAssist = useDragAssist({ nodesRef: history.nodesRef, selectedIdsRef, scaleRef, regroup });
  // the box around a multi-selection: dragging a corner scales it all
  const toCanvasPoint = useCallback(
    (cx: number, cy: number) => ({ x: (cx - offsetRef.current.x) / scaleRef.current, y: (cy - offsetRef.current.y) / scaleRef.current }),
    [],
  );
  const startGroupResize = useGroupResize({ nodesRef: history.nodesRef, reshapeBlock, resizeText, moveNode, toCanvas: toCanvasPoint });

  // Runs code and adds its output. Same rules as the main canvas
  // (lib/runOutputs): unchanged code whose output is still showing doesn't run
  // again; changed code's output goes beside the previous one. requestRun
  // matches each result to its run by id, so overlapping runs each get their own.
  const runAndPlace = useCallback(
    async (sourceId: string | undefined, code: string, language: string, anchor: { x: number; y: number }) => {
      if (!isRunnable(language)) return;
      if (!canEdit) return;
      const runKey = sourceId ? makeRunKey(sourceId, language, code) : undefined;
      if (runKey) {
        if (pendingRunKeys.current.has(runKey) || isAlreadyShown(outputsRef.current, runKey)) return;
        pendingRunKeys.current.add(runKey);
      }
      try {
        const { output, error } = await requestRun(socket, code, language);
        const outputId = nextId.current++;
        // sized to the block it came from
        const source = sourceId ? history.nodesRef.current.find((n) => n.id === sourceId) : undefined;
        const fontSize = outputFontSize(source?.fontSize);
        setOutputs((prev) => {
          const pos = placeOutput(prev, sourceId, anchor, scaleRef.current);
          return [
            ...prev,
            { id: outputId, ...pos, text: output, isError: error, sourceId, runKey, fontSize },
          ].slice(-MAX_OUTPUTS);
        });
      } finally {
        if (runKey) pendingRunKeys.current.delete(runKey);
      }
    },
    [canEdit, history.nodesRef],
  );

  const handleRunNode = useCallback(async (id: string) => {
    if (!canEdit) return;
    // Latest nodes from the ref, not `nodes`: depending on `nodes` gave this a
    // new identity on every drag update, which re-rendered every block.
    const node = history.nodesRef.current.find((n) => n.id === id);
    if (!node || !node.content.trim() || !socket.id) return;

    const el = document.querySelector(`[data-node-id="${id}"]`) as HTMLElement | null;
    let x = node.x + 220;
    let y = node.y;
    if (el) {
      const rect = el.getBoundingClientRect();
      x = (rect.right + 20 - offsetRef.current.x) / scaleRef.current;
      y = (rect.top - offsetRef.current.y) / scaleRef.current;
    }

    await runAndPlace(id, node.content, node.language ?? "javascript", { x, y });
  }, [canEdit, history, runAndPlace]);

  // Ctrl+Enter runs the selected code, as on the main canvas: the selection
  // last saved from a block (saveSelection), else whatever text is selected.
  useEffect(() => {
    if (!canEdit) return;
    async function handleKeyDown(e: KeyboardEvent) {
      if (!(e.ctrlKey && e.key === "Enter")) return;

      let code = "";
      let x = 200;
      let y = 100;

      if (lastSelection.current) {
        code = lastSelection.current.content;
        const rect = lastSelection.current.el.getBoundingClientRect();
        x = rect.right + 20;
        y = rect.top;
      } else {
        const selection = window.getSelection();
        code = selection?.toString().trim() ?? "";
        const rect = selection && selection.rangeCount > 0 ? selection.getRangeAt(0).getBoundingClientRect() : undefined;
        x = (rect?.right ?? 200) + 20;
        y = rect?.top ?? 100;
      }

      if (!code || !socket.id) return;

      // The block the code came from carries its language as a data attribute
      // (this listener is registered once, so it can't read `nodes` state).
      const sourceEl = lastSelection.current
        ? lastSelection.current.el
        : window.getSelection()?.anchorNode?.parentElement?.closest<HTMLElement>("[data-node-id]");
      const language = sourceEl?.dataset.language ?? "javascript";

      // x/y above are screen coordinates; outputs live in canvas coordinates.
      const anchor = {
        x: (x - offsetRef.current.x) / scaleRef.current,
        y: (y - offsetRef.current.y) / scaleRef.current,
      };
      await runAndPlace(sourceEl?.dataset.nodeId, code, language, anchor);
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [canEdit, runAndPlace]);

  // saveSelection only writes to a ref, so it's always the same function.
  const saveSelection = useCallback((content: string, el: HTMLElement) => {
    lastSelection.current = { content, el };
  }, []);

  const changeLanguage = useCallback((id: string, language: Language) => {
    if (!canEdit) return;
    // Latest nodes from the ref, not `nodes`: depending on `nodes` gave this a
    // new identity on every drag update, which re-rendered every block.
    const node = history.nodesRef.current.find((n) => n.id === id);
    if (!node || !canvasIdRef.current) return;

    // Swap in the new language's starter if the block is empty or still holds
    // another language's untouched starter; never overwrite real code.
    const isUntouched =
      !node.content.trim() || LANGUAGE_OPTIONS.some((l) => l.starter === node.content);
    const content = isUntouched ? (languageOption(language).starter ?? "") : node.content;

    history.record({ kind: "language", id, language: node.language ?? "javascript", content: node.content });
    applyLanguage(id, language, content);
  }, [canEdit, history, applyLanguage]);

  const handleMarkErase = useCallback((id: string) => {
    if (!canEdit) return;
    setPendingErase((prev) => new Set([...prev, id]));
  }, [canEdit]);

  const dismissOutput = useCallback((id: number) => {
    setOutputs((prev) => prev.filter((o) => o.id !== id));
  }, []);

  const moveOutput = useCallback((id: number, x: number, y: number) => {
    setOutputs((prev) => prev.map((o) => (o.id === id ? { ...o, x, y } : o)));
  }, []);

  // Outputs only live on this screen, so a resize is just local state.
  const resizeOutput = useCallback((id: number, width: number | null, fontSize: number | null, x: number, y: number) => {
    setOutputs((prev) => prev.map((o) => (o.id === id ? { ...o, width, fontSize, x, y } : o)));
  }, []);

  function handleMouseMove(e: React.MouseEvent) {
    const x = (e.clientX - offsetRef.current.x) / scaleRef.current;
    const y = (e.clientY - offsetRef.current.y) / scaleRef.current;
    pointer.current = { x, y };
    const id = canvasIdRef.current;
    if (!id) return;
    const now = Date.now();
    if (now - lastCursorEmit.current < 50) return;
    lastCursorEmit.current = now;
    socket.emit("cursor:move", id, { x, y });
  }

  // Saves a shape or arrow the diagram tools made (hooks/useDiagram).
  async function saveNewShape(block: NewBlock) {
    if (!canvasId) return null;
    try {
      const res = await fetchWithTimeout(`/api/canvases/${canvasId}/blocks`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(block),
      });
      const data = await jsonOrThrow(res);
      setNodes((prev) => [...prev, blockToNode(data)]);
      socket.emit("block:created", canvasId, data);
      history.record({ kind: "create", id: String(data.id) });
      return String(data.id);
    } catch (err) {
      showError(saveErrorMessage(err, "Couldn't save that shape — check your connection and try again."));
      return null;
    }
  }

  async function finalizeDrawing(rawPoints: Point[]) {
    if (rawPoints.length < 2 || !canvasId) return;
    const snap = snapShapes ? detectShapeKind(rawPoints) : null;
    // the stroke as drawn stays faded while the clean shape draws itself in
    if (snap) addGhost(rawPoints, diagram.drawStyle);
    // a snapped rectangle or ellipse becomes a real shape: arrows attach to
    // it and it takes a label (a triangle or a line stays a drawing)
    if (snap && (snap.kind === "rect" || snap.kind === "ellipse")) {
      const block = snappedShapeBlock(snap.kind, snap.points, diagram.style);
      const id = block ? await saveNewShape(block) : null;
      // it draws itself in over the faded stroke, like a snapped drawing
      if (id) drawIn(id, "trace");
      return;
    }
    const snapped = snap?.points ?? null;
    const points = snapped ?? rawPoints;
    const minX = Math.min(...points.map((p) => p.x));
    const minY = Math.min(...points.map((p) => p.y));
    const maxX = Math.max(...points.map((p) => p.x));
    const relPoints = points.map((p) => ({ x: p.x - minX, y: p.y - minY }));
    try {
      const res = await fetchWithTimeout(`/api/canvases/${canvasId}/blocks`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          type: "draw",
          content: serializeDrawing(relPoints, diagram.drawStyle),
          x: minX,
          y: minY,
          width: Math.max(maxX - minX, 1),
        }),
      });
      const data = await jsonOrThrow(res);
      if (snapShapes) drawIn(String(data.id), snapped ? "trace" : "brighten");
      setNodes((prev) => [...prev, blockToNode(data)]);
      socket.emit("block:created", canvasId, data);
      history.record({ kind: "create", id: String(data.id) });
    } catch (err) {
      showError(saveErrorMessage(err, "Couldn't save your drawing — check your connection and try again."));
    }
  }

  // The canvas layer is only ever sized to the viewport, then visually
  // shifted with translate/scale to pan and zoom — it never grows, so
  // panning far or zooming out leaves parts of the screen outside its box
  // entirely. A click there lands on the root background instead, so both
  // spots have to count as "empty canvas" or actions silently stop working
  // the moment you're not near the origin.
  function isCanvasBackground(e: React.MouseEvent) {
    return e.target === canvasRef.current || e.target === rootRef.current;
  }

  // Where the pen and the shape tools can start: empty canvas, or on top of
  // a shape, drawing, image or arrow (drawing over them, like on paper).
  // Text and code blocks are editors, so a press there goes to them.
  function isDrawSurface(e: React.MouseEvent) {
    if (isCanvasBackground(e)) return true;
    const block = (e.target as Element).closest?.<HTMLElement>("[data-node-id]");
    return !!block && !block.dataset.language && !!canvasRef.current?.contains(block);
  }

  // the shape or arrow a press landed on, if any: the text tool types in it
  function labelTargetUnder(e: React.MouseEvent) {
    const id = (e.target as Element).closest?.<HTMLElement>("[data-node-id]")?.dataset.nodeId;
    return id && diagram.hasLabel(id) ? id : null;
  }

  function handleDrawPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (diagram.startShape(e, isDrawSurface(e))) return;
    if (!canEdit || modeRef.current !== "draw" || e.button !== 0 || !isDrawSurface(e)) return;
    stroke.start(
      e,
      (cx, cy) => ({ x: (cx - offsetRef.current.x) / scaleRef.current, y: (cy - offsetRef.current.y) / scaleRef.current }),
      finalizeDrawing,
    );
  }

  // Works like Excalidraw's text tool: a click makes a block with the cursor
  // already in it and switches back to select, so the next click elsewhere
  // just finishes typing. Double-clicking empty canvas makes another.
  async function handleCanvasClick(e: React.MouseEvent<HTMLDivElement>) {
    if (!canEdit || !canvasId || modeRef.current !== "text") return;
    // on a shape or an arrow, the text tool types in its label
    const labelled = labelTargetUnder(e);
    if (labelled) {
      setMode("select");
      diagram.editLabel(labelled);
      return;
    }
    if (!isCanvasBackground(e)) return;
    await createTextBlock(e.clientX, e.clientY);
  }

  async function handleCanvasDoubleClick(e: React.MouseEvent<HTMLDivElement>) {
    if (!canEdit || (modeRef.current !== "select" && modeRef.current !== "text")) return;
    if (!isCanvasBackground(e)) return;
    await createTextBlock(e.clientX, e.clientY);
  }

  async function createTextBlock(clientX: number, clientY: number) {
    if (!canvasId) return;
    const x = (clientX - offsetRef.current.x) / scaleRef.current;
    const y = (clientY - offsetRef.current.y) / scaleRef.current;
    // A double-click in text mode is a click (makes a block) followed by a
    // dblclick — don't let that second event make another one on top of it.
    const now = performance.now();
    if (now - lastTextCreate.current < 500) return;
    lastTextCreate.current = now;
    setMode("select");
    const id = await createTextAt(x, y, "");
    // new text takes the color and size picked in the panel
    if (id) diagram.styleNewText(id);
  }

  // Makes a text block at canvas (x, y), with the caret in it, and resolves
  // to its id (null if it couldn't be saved). Also used for text in shapes.
  async function createTextAt(x: number, y: number, content: string) {
    if (!canvasId) return null;
    try {
      const res = await fetchWithTimeout(`/api/canvases/${canvasId}/blocks`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ type: "code", content, x, y, width: 300 }),
      });
      const data = await jsonOrThrow(res);
      // New blocks start as plain text. The create endpoint ignores language,
      // so set it in a follow-up call (the same one the language picker uses).
      // If that fails the block already exists — keep it with its default
      // language rather than losing it behind an error.
      const language = await fetchWithTimeout(`/api/canvases/${canvasId}/blocks/${data.id}/language`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ language: "text" }),
      })
        .then(jsonOrThrow)
        .then(() => "text" as const)
        .catch(() => data.language);
      const block = { ...data, language };
      setFocusNodeId(block.id);
      setNodes((prev) => [...prev, { id: block.id, x: block.x, y: block.y, content: block.content, language: block.language }]);
      socket.emit("block:created", canvasId, block);
      history.record({ kind: "create", id: data.id });
      return String(block.id);
    } catch (err) {
      showError(saveErrorMessage(err, "Couldn't create the block — check your connection and try again."));
      return null;
    }
  }

  if (notFound) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-white dark:bg-[#121212]">
        <p className="text-sm text-gray-400">Canvas not found or is private.</p>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-white dark:bg-[#121212]">
        <p className="text-sm text-gray-400">Loading...</p>
      </div>
    );
  }

  // Cursors and toolbar match the main canvas (App.tsx). View-only visitors
  // are always in hand mode, so they get the grab cursor.
  const eraserSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="${isDark ? '#f5f5f5' : '#374151'}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 20H7L3 16l13-13 4 4-6.5 6.5"/><path d="M6.5 17.5l4-4"/></svg>`;
  const eraserCursor = `url('data:image/svg+xml;base64,${btoa(eraserSvg)}') 4 20, auto`;

  const cursorClass =
    // viewers (always in hand mode) get the same blue dot as everyone else;
    // dragging still pans
    !canEdit
      ? "dot-cursor viewer-cursor"
      : mode === "hand"
      ? "cursor-grab"
      : mode === "draw" || isShapeTool(mode)
        ? "cursor-crosshair"
        : mode === "select" || mode === "text"
          ? "dot-cursor" // blue dot, see index.css
          : "cursor-default"; // erase: overridden by the inline eraser cursor

  return (
    <div
      ref={rootRef}
      // isolate: the background's pattern layers (CanvasBackdrop) sit behind
      // everything in here, above this color
      className={`relative isolate w-screen h-screen overflow-hidden select-none ${cursorClass}`}
      style={{
        backgroundColor: canvasColor(isDark),
        // the pattern layers inherit this, so they scroll with the canvas
        backgroundPosition: `${offset.x}px ${offset.y}px`,
        cursor: mode === "erase" ? eraserCursor : undefined,
        // touch screens: a finger drag draws instead of scrolling the page
        touchAction: mode === "draw" || isShapeTool(mode) ? "none" : undefined,
      }}
      onWheel={handleWheel}
      onMouseMove={handleMouseMove}
      onClick={handleCanvasClick}
      onDoubleClick={handleCanvasDoubleClick}
      onMouseDown={handlePanStart}
      onPointerDown={handleDrawPointerDown}
    >
      {/* the dots or grid, fading when they change */}
      <CanvasBackdrop background={background} isDark={isDark} scale={scale} />

      {/* top-left: the same FREE-FORM branding as the host's canvas, and its
          only link — your canvases if you're logged in, otherwise sign up
          (coming back to this exact link, incl. ?edit=true). Like Excalidraw,
          nothing labels the canvas as shared or view-only: the toolbar (or
          its absence) already shows whether you can edit. */}
      <div className="absolute top-4 left-4 z-20">
        <button
          onClick={() =>
            username
              ? navigate("/dashboard")
              : navigate("/login", { state: { mode: "register", redirect: location.pathname + location.search } })
          }
          title={username ? "Go to your canvases" : "Sign up or log in to make your own canvases"}
          className="text-xs font-semibold tracking-widest uppercase text-gray-500 dark:text-gray-300 hover:text-gray-800 dark:hover:text-white transition-colors"
        >
          free-form
        </button>
      </div>

      {/* transient error toast */}
      {errorToast && (
        <div
          className={`absolute bottom-16 left-1/2 -translate-x-1/2 z-30 text-xs px-3 py-2 rounded-lg shadow-sm border ${
            isDark ? "bg-[#2B1520] border-[#FF3B6B]/40 text-[#FF3B6B]" : "bg-[#FFEEF2] border-[#FF3B6B]/30 text-[#FF3B6B]"
          }`}
        >
          {errorToast}
        </div>
      )}

      <EraserTrail active={mode === "erase"} isDark={isDark} />

      {/* mode toolbar + run hint — only in edit mode */}
      {canEdit && (
        <CanvasToolbar
          activeTool={diagram.labelEditId !== null ? "text" : activeTool}
          onSelect={setMode}
          toolLocked={diagram.toolLocked}
          onToggleLock={diagram.toggleToolLock}
        />
      )}

      {diagram.panelVisible && (
        <PropertiesPanel
          className="absolute left-4 top-20 z-20"
          value={diagram.panelStyle}
          onChange={diagram.changeStyle}
          title={diagram.panelTitle}
          sections={diagram.panelSections}
          snap={mode === "draw" ? { on: snapShapes, onToggle: () => setSnapShapes((v) => !v) } : undefined}
          isDark={isDark}
        />
      )}

      {/* top-right */}
      <div className="absolute top-3 right-4 z-20 flex items-center gap-2">
        {canEdit && (
          <button
            onClick={() =>
              window.dispatchEvent(new KeyboardEvent("keydown", { ctrlKey: true, key: "Enter", bubbles: true }))
            }
            title="Run selected code"
            className="w-8 h-8 flex items-center justify-center rounded shadow-[0_2px_8px_rgba(0,0,0,0.12)] dark:shadow-[0_2px_10px_rgba(0,0,0,0.6)] transition-colors bg-white text-gray-400 hover:text-gray-700 dark:bg-[#232329] dark:text-[#9b9ba8] dark:hover:text-[#f5f5f5]"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
              <polygon points="5,3 19,12 5,21" />
            </svg>
          </button>
        )}
        {/* pass the canvas on: the same links the owner shares (this one is
            already public). Someone who can only view gets only the view link. */}
        {shareId && (
          <ShareDrawer
            shareId={shareId}
            canvasId={undefined}
            onMakePublic={async () => shareId}
            canShareEdit={canEdit}
            isDark={isDark}
          >
            <button
              title="Share canvas"
              onMouseEnter={() => shareIcon.current?.startAnimation()}
              onMouseLeave={() => shareIcon.current?.stopAnimation()}
              className="h-8 flex items-center justify-center rounded shadow-[0_2px_8px_rgba(0,0,0,0.12)] dark:shadow-[0_2px_10px_rgba(0,0,0,0.6)] transition-colors px-2 text-xs bg-white text-gray-400 hover:text-gray-700 dark:bg-[#232329] dark:text-[#9b9ba8] dark:hover:text-[#f5f5f5]"
            >
              <LinkIcon ref={shareIcon} size={14} />
            </button>
          </ShareDrawer>
        )}
        <BackgroundPicker
          value={background}
          onChange={setBackground}
          className="bg-white shadow-[0_2px_8px_rgba(0,0,0,0.12)] dark:bg-[#232329] dark:shadow-[0_2px_10px_rgba(0,0,0,0.6)]"
        />
        <ThemeToggleButton />
      </div>

      {/* who's here, under the theme toggle */}
      <div className="absolute top-[60px] right-4 z-20">
        <PresenceMenu
          people={people.map((p) => ({ ...p, color: getCursorColor(p.userId) }))}
          myId={socket.id}
          isDark={isDark}
        />
      </div>

      {/* canvas */}
      <div
        ref={canvasRef}
        className="w-full h-full"
        // several selected: only the box around them has handles (index.css)
        data-multi-select={selectedIds.length >= 2 || undefined}
        style={{
          transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})`,
          transformOrigin: "0 0",
          // for outlines and handles that keep their size on screen (screenPx)
          ["--inv-zoom" as string]: 1 / scale,
        }}
      >
        {canEdit && selectedIds.length >= 2 && mode === "select" && (
          <SelectionBox
            ids={selectedIds}
            scale={scale}
            toCanvas={toCanvasPoint}
            onResizeStart={startGroupResize}
            move={{ positionOf: (id) => history.nodesRef.current.find((n) => n.id === id), onMove: moveSelection, onDragFrame: dragFrame }}
          />
        )}
        {canEdit && nodes.length === 0 && mode === "text" && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <p className="text-gray-300 text-sm font-mono select-none">
              click anywhere to start
            </p>
          </div>
        )}

        {diagram.draft && <ShapeDraftPreview draft={diagram.draft} style={diagram.style} isDark={isDark} />}

        {/* isolate: the blocks' z-indexes only order them among each other,
            so snap ghosts, strokes, outputs and cursors still draw on top */}
        <div className="isolate">
          {nodes.map((node) =>
            node.type === "image" ? (
              <ImageNode
                key={node.id}
                id={node.id}
                x={node.x}
                y={node.y}
                width={node.width ?? 300}
                src={node.content}
                link={node.link}
                onMove={moveSelection}
                onDragFrame={dragFrame}
                onMarkErase={handleMarkErase}
                pendingErase={pendingErase.has(node.id)}
                selected={selectedIds.includes(node.id)}
                mode={mode}
                isMouseDown={isMouseDown}
                isDark={isDark}
                zIndex={stackOrder.get(node.id) ?? 0}
              />
            ) : node.type === "draw" ? (
              <DrawingNode
                key={node.id}
                id={node.id}
                x={node.x}
                y={node.y}
                points={node.points ?? []}
                drawStyle={diagram.drawStyles.get(node.id) ?? DEFAULT_DRAW_STYLE}
                onMove={moveSelection}
                onDragFrame={dragFrame}
                onMarkErase={handleMarkErase}
                onResize={canEdit ? resizeDrawing : undefined}
                drawIn={drawingIn.get(node.id)}
                link={node.link}
                pendingErase={pendingErase.has(node.id)}
                selected={selectedIds.includes(node.id)}
                mode={mode}
                isMouseDown={isMouseDown}
                isDark={isDark}
                zIndex={stackOrder.get(node.id) ?? 0}
              />
            ) : node.type === "shape" ? (
              <ShapeNode
                key={node.id}
                drawIn={drawingIn.get(node.id)}
                id={node.id}
                x={node.x}
                y={node.y}
                content={node.content}
                onMove={moveSelection}
                onDragFrame={dragFrame}
                dragAssist={dragAssist}
                onMarkErase={handleMarkErase}
                onReshape={canEdit ? reshapeBlock : undefined}
                editing={diagram.labelEditId === node.id}
                onEditLabel={canEdit ? diagram.editShapeLabel : undefined}
                onLabelDone={diagram.endLabelEdit}
                bindHighlight={diagram.bindTargetId === node.id}
                link={node.link}
                pendingErase={pendingErase.has(node.id)}
                selected={selectedIds.includes(node.id)}
                mode={mode}
                isMouseDown={isMouseDown}
                isDark={isDark}
                // shapes stay below every other block (still ordered among
                // themselves), so text sitting in one can always be grabbed
                zIndex={(stackOrder.get(node.id) ?? 0) - nodes.length}
              />
            ) : node.type === "arrow" ? (
              <ArrowNode
                key={node.id}
                id={node.id}
                x={node.x}
                y={node.y}
                arrow={diagram.arrows.get(node.id) ?? parseArrow(node.content)}
                onMove={moveSelection}
                onDragFrame={dragFrame}
                onMarkErase={handleMarkErase}
                onReshape={canEdit ? reshapeBlock : undefined}
                editing={diagram.labelEditId === node.id}
                onEditingChange={diagram.setLabelEditing}
                onBindTarget={diagram.setBindTargetId}
                isShape={diagram.isBindableId}
                bindBoxOf={diagram.bindBoxOf}
                link={node.link}
                pendingErase={pendingErase.has(node.id)}
                selected={selectedIds.includes(node.id)}
                mode={mode}
                isMouseDown={isMouseDown}
                isDark={isDark}
                zIndex={stackOrder.get(node.id) ?? 0}
              />
            ) : (
              <FloatingNode
                key={node.id}
                id={node.id}
                x={node.x}
                y={node.y}
                content={node.content}
                language={node.language ?? "javascript"}
                color={node.color}
                onChange={updateNode}
                onLanguageChange={canEdit ? changeLanguage : undefined}
                onMove={moveSelection}
                onDragFrame={dragFrame}
                onMarkErase={handleMarkErase}
                pendingErase={pendingErase.has(node.id)}
                onRun={handleRunNode}
                autoFocus={node.id === focusNodeId}
                wrapWidth={node.wrapWidth ?? undefined}
                fontSize={node.fontSize ?? undefined}
                // viewers can't resize
                onResize={canEdit ? resizeText : undefined}
                selected={selectedIds.includes(node.id)}
                onEditingChange={handleTextEditing}
                onSaveSelection={canEdit ? saveSelection : undefined}
                link={node.link}
                mode={mode}
                isMouseDown={isMouseDown}
                isDark={isDark}
                zIndex={stackOrder.get(node.id) ?? 0}
              />
            ),
          )}
        </div>

        <SnapGhosts ghosts={snapGhosts} isDark={isDark} />
        <AlignmentGuides />

        {stroke.drawing && (
          <svg className="absolute inset-0 pointer-events-none" style={{ overflow: "visible" }}>
            {/* d is filled in by useFreehandStroke, once per frame */}
            <path
              ref={stroke.pathRef}
              // faded until it's done when snapping is on; it comes to life on release
              opacity={(snapShapes ? SNAP_FADED_OPACITY : 1) * (diagram.drawStyle.opacity / 100)}
              fill="none"
              {...drawStrokeProps(diagram.drawStyle, isDark)}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        )}

        {outputs.map((out) => (
          <OutputBubble
            key={out.id}
            id={out.id}
            x={out.x}
            y={out.y}
            text={out.text}
            isError={out.isError}
            width={out.width}
            fontSize={out.fontSize}
            onDelete={dismissOutput}
            onMove={moveOutput}
            onResize={resizeOutput}
            mode={mode}
            isMouseDown={isMouseDown}
            isDark={isDark}
          />
        ))}

        <RemoteCursors cursors={remoteCursors} mySocketId={socket.id} />
      </div>

      {contextMenu && <CanvasContextMenu {...contextMenu} isDark={isDark} />}

      {deleteAllPrompt && (
        <ConfirmDialog
          title="Delete everything?"
          message={`This removes ${deleteAllPrompt.count === 1 ? "the only item" : `all ${deleteAllPrompt.count} items`} on the canvas, and any run output. Everyone on this canvas will see it cleared. You can undo with Ctrl+Z.`}
          confirmLabel="Delete all"
          onConfirm={deleteAllPrompt.onConfirm}
          onCancel={deleteAllPrompt.onCancel}
        />
      )}

      {/* selection box while dragging on empty canvas */}
      {marquee && (
        <div
          className="fixed pointer-events-none z-30 border border-[#4fb4f2] bg-[#4fb4f2]/10"
          style={{
            left: Math.min(marquee.x0, marquee.x1),
            top: Math.min(marquee.y0, marquee.y1),
            width: Math.abs(marquee.x1 - marquee.x0),
            height: Math.abs(marquee.y1 - marquee.y0),
          }}
        />
      )}

      <ScrollToContent
        nodeCount={nodes.length}
        offset={offset}
        scale={scale}
        lastTouchedId={history.lastTouchedId}
        onPan={setOffset}
        isDark={isDark}
      />

      {/* zoom controls */}
      <div
        className={`absolute bottom-4 left-1/2 -translate-x-1/2 z-10 flex items-center gap-2 rounded-lg shadow-[0_2px_8px_rgba(0,0,0,0.12)] dark:shadow-[0_2px_10px_rgba(0,0,0,0.6)] px-2 py-1 ${
          isDark ? "bg-[#232329]" : "bg-white"
        }`}
      >
        <button
          className={`text-sm font-mono w-6 h-6 flex items-center justify-center transition-colors ${isDark ? "text-[#9b9ba8] hover:text-[#f5f5f5]" : "text-gray-400 hover:text-gray-700"}`}
          onClick={zoomOut}
        >
          −
        </button>
        <span className={`text-xs font-mono w-10 text-center ${isDark ? "text-[#9b9ba8]" : "text-gray-400"}`}>
          {Math.round(scale * 100)}%
        </span>
        <button
          className={`text-sm font-mono w-6 h-6 flex items-center justify-center transition-colors ${isDark ? "text-[#9b9ba8] hover:text-[#f5f5f5]" : "text-gray-400 hover:text-gray-700"}`}
          onClick={zoomIn}
        >
          +
        </button>
      </div>
    </div>
  );
}
