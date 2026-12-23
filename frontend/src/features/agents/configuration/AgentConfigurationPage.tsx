import { useId, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, Plug, RefreshCw } from "lucide-react";
import { api, projectId } from "@/shared/lib/api";
import { confirmDiscard } from "@/shared/ui/confirm";
import { useUiStore } from "@/shared/state/ui";
import type { CollaborationContext } from "@/shared/types/api";
import { LoadingSkeleton } from "@/shared/ui/LoadingSkeleton";
import { AutocompleteInput } from "@/shared/ui/AutocompleteInput";
import { useEditorActivity } from "./useEditorActivity";
import { AgentExecutionLocation } from "../AgentExecutionLocation";
import { AgentIcon } from "../icons/AgentIcon";
import { CuratorModelSettings } from "./CuratorModelSettings";
import { SettingsGroup, SettingsPage, SettingsRow, SettingsStatus } from "@/features/settings/SettingsPrimitives";
import {
  FormActions,
  NativeAgentConfigEditor,
} from "./NativeAgentConfigEditor";
import styles from "./AgentConfigurationPage.module.css";

interface CheckState {
  status: "unchecked" | "ready" | "unavailable";
  detail: string;
  checkedAt: string | null;
  recovery: string | null;
}
export interface ConfiguredAgent extends CheckState {
  id: string;
  label: string;
  provider: string;
  model: string;
  models: Array<{ id: string; label: string }>;
  isDefault: boolean;
  installed: boolean | null;
  version: string | null;
  authStatus: string;
  resolvedModel: string | null;
  reasoningEffort?: string | null;
  approvalPolicy?: string | null;
  legacy?: boolean;
  nativeConfiguration?: {
    available: boolean;
    provider: string;
    configKey?: string;
    filename: string;
  } | null;
}
export interface AgentConfiguration {
  schemaVersion: string;
  project: { id: string; name: string };
  agents: ConfiguredAgent[];
  integration: CheckState & { toolCount?: number };
}
type CheckSelection = { profileId?: string; integration?: true };
const idleEditor = { dirty: false, busy: false };
const localeText = (en: boolean, chinese: string, english: string) =>
  en ? english : chinese;

function engineOrder(agent: ConfiguredAgent) {
  const key = agent.nativeConfiguration?.configKey ?? agent.id;
  if (agent.legacy) return 4;
  if (agent.provider === "opencode" && key === "opencode-v2") return 2;
  if (agent.provider === "codex") return 0;
  if (agent.provider === "claude") return 1;
  return 3;
}

const reasoningLabels: Record<string, [string, string]> = {
  minimal: ["最低推理", "Minimal reasoning"],
  low: ["低推理", "Low reasoning"],
  medium: ["中等推理", "Medium reasoning"],
  high: ["高推理", "High reasoning"],
  xhigh: ["很高推理", "Very high reasoning"],
};

function EngineList({
  agents,
  selectedId,
  canManage,
  busy,
  selectingDefault,
  en,
  onSelect,
  onSetDefault,
}: {
  agents: ConfiguredAgent[];
  selectedId?: string;
  canManage: boolean;
  busy: boolean;
  selectingDefault?: string;
  en: boolean;
  onSelect: (id: string) => void;
  onSetDefault: (id: string) => void;
}) {
  const [showLegacy, setShowLegacy] = useState(false);
  const listId = useId();
  const canHide = (agent: ConfiguredAgent) => agent.legacy && !agent.isDefault && agent.id !== selectedId;
  const legacyCount = agents.filter(canHide).length;
  const action = legacyCount > 0 && (
    <button
      type="button"
      className={styles.legacyToggle}
      aria-expanded={showLegacy}
      aria-controls={listId}
      onClick={() => setShowLegacy(!showLegacy)}
    >
      {showLegacy ? (en ? "Hide legacy engines" : "隐藏旧版接入") : (en ? "Show legacy engines" : "显示旧版接入") + ` (${legacyCount})`}
      <ChevronDown size={14} aria-hidden />
    </button>
  );
  return (
    <SettingsGroup title={en ? "Agent engines" : "可用引擎"} action={action}>
      {agents.length ? (
        <ul id={listId} className={styles.engineList}>
          {agents.filter((item) => showLegacy || !canHide(item)).map((item) => {
            const name = item.legacy ? item.label.replace(/\s*[（(][^）)]*[）)]$/, "") : item.label;
            const details = [
              item.model || (en ? "Follow runtime default" : "跟随本机默认"),
              !item.model && item.resolvedModel,
              item.reasoningEffort && reasoningLabels[item.reasoningEffort]?.[en ? 1 : 0],
              item.approvalPolicy === "on-request" && (en ? "Ask when needed" : "按需询问"),
              item.approvalPolicy === "never" && (en ? "Do not ask" : "不询问"),
            ].filter(Boolean).join(" · ");
            return (
              <li key={item.id} className={styles.engineRow} data-selected={item.id === selectedId}>
                <button
                  type="button"
                  className={styles.engineSelect}
                  aria-label={name}
                  aria-description={details}
                  aria-pressed={item.id === selectedId}
                  disabled={busy && item.id !== selectedId}
                  onClick={() => onSelect(item.id)}
                >
                  <AgentIcon profile={item} size={16} />
                  <span className={styles.engineName} translate="no">
                    {name}
                    {item.legacy && <small>{en ? "Legacy" : "旧版"}</small>}
                  </span>
                  <span className={styles.engineSummary} title={details}>{details}</span>
                  <ChevronRight size={14} aria-hidden />
                </button>
                <div className={styles.engineActions}>
                  <Status state={item.status}>{inventoryStatus(item, en)}</Status>
                  <div className={styles.defaultAction}>
                    {item.isDefault ? (
                      <span className={styles.defaultLabel}>{en ? "Default" : "默认"}</span>
                    ) : canManage && (
                      <button
                        type="button"
                        className={`button ${styles.inlineButton}`}
                        aria-label={en ? `Set ${name} as default Agent` : `将 ${name} 设为默认 Agent`}
                        disabled={busy}
                        onClick={() => onSetDefault(item.id)}
                      >
                        {selectingDefault === item.id ? (en ? "Saving…" : "保存中…") : (en ? "Set default" : "设为默认")}
                      </button>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      ) : <p className={styles.loading}>{en ? "No engines configured." : "当前项目暂无 Agent 引擎。"}</p>}
    </SettingsGroup>
  );
}

function inventoryStatus(agent: ConfiguredAgent, en: boolean) {
  if (agent.status === "unchecked") return en ? "Not checked" : "待检查";
  if (agent.installed === false) return en ? "Not installed" : "未安装";
  if (agent.authStatus === "needs-auth") return en ? "Sign-in required" : "待登录";
  if (agent.status === "ready") return en ? "Ready" : "已就绪";
  return en ? "Needs attention" : "需处理";
}

function checkTime(value: string | null, en: boolean) {
  if (!value) return localeText(en, "尚未检查", "Not checked yet");
  return new Date(value).toLocaleString(en ? "en-US" : "zh-CN", {
    hour12: false,
  });
}

function Status({
  children,
  state,
}: {
  children: React.ReactNode;
  state: CheckState["status"];
}) {
  return <SettingsStatus tone={state === "unavailable" ? "warning" : state === "ready" ? "ready" : "idle"}>{children}</SettingsStatus>;
}

function RuntimeStatus({
  agent,
  en,
  action,
}: {
  agent: ConfiguredAgent;
  en: boolean;
  action: React.ReactNode;
}) {
  const installation =
    agent.installed == null
      ? "unchecked"
      : agent.installed
        ? "ready"
        : "unavailable";
  const authenticated =
    agent.authStatus === "ready" || agent.authStatus === "not-required";
  return (
    <section className={styles.runtimeStatus} aria-label={en ? "Runtime status" : "运行时状态"}>
      <div className={styles.statusRow}>
        <div className={styles.statusItems}>
          <Status state={installation}>
            {agent.installed == null
              ? localeText(en, "安装待检", "Installation pending")
              : agent.installed
                ? agent.version
                  ? localeText(en, "已安装 · ", "Installed · ") + agent.version
                  : localeText(en, "已安装", "Installed")
                : localeText(en, "未安装", "Not installed")}
          </Status>
          <Status
            state={
              authenticated
                ? "ready"
                : agent.authStatus === "needs-auth"
                  ? "unavailable"
                  : "unchecked"
            }
          >
            {agent.authStatus === "not-required"
              ? localeText(en, "无需单独认证", "No separate sign-in needed")
              : agent.authStatus === "ready"
                ? localeText(en, "认证可用", "Signed in")
                : agent.authStatus === "needs-auth"
                  ? localeText(en, "需要登录", "Sign-in required")
                  : localeText(en, "认证待检", "Authentication pending")}
          </Status>
          {agent.checkedAt && <time dateTime={agent.checkedAt}>
            {checkTime(agent.checkedAt, en)}
          </time>}
        </div>
        {action}
      </div>
      {agent.status !== "unchecked" && (agent.detail || agent.recovery) && (
        <div className={styles.diagnostics}>
          {agent.detail && <p>{agent.detail}</p>}
          {agent.recovery && <p>{agent.recovery}</p>}
        </div>
      )}
    </section>
  );
}

export function AgentConfigurationPage() {
  const en = useUiStore((state) => state.locale === "en");
  const client = useQueryClient();
  const project = projectId();
  const key = ["agent-configuration", project];
  const inventory = useQuery({
    queryKey: key,
    queryFn: () => api<AgentConfiguration>("/api/agent-configuration"),
    retry: false,
  });
  const context = useQuery({
    queryKey: ["collaboration-context", project],
    queryFn: () => api<CollaborationContext>("/api/collaboration/context"),
  });
  const canManage = Boolean(
    context.data?.permissions?.some(
      (permission) =>
        permission === "*" || permission === "project.manageSettings",
    ),
  );
  const [selection, setSelection] = useState("");
  const [editor, setEditor] = useState(idleEditor);
  const [notice, setNotice] = useState("");
  const check = useMutation({
    mutationFn: (selection: CheckSelection) =>
      api<AgentConfiguration>("/api/agent-configuration/check", {
        method: "POST",
        headers: { "x-rw-project-id": project },
        body: JSON.stringify(selection),
      }),
    onSuccess: (data) => client.setQueryData(key, data),
  });
  const configure = useMutation({
    mutationFn: ({
      id,
      input,
    }: {
      id: string;
      input: { model?: string; makeDefault?: true };
    }) =>
      api<AgentConfiguration>(
        `/api/agent-configuration/profiles/${encodeURIComponent(id)}`,
        {
          method: "PATCH",
          headers: { "x-rw-project-id": project },
          body: JSON.stringify(input),
        },
      ),
    onSuccess: (data, { input }) => {
      client.setQueryData(key, data);
      setNotice(
        input.makeDefault
          ? localeText(en, "已更新默认 Agent。", "Default Agent updated.")
          : localeText(
              en,
              "Agent 配置已保存，将用于新建会话。",
              "Agent settings saved for new sessions.",
            ),
      );
      void client.invalidateQueries({ queryKey: ["agent-profiles", project] });
      void client.invalidateQueries({ queryKey: ["settings", project] });
    },
  });
  const agents = [...(inventory.data?.agents ?? [])].sort(
    (a, b) => engineOrder(a) - engineOrder(b),
  );
  const agent =
    agents.find((item) => item.id === selection) ??
    agents.find((item) => item.isDefault) ??
    agents[0];
  const allBusy = check.isPending || configure.isPending || editor.busy;
  const startCheck = (scope: CheckSelection) => {
    setNotice("");
    check.mutate(scope);
  };
  const chooseAgent = (id: string) => {
    if (allBusy || id === agent?.id) return;
    const select = () => {
      setEditor(idleEditor);
      setNotice("");
      configure.reset();
      setSelection(id);
    };
    if (!editor.dirty) return select();
    void confirmDiscard(en, localeText(en, "当前引擎的配置修改尚未保存。", "Configuration changes for this engine have not been saved.")).then(accepted => { if (accepted) select(); });
  };
  const runtimeStatus = agent && (
    <RuntimeStatus
      agent={agent}
      en={en}
      action={canManage && (
        <button type="button" className="button" disabled={allBusy} onClick={() => startCheck({ profileId: agent.id })}>
          {check.isPending && check.variables?.profileId === agent.id
            ? localeText(en, "检查中…", "Checking…")
            : localeText(en, "检查", "Check")}
        </button>
      )}
    />
  );
  const integration = inventory.data?.integration;
  const engines = agents
    .filter((item) => item.nativeConfiguration?.available)
    .map((item) => item.label);

  return (
    <SettingsPage
      className={styles.page}
      data-testid="agent-configuration-page"
      translate="no"
      heading={en ? "Agent configuration" : "Agent 配置"}
      description={en ? "Project defaults apply to new or restarted sessions." : "项目配置在新建或重启会话时生效。"}
      action={inventory.data && (
        <button type="button" className="button" disabled={!canManage || allBusy} onClick={() => startCheck({})}>
          <RefreshCw size={15} aria-hidden />
          {check.isPending && !check.variables?.profileId && !check.variables?.integration
            ? localeText(en, "正在检查…", "Checking…")
            : localeText(en, "检查全部 Agent", "Check all Agents")}
        </button>
      )}
    >
      <AgentExecutionLocation en={en} settings />
      {inventory.isPending && (
        <LoadingSkeleton
          layout="configuration"
          label={localeText(
            en,
            "正在读取 Agent 配置…",
            "Loading Agent configuration…",
          )}
        />
      )}
      {inventory.error && (
        <div className={styles.error} role="alert">
          {inventory.error.message}
          <button
            type="button"
            className="button"
            onClick={() => void inventory.refetch()}
          >
            {en ? "Retry" : "重试"}
          </button>
        </div>
      )}
      {check.error && (
        <p className={styles.error} role="alert">
          {check.error.message}
        </p>
      )}
      {configure.error && (
        <p className={styles.error} role="alert">
          {configure.error.message}
        </p>
      )}
      {notice && (
        <p className={styles.notice} role="status">
          {notice}
        </p>
      )}
      {inventory.data && (
        <EngineList
          agents={agents}
          selectedId={agent?.id}
          canManage={canManage}
          busy={allBusy}
          selectingDefault={configure.isPending && configure.variables?.input.makeDefault ? configure.variables.id : undefined}
          en={en}
          onSelect={chooseAgent}
          onSetDefault={(id) => {
            if (agent) setSelection(agent.id);
            setNotice("");
            configure.mutate({ id, input: { makeDefault: true } });
          }}
        />
      )}
      {agent && (canManage && agent.nativeConfiguration?.available ? (
        <NativeAgentConfigEditor
          key={agent.id}
          agent={agent}
          en={en}
          disabled={check.isPending || configure.isPending}
          runtimeStatus={runtimeStatus}
          onActivity={setEditor}
          onSaved={() => {
            setNotice(localeText(
              en,
              "原生配置已保存，将用于新建和重启会话。",
              "Native configuration saved for new and restarted sessions.",
            ));
            void client.invalidateQueries({ queryKey: key });
            void client.invalidateQueries({ queryKey: ["agent-profiles", project] });
          }}
        />
      ) : (
        <SettingsGroup title={agent.label + (en ? " settings" : " 参数配置")}>
          {runtimeStatus}
          <ProfileForm
            key={agent.id + ":" + agent.model}
            agent={agent}
            en={en}
            editable={canManage}
            disabled={allBusy}
            onActivity={setEditor}
            onSave={(model) => configure.mutate({ id: agent.id, input: { model } })}
          />
        </SettingsGroup>
      ))}
      {integration && (
        <SettingsGroup title={en ? "Infrastructure" : "基础设施"}>
          <ResearchMcpSettings
            en={en}
            integration={integration}
            engines={engines}
            action={canManage && (
              <button type="button" className="button" aria-label={en ? "Check research interface" : "检查科研接口"} disabled={allBusy} onClick={() => startCheck({ integration: true })}>
                {check.isPending && check.variables?.integration
                  ? localeText(en, "检查中…", "Checking…")
                  : localeText(en, "检查", "Check")}
              </button>
            )}
          />
          <CuratorModelSettings en={en} canManage={canManage} />
        </SettingsGroup>
      )}
    </SettingsPage>
  );
}

function ResearchMcpSettings({ integration, engines, en, action }: {
  integration: AgentConfiguration["integration"];
  engines: string[];
  en: boolean;
  action: React.ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const detailsId = useId();
  const title = en ? "Research MCP" : "科研 MCP";
  const status = integration.status === "ready" ? (en ? "Ready" : "可用")
    : integration.status === "unavailable" ? (en ? "Needs attention" : "需处理")
    : checkTime(null, en);
  const toolCount = integration.toolCount;
  return (
    <div>
      <div className={styles.mcpHeader}>
        <button
          type="button"
          className={styles.mcpToggle}
          aria-label={title}
          aria-expanded={expanded}
          aria-controls={detailsId}
          onClick={() => setExpanded(!expanded)}
        >
          <Plug size={16} aria-hidden />
          <strong>{title}</strong>
          <Status state={integration.status}>{status}</Status>
          {typeof toolCount === "number" && <span className={styles.toolCount}>{en ? toolCount + " tools" : toolCount + " 个工具"}</span>}
          <ChevronDown size={15} aria-hidden className={styles.disclosureMark} />
        </button>
        {action}
      </div>
      <div id={detailsId} className={styles.mcpDetails} hidden={!expanded}>
        {integration.checkedAt && (
          <div className={styles.mcpDiagnostics}>
            <div className={styles.diagnostics}>
              <time dateTime={integration.checkedAt}>{checkTime(integration.checkedAt, en)}</time>
              {integration.detail && <p>{integration.detail}</p>}
              {integration.recovery && <p>{integration.recovery}</p>}
            </div>
          </div>
        )}
        <SettingsRow title={en ? "Connection" : "连接模式"}>
          {en ? "Local MCP · project context" : "本地 MCP · 项目上下文"}
        </SettingsRow>
        {engines.length > 0 && (
          <SettingsRow title={en ? "Agent integration" : "关联引擎"}>{engines.join(" / ")}</SettingsRow>
        )}
      </div>
    </div>
  );
}

function ProfileForm({
  agent,
  en,
  editable,
  disabled,
  onActivity,
  onSave,
}: {
  agent: ConfiguredAgent;
  en: boolean;
  editable: boolean;
  disabled: boolean;
  onActivity: (state: typeof idleEditor) => void;
  onSave: (model: string) => void;
}) {
  const [draft, setDraft] = useState(agent.model);
  const dirty = editable && draft !== agent.model;
  useEditorActivity(dirty, false, onActivity);
  return (
    <form
      className={styles.panel}
      onSubmit={(event) => {
        event.preventDefault();
        if (dirty && !disabled && draft.trim()) onSave(draft.trim());
      }}
    >
      <div className={styles.settingRow}>
        <span>{en ? "Default model" : "默认模型"}</span>
        {editable ? (
          <div className={styles.settingControl}>
            <AutocompleteInput
              ariaLabel={en ? "Default model" : "默认模型"}
              suggestionsLabel={en ? "Show model suggestions" : "显示模型建议"}
              options={agent.models.map((model) => ({
                value: model.id,
                label: model.label,
              }))}
              value={draft}
              onChange={setDraft}
              disabled={disabled}
              maxLength={160}
            />
          </div>
        ) : (
          <span>
            {agent.model ||
              localeText(
                en,
                "跟随本机运行时默认值",
                "Follow the local runtime default",
              )}
          </span>
        )}
      </div>
      {editable && (
        <FormActions
          en={en}
          dirty={dirty}
          disabled={disabled}
          invalid={!draft.trim()}
          reset={() => setDraft(agent.model)}
        />
      )}
    </form>
  );
}
