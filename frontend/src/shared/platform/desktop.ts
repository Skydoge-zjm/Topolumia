type DirectorySelection =
  | { action: "browse" }
  | { action: "cancelled" }
  | { action: "selected"; directory: string };

declare global {
  interface Window {
    topolumiaDesktop?: {
      selectServiceDirectory(directory: string): Promise<DirectorySelection>;
      hideWindow(): void;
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
