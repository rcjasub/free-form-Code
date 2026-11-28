import { useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import { Eye, Pencil, X } from "lucide-react";
import { CopiedIcon } from "./ui/animated-state-icons";
import { saveErrorMessage } from "../lib/saveErrors";

interface ShareDrawerProps {
  shareId: string | null;
  canvasId: string | undefined;
  onMakePublic: () => Promise<string | null>;
  // Set for a canvas that only lives in this browser: others can't open it,
  // so instead of links this offers to move it to the server first.
  onMoveOnline?: () => Promise<void>;
  isDark: boolean;
  // false for someone who can only view (a collaborator on a view link): they
  // pass the canvas on as it was shared with them, not with more access
  canShareEdit?: boolean;
  children: React.ReactNode;
}

export default function ShareDrawer({ onMakePublic, onMoveOnline, isDark, canShareEdit = true, children }: ShareDrawerProps) {
  const [open, setOpen] = useState(false);
  const [copiedView, setCopiedView] = useState(false);
  const [copiedEdit, setCopiedEdit] = useState(false);
  const [moving, setMoving] = useState(false);
  const [moveError, setMoveError] = useState("");

  async function moveOnline() {
    if (!onMoveOnline || moving) return;
    setMoving(true);
    setMoveError("");
    try {
      // the page moves to the uploaded canvas, where sharing works as usual
      await onMoveOnline();
    } catch (err) {
      setMoveError(saveErrorMessage(err, "Couldn't move the canvas online. Check your connection and try again."));
    } finally {
      setMoving(false);
    }
  }

  async function copyLink(mode: "view" | "edit") {
    const latestShareId = await onMakePublic();
    if (!latestShareId) return;
    const base = `${window.location.origin}/canvas/share/${latestShareId}`;
    const url = mode === "edit" ? `${base}?edit=true` : base;
    if (navigator.clipboard) {
      navigator.clipboard.writeText(url);
    } else {
      const el = document.createElement("textarea");
      el.value = url;
      document.body.appendChild(el);
      el.select();
      document.execCommand("copy");
      document.body.removeChild(el);
    }
    if (mode === "view") {
      setCopiedView(true);
      setTimeout(() => setCopiedView(false), 2000);
    } else {
      setCopiedEdit(true);
      setTimeout(() => setCopiedEdit(false), 2000);
    }
  }

  const optionClass = `flex items-center justify-between w-full px-4 py-3 rounded-xl transition-colors cursor-pointer ${
    isDark
      ? "bg-[#1a1a22] hover:bg-[#2c2c36]"
      : "bg-gray-50 hover:bg-gray-100"
  }`;

  return (
    <>
      <div onClick={() => setOpen(true)}>{children}</div>

      <AnimatePresence>
        {open && (
          <>
            {/* backdrop */}
            <motion.div
              className="fixed inset-0 z-40 bg-black/30 backdrop-blur-sm"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setOpen(false)}
            />

            {/* modal */}
            <motion.div
              className={`fixed z-50 left-1/2 top-1/2 w-full max-w-sm rounded-2xl shadow-xl p-6 ${
                isDark
                  ? "bg-[#232329]"
                  : "bg-white"
              }`}
              initial={{ opacity: 0, scale: 0.95, x: "-50%", y: "-50%" }}
              animate={{ opacity: 1, scale: 1, x: "-50%", y: "-50%" }}
              exit={{ opacity: 0, scale: 0.95, x: "-50%", y: "-50%" }}
              transition={{ type: "spring", stiffness: 300, damping: 25 }}
            >
              {/* header */}
              <div className="flex items-center justify-between mb-1">
                <h2 className={`text-sm font-semibold ${isDark ? "text-white" : "text-gray-900"}`}>
                  Share canvas
                </h2>
                <button
                  onClick={() => setOpen(false)}
                  className={`p-1 rounded-lg transition-colors ${isDark ? "text-[#9b9ba8] hover:text-white" : "text-gray-400 hover:text-gray-700"}`}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              {onMoveOnline ? (
                <>
                  <p className={`text-xs mb-4 ${isDark ? "text-[#9b9ba8]" : "text-gray-400"}`}>
                    This canvas is saved only in your browser, so nobody else can open it. To share it, move it
                    online first. It's then saved on the server instead of here.
                  </p>
                  <p className={`text-xs mb-4 ${isDark ? "text-[#9b9ba8]" : "text-gray-400"}`}>
                    Images stay in your browser: you'll still see them, but the people you share with won't
                    until you sign up.
                  </p>
                  <button
                    onClick={moveOnline}
                    disabled={moving}
                    className="w-full py-2 text-sm font-medium rounded-lg bg-white text-gray-900 border border-gray-200 dark:border-transparent hover:opacity-90 transition-opacity disabled:opacity-60"
                  >
                    {moving ? "Moving…" : "Move online"}
                  </button>
                  {moveError && <p className="text-xs text-[#FF3B6B] mt-2">{moveError}</p>}
                </>
              ) : (
              <>
              <p className={`text-xs mb-4 ${isDark ? "text-[#9b9ba8]" : "text-gray-400"}`}>
                Choose how others can access this canvas
              </p>

              <div className="flex flex-col gap-3">
                {/* view only */}
                <button className={optionClass} onClick={() => copyLink("view")}>
                  <div className="flex items-center gap-3">
                    <div className={`p-2 rounded-lg ${isDark ? "bg-[#2e2e3a]" : "bg-gray-100"}`}>
                      <Eye className={`w-4 h-4 ${isDark ? "text-[#9b9ba8]" : "text-gray-500"}`} />
                    </div>
                    <div className="text-left">
                      <p className={`text-sm font-medium ${isDark ? "text-white" : "text-gray-900"}`}>View only</p>
                      <p className={`text-xs ${isDark ? "text-[#9b9ba8]" : "text-gray-400"}`}>Anyone with the link can view</p>
                    </div>
                  </div>
                  <span
                    className={`flex items-center gap-1 text-xs ${
                      copiedView ? "font-medium text-green-500" : isDark ? "text-[#9b9ba8]" : "text-gray-400"
                    }`}
                  >
                    <CopiedIcon size={18} active={copiedView} /> {copiedView ? "Copied" : "Copy"}
                  </span>
                </button>

                {/* can edit */}
                {canShareEdit && (
                <button className={optionClass} onClick={() => copyLink("edit")}>
                  <div className="flex items-center gap-3">
                    <div className={`p-2 rounded-lg ${isDark ? "bg-[#2e2e3a]" : "bg-gray-100"}`}>
                      <Pencil className={`w-4 h-4 ${isDark ? "text-[#9b9ba8]" : "text-gray-500"}`} />
                    </div>
                    <div className="text-left">
                      <p className={`text-sm font-medium ${isDark ? "text-white" : "text-gray-900"}`}>Can edit</p>
                      <p className={`text-xs ${isDark ? "text-[#9b9ba8]" : "text-gray-400"}`}>Anyone with the link can edit</p>
                    </div>
                  </div>
                  <span
                    className={`flex items-center gap-1 text-xs ${
                      copiedEdit ? "font-medium text-green-500" : isDark ? "text-[#9b9ba8]" : "text-gray-400"
                    }`}
                  >
                    <CopiedIcon size={18} active={copiedEdit} /> {copiedEdit ? "Copied" : "Copy"}
                  </span>
                </button>
                )}
              </div>
              </>
              )}
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </>
  );
}
