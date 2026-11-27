import { desktop, type Appearance } from "./desktop";

const themeKey = "topolumia-appearance";

export function browserAppearance(): Appearance {
  const saved = window.localStorage.getItem(themeKey);
  return saved === "light" || saved === "dark" ? saved : "system";
}

function applyAppearance(theme: Appearance, system: MediaQueryList) {
  document.documentElement.toggleAttribute(
    "data-dark",
    theme === "dark" || (theme === "system" && system.matches),
  );
}

export function initializeAppearance() {
  const system = window.matchMedia("(prefers-color-scheme: dark)");
  let desktopPreference: Appearance = "system";
  const refresh = () => applyAppearance(desktop ? desktopPreference : browserAppearance(), system);
  refresh();
  system.addEventListener("change", refresh);
  if (desktop) {
    const applyDesktopPreference = (theme: Appearance) => {
      desktopPreference = theme;
      refresh();
    };
    desktop.onAppearanceChanged(applyDesktopPreference);
    void desktop.getAppearance().then(applyDesktopPreference).catch(console.error);
  }
  window.addEventListener("storage", (event) => {
    if (!desktop && event.key === themeKey) refresh();
  });
}

export function saveBrowserAppearance(theme: Appearance) {
  window.localStorage.setItem(themeKey, theme);
  applyAppearance(theme, window.matchMedia("(prefers-color-scheme: dark)"));
}
