type DirectorySelection =
  | { action: "browse" }
  | { action: "cancelled" }
  | { action: "selected"; directory: string };

export type Appearance = "system" | "light" | "dark";

type LoginCredentials = { username: string; password: string };

declare global {
  interface Window {
    topolumiaDesktop?: {
      selectServiceDirectory(directory: string): Promise<DirectorySelection>;
      getAppearance(): Promise<Appearance>;
      setAppearance(theme: Appearance): Promise<void>;
      getPreferences(): Promise<Record<string, string>>;
      setPreference(key: string, value: string | null): Promise<void>;
      getRememberedLogin(): Promise<{ available: boolean; credentials?: LoginCredentials }>;
      setRememberedLogin(credentials: LoginCredentials | null): Promise<void>;
      onAppearanceChanged(listener: (theme: Appearance) => void): () => void;
    };
  }
}

export const desktop = window.topolumiaDesktop;

export async function selectWorkspaceDirectory(host: "service" | "ssh", directory: string): Promise<DirectorySelection> {
  if (host === "service" && desktop) {
    return desktop.selectServiceDirectory(directory);
  }
  return { action: "browse" };
}
