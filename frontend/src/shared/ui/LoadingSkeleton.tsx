import type { CSSProperties, ReactNode } from "react";
import styles from "./LoadingSkeleton.module.css";

export function Skeleton({ width, height = 14, className = "" }: { width?: CSSProperties["width"]; height?: CSSProperties["height"]; className?: string }) {
  return <span aria-hidden="true" className={`${styles.shape} ${className}`} style={{ width, height }} />;
}

function Lines({ count = 3 }: { count?: number }) {
  return <div className={styles.lines}>{Array.from({ length: count }, (_, index) => <Skeleton key={index} width={index === count - 1 ? "62%" : "100%"} />)}</div>;
}

function Panel() {
  return <div className={styles.panel}><Skeleton width="38%" height={18} /><Lines /><div className={styles.pair}><Skeleton width="30%" /><Skeleton width="24%" /></div></div>;
}

function Conversation() {
  return (
    <div className={styles.messages}>
      <div className={`${styles.bubble} ${styles.user}`}><Lines count={2} /></div>
      <Lines count={5} />
      <div className={`${styles.bubble} ${styles.user}`}><Lines count={2} /></div>
    </div>
  );
}

function Sessions({ icons = false }: { icons?: boolean }) {
  return (
    <div className={icons ? styles.sessionIcons : styles.sessions}>
      {Array.from({ length: 5 }, (_, index) => icons ? (
        <Skeleton key={index} width={24} height={24} />
      ) : (
        <div className={styles.session} key={index}>
          <Skeleton width={14} />
          <Skeleton width={index % 2 ? "64%" : "48%"} height={12} />
          <Skeleton width={26} height={10} />
        </div>
      ))}
    </div>
  );
}

function ListRows() {
  return (
    <div className={styles.rows}>
      {Array.from({ length: 5 }, (_, index) => (
        <div className={styles.listRow} key={index}>
          <Skeleton width={18} height={18} />
          <div className={styles.lines}>
            <Skeleton width={index % 2 ? "44%" : "34%"} />
            <Skeleton width="58%" height={12} />
          </div>
          <Skeleton width={64} height={12} />
        </div>
      ))}
    </div>
  );
}

export type LoadingLayout = "page" | "configuration" | "agent" | "conversation" | "sessions" | "session-icons" | "detail" | "cards" | "rows" | "list" | "list-rows" | "topology" | "overview";

function placeholder(layout: LoadingLayout, compactRail: boolean): ReactNode {
  switch (layout) {
    case "configuration":
      return <><Panel /><div className={styles.row}><Skeleton width="24%" /><Skeleton width="48%" /></div></>;
    case "conversation":
      return <Conversation />;
    case "sessions":
    case "session-icons":
      return <Sessions icons={layout === "session-icons"} />;
    case "agent":
      return (
        <div className={`${styles.agent} ${compactRail ? styles.compactRail : ""}`}>
          <div className={styles.rail}>
            {!compactRail && <div className={styles.railHead}><Skeleton height={32} /></div>}
            <Sessions icons={compactRail} />
          </div>
          <div className={styles.chat}>
            <div className={styles.placeholderBar}><Skeleton width="28%" height={16} /><Skeleton width={62} height={28} /></div>
            <Conversation />
            <Skeleton className={styles.composer} height={96} />
          </div>
        </div>
      );
    case "detail":
      return (
        <>
          <div className={styles.facts}>{[0, 1, 2, 3].map(index => <Lines key={index} count={2} />)}</div>
          <Panel />
          <Panel />
        </>
      );
    case "cards":
      return <div className={styles.cards}>{[0, 1, 2].map(index => <Panel key={index} />)}</div>;
    case "list":
      return (
        <>
          <div className={styles.toolbar}>
            <Skeleton width="44%" height={32} />
            <Skeleton width={120} height={32} />
            <Skeleton width={120} height={32} />
          </div>
          <ListRows />
        </>
      );
    case "list-rows":
      return <ListRows />;
    case "topology":
      return (
        <div className={styles.topology}>
          <div className={styles.outline}>
            <Skeleton width="42%" height={16} />
            <Skeleton height={32} />
            <Lines count={3} />
            <Skeleton height={32} />
            <Lines count={4} />
          </div>
          <div className={styles.graph}>
            <div className={styles.placeholderBar}><Skeleton width="26%" /><Skeleton width={106} height={32} /></div>
            <div className={`wb-dot-grid ${styles.graphCanvas}`}><Skeleton width="28%" /></div>
          </div>
        </div>
      );
    case "overview":
      return (
        <div className={styles.overview}>
          <div className={styles.overviewBrief}>
            <div className={styles.lines}><Skeleton width="24%" /><Skeleton width="58%" height={20} /></div>
            <div className={styles.overviewGroup}><Skeleton width="32%" height={16} /><Lines count={2} /></div>
            <div className={styles.overviewGroup}><Skeleton width="28%" height={16} /><Lines count={3} /></div>
          </div>
          <div className={styles.overviewContext}>
            <Skeleton width="54%" />
            {[0, 1, 2, 3].map(index => (
              <div className={styles.pair} key={index}><Skeleton width="48%" /><Skeleton width={16} /></div>
            ))}
          </div>
        </div>
      );
    case "rows":
      return <div className={styles.rows}>{[0, 1, 2, 3].map(index => <div className={styles.row} key={index}><Skeleton width="28%" /><Skeleton width="40%" /><Skeleton width="14%" /></div>)}</div>;
    default:
      return <><Panel /><Panel /></>;
  }
}

export function LoadingSkeleton({ layout = "page", label, heading = false, compactRail = false, className = "" }: {
  layout?: LoadingLayout;
  label: string;
  heading?: boolean;
  compactRail?: boolean;
  className?: string;
}) {
  return (
    <div className={`${styles.region} ${className}`} role="status" aria-busy="true" aria-label={label} data-loading-skeleton={layout}>
      <span className={styles.srOnly}>{label}</span>
      <div className={styles.visual} aria-hidden="true">
        {heading && <div className={styles.heading}><Skeleton width="42%" height={24} /><Skeleton width={96} height={32} /></div>}
        {placeholder(layout, compactRail)}
      </div>
    </div>
  );
}
