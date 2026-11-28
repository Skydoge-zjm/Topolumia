import { AppError } from "../../lib/errors.js";
import type { ResearchActor } from "../../domain/research/types.js";
import type { ResearchCommandService } from "./research-command-service.js";

const marker = "onboarding-examples";

export function seedOnboardingExamples(commands: ResearchCommandService, actor: ResearchActor) {
  if (commands.store.get("settings", marker)) return;
  const graph = commands.formalTopology();
  if (graph.nodes.length || graph.groups.length || commands.store.all("nodes").length || commands.store.all("candidates").length) {
    throw new AppError("ONBOARDING_EXAMPLES_UNAVAILABLE", "项目已有研究内容，请取消勾选示例数据后继续。", { status: 409 });
  }

  const reason = "创建合成引导示例 · Add onboarding examples";
  commands.mutate(() => {
    const examples = commands.changes.direct([
      {
        op: "addNode", clientRef: "paper", kind: "paper",
        core: { nodeName: "【示例】对照实验的设计 / Example: Designing a controlled study", abstract: "这是合成引导材料，用于演示如何沿文献整理实验。Synthetic onboarding material for exploring the relationship between a paper and an experiment." },
      },
      {
        op: "addNode", clientRef: "experiment", kind: "experiment",
        core: { nodeName: "【示例】记录一次对照 / Example: Plan a comparison", summary: "对比两个方案并记录可复现的设置。Compare two approaches and record reproducible settings." },
      },
      { op: "addEdge", clientRef: "relation", edge: { from: { kind: "node", id: "@paper" }, to: { kind: "node", id: "@experiment" }, type: "supports" } },
    ], actor, reason);
    commands.changes.createCompiled({
      idempotencyKey: marker,
      reason: "【示例】补充对照实验的检查清单 / Example: Add a checklist for the comparison",
      operations: [{
        op: "addNode", clientRef: "note", kind: "note",
        core: { nodeName: "【示例】对照实验检查清单 / Example: Comparison checklist", summary: "写清对照设置、变量和记录计划。Record the controls, variables and reporting plan." },
      }],
    }, actor);
    commands.store.put("settings", marker, { seeded: true });
    return examples.topology;
  }, actor, reason);
}
