import { useEffect, useState } from "react";
import { useUiStore } from "@/shared/state/ui";
import { confirmDiscard } from "./confirm";

const dirtyEditors = new Set<symbol>();
const navigationEditors = new Set<symbol>();

export function hasNavigationUnsavedChanges() {
  return navigationEditors.size > 0;
}

export function confirmUnsavedChanges(signal?: AbortSignal) {
  return hasNavigationUnsavedChanges()
    ? confirmDiscard(useUiStore.getState().locale === "en", undefined, signal)
    : Promise.resolve(true);
}

function guardUnload(event: BeforeUnloadEvent) {
  event.preventDefault();
  event.returnValue = "";
}

function unregister(editor: symbol) {
  dirtyEditors.delete(editor);
  navigationEditors.delete(editor);
  if (!dirtyEditors.size) window.removeEventListener("beforeunload", guardUnload);
}

export function useUnsavedChanges(dirty: boolean, { guardNavigation = true } = {}) {
  const [editor] = useState(() => Symbol());
  useEffect(() => {
    if (!dirty) return;
    if (!dirtyEditors.size) window.addEventListener("beforeunload", guardUnload);
    dirtyEditors.add(editor);
    if (guardNavigation) navigationEditors.add(editor);
    return () => unregister(editor);
  }, [dirty, editor, guardNavigation]);
  // Save and confirmed discard can navigate synchronously before React commits the new state.
  return () => unregister(editor);
}
