import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { copyText } from "@/shared/lib/copyText";
import styles from "./SettingsPrimitives.module.css";

export function SettingsPath({ path }: { path: string }) {
  const characters = Array.from(path);
  const split = Math.max(0, characters.length - 25);
  return (
    <code className={styles.path} title={path} translate="no">
      {split > 0 && <span>{characters.slice(0, split).join("")}</span>}
      <span>{characters.slice(split).join("")}</span>
    </code>
  );
}

export function CopySettingsPath({ path, label, en }: { path: string; label: string; en: boolean }) {
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");
  const feedback = status === "copied" ? (en ? "Copied" : "已复制") : (en ? "Copy failed" : "复制失败");
  return (
    <>
      <button
        type="button"
        className={`button ${styles.copy}`}
        aria-label={label}
        title={status === "idle" ? label : feedback}
        onClick={() => void copyText(path).then(() => setStatus("copied"), () => setStatus("failed"))}
      >
        {status === "copied" ? <Check size={15} aria-hidden /> : <Copy size={15} aria-hidden />}
      </button>
      {status !== "idle" && <span role="status" className={status === "failed" ? styles.detail : "visually-hidden"}>{feedback}</span>}
    </>
  );
}
