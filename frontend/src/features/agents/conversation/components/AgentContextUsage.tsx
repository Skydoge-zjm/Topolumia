import type { CSSProperties } from "react";
import * as Tooltip from "@radix-ui/react-tooltip";
import type { AgentContextWindow } from "@domain/agents/agent-usage";
import styles from "./AgentContextUsage.module.css";

const compactTokens = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

export function AgentContextUsage({ context, en }: { context: AgentContextWindow; en: boolean }) {
  const { usedTokens, limitTokens } = context;
  const fraction = limitTokens === undefined ? undefined : Math.min(1, usedTokens / limitTokens);
  const percent = fraction === undefined ? undefined : Math.round(fraction * 100);
  const title = en ? "Context window" : "上下文窗口";
  const used = compactTokens.format(usedTokens).toLowerCase();
  const total = limitTokens === undefined ? undefined : compactTokens.format(limitTokens).toLowerCase();

  return (
    <Tooltip.Provider delayDuration={160}>
      <Tooltip.Root>
        <Tooltip.Trigger asChild>
          <button
            type="button"
            className={styles.trigger}
            aria-label={title}
            style={{ "--context-fill": (fraction ?? 0) * 100 + "%" } as CSSProperties}
          >
            <span className={styles.ring} aria-hidden="true" />
          </button>
        </Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content className={styles.tooltip} side="top" sideOffset={8} collisionPadding={10}>
            <div className={styles.title}>{title}</div>
            {percent !== undefined && (
              <div className={styles.percent}>
                <strong>{en ? percent + "% used" : percent + "% 已用"}</strong>
                <span>{en ? " (" + (100 - percent) + "% left)" : "（剩余 " + (100 - percent) + "%）"}</span>
              </div>
            )}
            <div className={styles.tokens}>
              {total
                ? en ? used + " of " + total + " tokens used" : "已用 " + used + " / 共 " + total + " Tokens"
                : en ? used + " tokens used · Limit unavailable" : "已用 " + used + " Tokens · 上限未上报"}
            </div>
          </Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
    </Tooltip.Provider>
  );
}
