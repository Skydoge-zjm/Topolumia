declare global {
  interface Window {
    topolumiaDesktop?: {
      selectDirectory(directory?: string): Promise<string | null>;
      hideWindow(): void;
    };
  }
}

export const desktop = window.topolumiaDesktop;
