import { useId, type ComponentPropsWithoutRef, type ReactNode } from "react";
import { PageBar } from "@/shared/layout/PageSplitShell";
import styles from "./SettingsPrimitives.module.css";

type SettingsPageProps = ComponentPropsWithoutRef<"section"> & {
  heading: string;
  description: string;
  action?: ReactNode;
};

export function SettingsPage({ heading, description, action, children, className, ...props }: SettingsPageProps) {
  return (
    <section {...props} className={className ? `wb-page ${className}` : "wb-page"}>
      <h1 className="visually-hidden">{heading}</h1>
      <PageBar className={styles.header} left={<p title={description}>{description}</p>} right={action} />
      <div className={styles.content}>{children}</div>
    </section>
  );
}

export function SettingsGroup({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  const id = useId();
  return (
    <section className={styles.group} aria-labelledby={id}>
      <div className={styles.heading}>
        <h2 id={id}>{title}</h2>
        {action}
      </div>
      <div className={styles.card}>{children}</div>
    </section>
  );
}

export function SettingsRow({
  title, detail, children, regionLabel,
}: { title: ReactNode; detail?: ReactNode; children?: ReactNode; regionLabel?: string }) {
  return (
    <div className={styles.row} role={regionLabel ? "region" : undefined} aria-label={regionLabel}>
      <div className={styles.rowCopy}>
        <div className={styles.rowTitle}>{title}</div>
        {detail && <div className={styles.detail}>{detail}</div>}
      </div>
      {children && <div className={styles.actions}>{children}</div>}
    </div>
  );
}

export function SettingsContext({ children, summary }: { children: ReactNode; summary?: ReactNode }) {
  return (
    <div className={styles.context}>
      <div className={styles.contextMain}>{children}</div>
      {summary && <div className={styles.contextSummary}>{summary}</div>}
    </div>
  );
}

export function SettingsStatus({ tone = "idle", children }: { tone?: "idle" | "ready" | "progress" | "warning" | "review" | "error"; children: ReactNode }) {
  return <span className={styles.status} data-tone={tone}>{children}</span>;
}
