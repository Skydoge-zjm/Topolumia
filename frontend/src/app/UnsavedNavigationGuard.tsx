import { useEffect } from "react";
import { useBlocker } from "react-router-dom";
import { confirmUnsavedChanges, hasNavigationUnsavedChanges } from "@/shared/ui/useUnsavedChanges";

export function UnsavedNavigationGuard() {
  const blocker = useBlocker(({ currentLocation, nextLocation }) =>
    hasNavigationUnsavedChanges() && (
      currentLocation.pathname !== nextLocation.pathname
      || currentLocation.search !== nextLocation.search
      || currentLocation.hash !== nextLocation.hash
    ),
  );
  useEffect(() => {
    if (blocker.state !== "blocked") return;
    const attempt = new AbortController();
    void confirmUnsavedChanges(attempt.signal).then(accepted => {
      if (attempt.signal.aborted) return;
      if (accepted) blocker.proceed();
      else blocker.reset();
    });
    return () => attempt.abort();
  }, [blocker]);

  return null;
}
