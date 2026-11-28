import { create } from "zustand";
import { loadDesktopPreferences, uiPreferences } from "@/shared/platform/preferences";

interface UiState {
  locale: "zh" | "en";
  sidebarCollapsed: boolean;
  sessionRailCollapsed: boolean;
  agentFocus: boolean;
  setLocale: (locale: "zh" | "en") => void;
  toggleSidebar: () => void;
  toggleSessionRail: () => void;
  toggleAgentFocus: () => void;
}

function readUiPreferences() {
  const locale: UiState["locale"] = uiPreferences.getItem("topolumia-locale") === "en" ? "en" : "zh";
  return {
    locale,
    sidebarCollapsed: uiPreferences.getItem("topolumia-sidebar-collapsed") === "true",
    sessionRailCollapsed: uiPreferences.getItem("topolumia-session-collapsed") === "true",
    agentFocus: uiPreferences.getItem("topolumia-agent-focus") === "true",
  };
}

export async function restoreDesktopUiPreferences() {
  await loadDesktopPreferences();
  useUiStore.setState(readUiPreferences());
}

export const useUiStore = create<UiState>((set) => ({
  ...readUiPreferences(),
  setLocale: (locale) => {
    uiPreferences.setItem("topolumia-locale", locale);
    set({ locale });
  },
  toggleSidebar: () =>
    set((state) => {
      uiPreferences.setItem(
        "topolumia-sidebar-collapsed",
        String(!state.sidebarCollapsed),
      );
      return { sidebarCollapsed: !state.sidebarCollapsed };
    }),
  toggleSessionRail: () =>
    set((state) => {
      uiPreferences.setItem(
        "topolumia-session-collapsed",
        String(!state.sessionRailCollapsed),
      );
      return { sessionRailCollapsed: !state.sessionRailCollapsed };
    }),
  toggleAgentFocus: () =>
    set((state) => {
      uiPreferences.setItem(
        "topolumia-agent-focus",
        String(!state.agentFocus),
      );
      return { agentFocus: !state.agentFocus };
    }),
}));
