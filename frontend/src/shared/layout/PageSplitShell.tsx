import type { ReactNode } from "react";

export function PageSplitShell({ sidebar, children }: { sidebar?: ReactNode; children: ReactNode }) {
  return (
    <div className="wb-split">
      {sidebar}
      <div className="wb-pane wb-canvas">{children}</div>
    </div>
  );
}

export function PageBar({ left, right, className }: { left: ReactNode; right?: ReactNode; className?: string }) {
  return (
    <header className={className ? `wb-page-bar ${className}` : "wb-page-bar"}>
      <div className="wb-page-bar-left">{left}</div>
      {right && <div className="wb-page-bar-right">{right}</div>}
    </header>
  );
}
