import { ChevronDown, Monitor } from "lucide-react";
import { desktop } from "@/shared/lib/desktop";

export function DesktopToolbar({ en, loading, disconnected }: { en: boolean; loading: boolean; disconnected: boolean }) {
  return (
    <>
      <span className="desktop-status" role="status">
        <Monitor size={15} aria-hidden />
        {disconnected
          ? en ? "Disconnected" : "连接中断"
          : loading
            ? en ? "Connecting" : "正在连接"
            : en ? "Local service" : "本机服务"}
      </span>
      <button
        className="desktop-tray-button"
        type="button"
        title={en ? "Hide to tray" : "隐藏到托盘"}
        aria-label={en ? "Hide to tray" : "隐藏到托盘"}
        onClick={() => desktop?.hideWindow()}
      >
        <ChevronDown size={16} aria-hidden />
      </button>
    </>
  );
}
