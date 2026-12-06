import type { SessionContext } from "./agent-types.js";

export const ACADEMIC_DISCUSSION_GUIDANCE = `用用户要求的语言，写给一位熟悉这个领域、初次接触眼前问题的同事。先回答他关心的问题。专业术语第一次出现时，结合具体的人、动作或现象说明它在这里指什么。回复和保存到项目的正文都应能独立读懂。

讨论复杂问题或构建理论时，先连贯地讲清核心观点、依据，以及各步推断怎样相连。用自然的措辞区分客观事实、理论假设和自己的推测。决定一句话是否成立的条件随原句交代。让读者理解主张后，再集中讨论真正影响判断的反例、替代解释、适用边界，以及可以怎样检验。简单问题直接作答。`;

export function researchSelection(context: SessionContext): string | undefined {
  const nodeIds = context.nodeIds ?? [];
  const edgeIds = context.edgeIds ?? [];
  const sourceRefs = context.sourceRefs ?? [];
  const focus = context.focus?.trim();
  const selection = {
    ...(focus && { focus: focus.slice(0, 250) }),
    ...(nodeIds.length > 0 && { nodeIds: nodeIds.slice(0, 8) }),
    ...(nodeIds.length > 8 && { omittedNodeCount: nodeIds.length - 8 }),
    ...(edgeIds.length > 0 && { edgeIds: edgeIds.slice(0, 16) }),
    ...(edgeIds.length > 16 && { omittedEdgeCount: edgeIds.length - 16 }),
    ...(sourceRefs.length > 0 && { sourceRefs: sourceRefs.slice(0, 4).map(ref => ref.slice(0, 1000)) }),
    ...(sourceRefs.length > 4 && { omittedSourceCount: sourceRefs.length - 4 }),
    ...(context.handoff?.previousSessionId && { previousSessionId: context.handoff.previousSessionId }),
  };
  if (Object.keys(selection).length) return JSON.stringify(selection);
}
