import { useCallback } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import type { BackgroundState } from "@/lib/navigation";

/** Returns to the page under the drawer (or `fallback` when the drawer URL was opened directly). */
export function useCloseDrawer(fallback: string): () => void {
  const navigate = useNavigate();
  const location = useLocation();
  return useCallback(() => {
    const bg = (location.state as BackgroundState | null)?.backgroundLocation;
    if (bg) navigate(bg.pathname + bg.search, { replace: true });
    else navigate(fallback, { replace: true });
  }, [navigate, location.state, fallback]);
}
