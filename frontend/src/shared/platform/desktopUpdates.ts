import { useSyncExternalStore } from "react";
import { desktop, type DesktopUpdateState } from "./desktop";

let snapshot: DesktopUpdateState | undefined;
let stop: (() => void) | undefined;
const listeners = new Set<() => void>();

function publish(state: DesktopUpdateState) {
  snapshot = state;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const api = desktop?.updates;
  if (api && !stop) {
    let current = true;
    let hasEvent = false;
    const unsubscribe = api.onStateChanged((state) => {
      hasEvent = true;
      publish(state);
    });
    void api.getState().then((state) => {
      if (current && !hasEvent) publish(state);
    }).catch(() => {});
    stop = () => { current = false; unsubscribe(); };
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size) return;
    stop?.();
    stop = undefined;
  };
}

export function useDesktopUpdates() {
  return useSyncExternalStore(subscribe, () => snapshot);
}
