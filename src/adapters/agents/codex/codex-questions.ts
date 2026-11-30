import * as z from "zod/v4";
import type { AgentQuestion, AgentQuestionAnswers } from "../../../domain/agents/agent-question.js";

const blockingQuestions = z.array(z.object({
  id: z.string().min(1), header: z.string().optional(), question: z.string().min(1),
  isOther: z.boolean().optional(), isSecret: z.boolean().optional(),
  options: z.array(z.object({ label: z.string().min(1), description: z.string().optional() })).nullish(),
})).min(1);

export function codexInputQuestions(input: unknown): AgentQuestion[] {
  const result = blockingQuestions.safeParse(input);
  if (!result.success || new Set(result.data.map(question => question.id)).size !== result.data.length) return [];
  return result.data.map(question => ({
    id: question.id, text: question.question, secret: question.isSecret,
    allowCustom: question.isOther,
    options: (question.options ?? []).map(option => ({ ...option, value: option.label })),
  }));
}

const asyncQuestions = z.array(z.object({
  title: z.string().min(1),
  options: z.array(z.string().min(1)).nullish(),
})).min(1);

export function codexAsyncQuestions(input: unknown): AgentQuestion[] {
  const result = asyncQuestions.safeParse(input);
  if (!result.success) return [];
  return result.data.map((question, index) => ({
    id: String(index), text: question.title, allowCustom: true,
    options: (question.options ?? []).map(label => ({ value: label, label })),
  }));
}

const replyStart = "<send_user_message_question_reply>\n";
const replyEnd = "\n</send_user_message_question_reply>";
const replyEntries = z.array(z.object({ answer: z.string(), question: z.string(), questionItemId: z.string() })).min(1);

export function codexAsyncQuestionReply(itemId: string, questions: AgentQuestion[], answers: AgentQuestionAnswers) {
  const reply = questions.map((question, index) => ({
    question: question.text, answer: answers[question.id][0],
    questionItemId: JSON.stringify(["request_user_input_async", itemId, index]),
  }));
  return replyStart + JSON.stringify(reply).replaceAll("<", "\\u003c") + replyEnd;
}

export function summarizeCodexQuestionReply(text: string) {
  if (!text.startsWith(replyStart) || !text.endsWith(replyEnd)) return text;
  try {
    const reply = replyEntries.safeParse(JSON.parse(text.slice(replyStart.length, -replyEnd.length)));
    if (reply.success) return reply.data.map(item => [item.question, item.answer].join("\n")).join("\n\n");
  } catch {
    // A normal user message can contain an incomplete envelope.
  }
  return text;
}
