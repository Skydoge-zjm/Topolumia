import { Sparkles } from "lucide-react";
import { Skeleton } from "@/shared/ui/LoadingSkeleton";
import { useAgentExecutionLocation } from "../../sessions/agentQueries";

const starters = [
  {
    zh: ["梳理当前研究结构", "梳理当前科研项目的文献、实验和研究笔记，指出主要关联与待办事项。"],
    en: ["Map the research structure", "Summarize the project's papers, experiments and research notes. Identify their main connections and open actions."],
  },
  {
    zh: ["总结近期实验结果", "总结近期实验结果，注明关键指标、对照和证据来源。"],
    en: ["Summarize recent experiments", "Summarize recent experiment results, including key metrics, comparisons and sources."],
  },
  {
    zh: ["检查运行环境与脚本", "检查当前科研环境和项目脚本，说明可用的运行方式与缺失依赖。"],
    en: ["Check the environment and scripts", "Inspect the research environment and project scripts. Identify how to run them and which dependencies are missing."],
  },
];

export function AgentConversationStart({ en, engine, isDefault, ready, starting, onPick }: {
  en: boolean;
  engine?: string;
  isDefault: boolean;
  ready: boolean;
  starting: boolean;
  onPick: (prompt: string) => void;
}) {
  const location = useAgentExecutionLocation();
  const path = location.data?.runnerDirectory;
  const directory = path?.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
  return (
    <div className="agent-start">
      <span className="agent-start-icon" aria-hidden="true"><Sparkles size={18} /></span>
      <h2>{en ? "Start a research conversation" : "开始新的科研会话"}</h2>
      <div className="agent-start-context">
        {engine && <span>{engine}{isDefault && (en ? " (default)" : "（默认）")}</span>}
        {path ? (
          <span title={path}>{en ? "Working directory" : "工作目录"} <code>{directory}</code></span>
        ) : location.isPending ? <Skeleton width={100} /> : null}
      </div>
      {!ready && engine && <p>{en ? "Select an available Agent engine to send." : "请切换到可用的 Agent 引擎后发送。"}</p>}
      <div className="agent-starters">
        {starters.map((starter) => {
          const [title, prompt] = starter[en ? "en" : "zh"];
          return <button key={title} type="button" disabled={starting} onClick={() => onPick(prompt)}>{title}</button>;
        })}
      </div>
    </div>
  );
}
