import { desktop } from "./desktop";

const desktopPreferences = new Map<string, string>();

export async function loadDesktopPreferences() {
  if (!desktop) return;
  try {
    const preferences = await desktop.getPreferences();
    for (const [key, value] of Object.entries(preferences)) desktopPreferences.set(key, value);
  } catch (error) {
    console.error("Could not load desktop preferences:", error);
  }
}

export const uiPreferences = {
  getItem(key: string) {
    return desktop ? desktopPreferences.get(key) ?? null : localStorage.getItem(key);
  },
  setItem(key: string, value: string) {
    if (!desktop) {
      localStorage.setItem(key, value);
      return;
    }
    desktopPreferences.set(key, value);
    void desktop.setPreference(key, value).catch(console.error);
  },
  removeItem(key: string) {
    if (!desktop) {
      localStorage.removeItem(key);
      return;
    }
    desktopPreferences.delete(key);
    void desktop.setPreference(key, null).catch(console.error);
  },
};
