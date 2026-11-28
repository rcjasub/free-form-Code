import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { getMe } from "@/API/auth";
import { getMyCanvases } from "@/API/canvas";
import { LOCAL_CANVAS_ID } from "@/lib/localCanvas";

// The first page: straight onto a canvas, no sign-in in the way. Someone
// signed in goes to their canvases; everyone else gets the guest canvas kept
// in this browser (lib/localCanvas). Logging in is at /login.
export default function Landing() {
  const navigate = useNavigate();

  useEffect(() => {
    let cancelled = false;
    (async () => {
      let to = `/canvas/${LOCAL_CANVAS_ID}`;
      try {
        const me = await getMe();
        if (me && !me.isGuest) to = "/dashboard";
        // a guest from before canvases lived in the browser: their server canvas
        else if (me?.isGuest) {
          const { data } = await getMyCanvases();
          if (data[0]) to = `/canvas/${data[0].id}`;
        }
      } catch {
        // can't reach the server: the browser canvas works without it
      }
      if (!cancelled) navigate(to, { replace: true });
    })();
    return () => {
      cancelled = true;
    };
  }, [navigate]);

  // the canvas's own background while it decides, so there's no flash
  return <div className="min-h-screen bg-white dark:bg-[#121212]" />;
}
