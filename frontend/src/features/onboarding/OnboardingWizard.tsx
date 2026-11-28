import { useEffect, useRef, useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Check, FolderOpen } from "lucide-react";
import { LoginForm } from "@/app/entry/LoginForm";
import { api } from "@/shared/lib/api";
import { copyText } from "@/shared/lib/copyText";
import { desktop, selectWorkspaceDirectory, type Appearance } from "@/shared/platform/desktop";
import { useUiStore } from "@/shared/state/ui";
import { BrandMark } from "@/shared/ui/BrandMark";
import { SelectMenu } from "@/shared/ui/SelectMenu";
import { SettingsStatus } from "@/features/settings/SettingsPrimitives";
import type { ProjectWorkspace } from "@domain/projects/workspace";
import type { FirstRunState } from "./firstRun";
import styles from "./OnboardingWizard.module.css";

type SetupState = Exclude<FirstRunState, { stage: "checklist" }>;
type AgentCheck = {
  id: string;
  label: string;
  status: string;
  installed: boolean | null;
  authStatus: string;
  isDefault: boolean;
  recovery: string | null;
};
type Workspace = {
  projectId: string;
  name: string;
  workspace: ProjectWorkspace;
  defaultDirectory: string;
};

export function OnboardingWizard({ state, onLoggedIn, onChange, onFinish }: {
  state?: SetupState;
  onLoggedIn: (userId?: string) => void;
  onChange: (state: SetupState) => void;
  onFinish: (projectId: string, examples: boolean) => void;
}) {
  const { locale, setLocale } = useUiStore();
  const en = locale === "en";
  const step = !state ? 1 : state.stage === "agent" ? 2 : 3;
  const [appearance, setAppearance] = useState<Appearance>();
  const [error, setError] = useState("");
  const [selection, setSelection] = useState<string>();
  const [copiedHint, setCopiedHint] = useState<string>();
  const [mode, setMode] = useState<"managed" | "local">("managed");
  const [name, setName] = useState("");
  const [directory, setDirectory] = useState("");
  const [examples, setExamples] = useState(true);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const agents = useQuery({
    queryKey: ["onboarding-agent-check"],
    queryFn: ({ signal }) => api<{ agents: AgentCheck[] }>("/api/onboarding/agents", {
      method: "POST", signal,
    }),
    enabled: step === 2,
    retry: false,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
  const workspace = useQuery({
    queryKey: ["onboarding-workspace"],
    queryFn: ({ signal }) => api<Workspace>("/api/project-workspaces", { signal }),
    enabled: step === 3,
    retry: false,
  });
  const supported = agents.data?.agents ?? [];
  const available = supported.filter(agent => agent.status === "ready");
  const selected = available.find(agent => agent.id === selection)?.id
    ?? available.find(agent => agent.isDefault)?.id
    ?? available[0]?.id;

  useEffect(() => {
    const platform = desktop;
    if (!platform) return;
    let active = true;
    const unsubscribe = platform.onAppearanceChanged(setAppearance);
    void platform.getAppearance().then(value => {
      if (active) setAppearance(value);
    }).catch(() => { if (active) setAppearance("system"); });
    return () => { active = false; unsubscribe(); };
  }, []);

  const changeAppearance = async (value: Appearance) => {
    setError("");
    try { await desktop?.setAppearance(value); }
    catch { setError(en ? "Could not save appearance." : "无法保存外观设置。"); }
  };
  const chooseDirectory = async () => {
    setError("");
    try {
      const result = await selectWorkspaceDirectory("service", directory);
      if (result.action !== "selected") return;
      setDirectory(result.directory);
      if (!name) setName(result.directory.split(/[\\/]/).filter(Boolean).at(-1) ?? "");
    } catch (cause) {
      setError((cause as Error).message);
    }
  };
  const finish = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (state?.stage !== "project" || inFlight.current || !workspace.data) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      const current = await api<Workspace>("/api/project-workspaces");
      await api("/api/project-workspaces", {
        method: "PATCH",
        body: JSON.stringify({
          expectedRevision: current.workspace.revision,
          name: mode === "managed" ? current.name : name.trim(),
          workspace: mode === "managed" ? { kind: "managed" } : { kind: "local", directory: directory.trim() },
        }),
      });
      if (state.profileId) {
        await api("/api/agent-configuration/profiles/" + encodeURIComponent(state.profileId), {
          method: "PATCH", body: JSON.stringify({ makeDefault: true }),
        });
      }
      const seed = mode === "managed" && examples;
      if (seed) await api("/api/onboarding/examples", { method: "POST" });
      onFinish(current.projectId, seed);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  const next = (profileId?: string) => {
    setError("");
    onChange({ stage: "project", profileId });
  };
  const title = en ? "Set up Topolumia" : "开始使用 Topolumia";
  const steps = en
    ? [
        { label: "Local account", detail: "Identify your research and reviews" },
        { label: "Agent", detail: "Connect an installed CLI, or skip" },
        { label: "Research project", detail: "Use the default or an existing folder" },
      ]
    : [
        { label: "本机账号", detail: "设置身份与审阅记录" },
        { label: "Agent 引擎", detail: "连接已安装的 CLI，可跳过" },
        { label: "科研项目", detail: "默认工作区或已有目录" },
      ];

  return (
    <div className={styles.page} translate="no">
      <div className="desktop-window-drag-strip" aria-hidden="true" />
      <main className={styles.card} aria-label={title}>
        <aside className={styles.rail} aria-label={en ? "Setup navigation" : "首次设置导航"}>
          <header className={styles.brandBlock}>
            <span className={styles.brand}><BrandMark size={24} /> Topolumia</span>
            <p>{en ? "A local-first AI research workbench" : "本地优先的 AI 科研工作台"}</p>
          </header>
          <ol className={styles.steps} aria-label={en ? "Setup progress" : "设置进度"}>
            {steps.map(({ label, detail }, index) => {
              const done = step > index + 1;
              return (
                <li key={label} aria-current={step === index + 1 ? "step" : undefined} data-complete={done}>
                  <span className={styles.stepIndex} aria-hidden="true">{done ? <Check size={13} /> : index + 1}</span>
                  <div className={styles.stepCopy}>
                    <strong>{label}</strong>
                    <span className={styles.stepDetail}>{detail}</span>
                    {done && <span className="visually-hidden">{en ? "Completed" : "已完成"}</span>}
                  </div>
                </li>
              );
            })}
          </ol>
          <div className={styles.preferences}>
            <SelectMenu
              ariaLabel={en ? "Appearance" : "外观"}
              value={appearance ?? "system"}
              disabled={!appearance}
              options={[
                { value: "system", label: en ? "Follow system" : "跟随系统" },
                { value: "light", label: en ? "Light" : "浅色" },
                { value: "dark", label: en ? "Dark" : "深色" },
              ]}
              onChange={value => void changeAppearance(value as Appearance)}
            />
            <SelectMenu
              ariaLabel={en ? "Language" : "语言"}
              value={locale}
              options={[
                { value: "zh", label: "中文" },
                { value: "en", label: "English" },
              ]}
              onChange={value => setLocale(value === "en" ? "en" : "zh")}
            />
          </div>
        </aside>
        <div className={styles.content}>
          {step === 1 && <LoginForm setupMode onboardingStyles={styles} onLoggedIn={onLoggedIn} />}
          {step === 2 && (
            <section className={styles.pane}>
              <header className={styles.heading}>
                <div>
                  <h1>{en ? "Connect an Agent" : "连接常用 Agent"}</h1>
                  <p>{en ? "Use a CLI already installed and signed in on this computer." : "可直接使用本机已安装并登录的 Agent CLI。"}</p>
                </div>
                {!agents.isFetching && <button className={styles.textButton} type="button" onClick={() => void agents.refetch()}>
                  {en ? "Check again" : "重新检查"}
                </button>}
              </header>
              {agents.isFetching && <p role="status">{en ? "Checking local Agent installations…" : "正在检查本机 Agent…"}</p>}
              {agents.error && <p className={styles.error} role="alert">{agents.error.message}</p>}
              {supported.length > 0 && <ul className={styles.agents}>
                {supported.map(agent => {
                  const needsAuth = agent.authStatus === "needs-auth";
                  const hint = en
                    ? needsAuth ? `Sign in to ${agent.label} on this computer, then check again.` : `Check the installation and configuration of ${agent.label}.`
                    : agent.recovery ?? `请检查 ${agent.label} 的本机配置。`;
                  return (
                    <li key={agent.id}>
                      {agent.status === "ready" ? (
                        <button className={styles.agent} type="button" aria-pressed={selected === agent.id}
                          aria-label={en ? `Select ${agent.label}` : `选择 ${agent.label}`} onClick={() => setSelection(agent.id)}>
                          <span className={styles.agentName}><span className={styles.radioDot} aria-hidden="true" /><strong>{agent.label}</strong></span>
                          <SettingsStatus tone="ready">{en ? "Ready" : "已就绪"}</SettingsStatus>
                        </button>
                      ) : (
                        <div className={styles.agent}>
                          <div>
                            <strong>{agent.label}</strong>
                            <p>{hint}</p>
                          </div>
                          <div className={styles.agentStatus}>
                            <SettingsStatus>{needsAuth ? (en ? "Sign-in required" : "待登录") : agent.installed ? (en ? "Unavailable" : "暂不可用") : (en ? "Not detected" : "未检测到")}</SettingsStatus>
                            <button type="button" className={styles.textButton} onClick={() => {
                              void copyText(hint).then(() => setCopiedHint(agent.id), cause => setError((cause as Error).message));
                            }}>{copiedHint === agent.id ? (en ? "Copied" : "已复制") : (en ? "Copy hint" : "复制提示")}</button>
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>}
              <footer className={styles.footer}>
                <button className={styles.textButton} type="button" onClick={() => next()}>{en ? "Skip for now" : "先跳过，仅整理文献与笔记"}</button>
                <button className={styles.submit} type="button" disabled={!selected || agents.isFetching}
                  onClick={() => next(selected)}>{en ? "Continue with selected Agent" : "使用所选引擎继续"} <ArrowRight size={15} aria-hidden /></button>
              </footer>
            </section>
          )}
          {step === 3 && (
            <form className={styles.pane} onSubmit={event => void finish(event)} aria-busy={busy}>
              <header className={styles.heading}><h1>{en ? "Prepare your first project" : "准备第一个科研项目"}</h1></header>
              <fieldset className={styles.projectModes} disabled={busy}>
                <legend className="visually-hidden">{en ? "Workspace" : "工作区"}</legend>
                <label><input type="radio" name="project-mode" checked={mode === "managed"} onChange={() => setMode("managed")} />
                  <span>{en ? "Open the default project" : "打开默认项目"} <strong>{workspace.data?.name ?? "Research Project"}</strong></span></label>
                <label><input type="radio" name="project-mode" checked={mode === "local"} onChange={() => setMode("local")} />
                  <span>{en ? "Link an existing local directory" : "关联本机已有科研目录"}</span></label>
              </fieldset>
              {mode === "managed" ? (
                <>
                  {workspace.data && <p className={styles.path} title={workspace.data.defaultDirectory}>{workspace.data.defaultDirectory}</p>}
                  <label className={styles.examples}><input type="checkbox" checked={examples} disabled={busy}
                    onChange={event => setExamples(event.target.checked)} />
                    <span>{en ? "Include a sample paper, experiment, and change to review" : "放入示例文献、实验和一条待审候选"}</span>
                  </label>
                </>
              ) : (
                <>
                  <label className={styles.field}>{en ? "Project name" : "项目名称"}
                    <input value={name} maxLength={120} required disabled={busy} onChange={event => setName(event.target.value)} />
                  </label>
                  <div className={styles.directory}>
                    <label className={styles.field}>{en ? "Workspace directory" : "工作目录"}
                      <input value={directory} required disabled={busy} onChange={event => setDirectory(event.target.value)} />
                    </label>
                    <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => void chooseDirectory()}>
                      <FolderOpen size={15} aria-hidden /> {en ? "Browse" : "选择目录"}
                    </button>
                  </div>
                </>
              )}
              {workspace.error && <p className={styles.error} role="alert">{workspace.error.message} <button type="button" className={styles.textButton}
                onClick={() => void workspace.refetch()}>{en ? "Retry" : "重试"}</button></p>}
              <footer className={styles.footer}>
                <button className={styles.secondaryButton} type="button" disabled={busy} onClick={() => { setError(""); onChange({ stage: "agent" }); }}>
                  {en ? "Back" : "上一步"}
                </button>
                <button className={styles.submit} type="submit" disabled={busy || !workspace.data || (mode === "local" && (!name.trim() || !directory.trim()))}>
                  {busy ? (en ? "Preparing…" : "正在准备…") : (en ? "Open workbench" : "进入工作台")} <ArrowRight size={15} aria-hidden />
                </button>
              </footer>
            </form>
          )}
          {error && <p className={styles.error} role="alert">{error}</p>}
        </div>
      </main>
    </div>
  );
}
