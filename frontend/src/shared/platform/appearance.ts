import { useSyncExternalStore } from "react";
import { desktop, type Appearance } from "./desktop";

const themeKey = "topolumia-appearance";
let appearanceFrame = 0;
let appearance: Appearance | undefined;
let system: MediaQueryList | undefined;
const listeners = new Set<() => void>();

function browserAppearance(): Appearance {
  const saved = window.localStorage.getItem(themeKey);
  return saved === "light" || saved === "dark" ? saved : "system";
}

function applyAppearance(theme: Appearance, system: MediaQueryList) {
  const root = document.documentElement;
  const dark = theme === "dark" || (theme === "system" && system.matches);
  if (root.hasAttribute("data-dark") === dark) return;

  // Repaint text and surfaces together before restoring hover and focus transitions.
  root.setAttribute("data-appearance-changing", "");
  root.toggleAttribute("data-dark", dark);
  cancelAnimationFrame(appearanceFrame);
  appearanceFrame = requestAnimationFrame(() => {
    appearanceFrame = requestAnimationFrame(() => {
      root.removeAttribute("data-appearance-changing");
    });
  });
}

function refresh() {
  if (system) applyAppearance(appearance ?? "system", system);
}

function updateAppearance(theme: Appearance) {
  appearance = theme;
  refresh();
  for (const listener of listeners) listener();
}

export function initializeAppearance() {
  if (system) return;
  system = window.matchMedia("(prefers-color-scheme: dark)");
  system.addEventListener("change", refresh);
  if (desktop) {
    refresh();
    desktop.onAppearanceChanged(updateAppearance);
    void desktop.getAppearance().then((theme) => {
      if (appearance === undefined) updateAppearance(theme);
    }).catch((error) => {
      console.error(error);
      if (appearance === undefined) updateAppearance("system");
    });
  } else {
    updateAppearance(browserAppearance());
    window.addEventListener("storage", (event) => {
      if (event.key === themeKey || event.key === null) updateAppearance(browserAppearance());
    });
  }
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  initializeAppearance();
  return () => { listeners.delete(listener); };
};
const getAppearance = () => appearance;

export function useAppearance() {
  return useSyncExternalStore(subscribe, getAppearance);
}

export async function setAppearance(theme: Appearance) {
  if (desktop) return desktop.setAppearance(theme);
  window.localStorage.setItem(themeKey, theme);
  updateAppearance(theme);
}
