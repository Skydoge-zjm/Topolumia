export interface AgentQuestionOption {
  value: string;
  label: string;
  description?: string;
}

export interface AgentQuestion {
  id: string;
  text: string;
  options: AgentQuestionOption[];
  multiple?: boolean;
  allowCustom?: boolean;
  secret?: boolean;
  required?: boolean;
  minChoices?: number;
  maxChoices?: number;
}

export interface AgentQuestionRequest {
  requestId: string;
  title?: string;
  questions: AgentQuestion[];
  blocking: boolean;
  turnId?: string | null;
}

export type AgentQuestionAnswers = Record<string, string[]>;
export type AgentQuestionStatus = "answered" | "skipped" | "expired";

export function questionAnswersValid(questions: AgentQuestion[], answers: unknown): answers is AgentQuestionAnswers {
  if (!answers || typeof answers !== "object" || Array.isArray(answers)) return false;
  const known = new Set(questions.map(question => question.id));
  if (Object.keys(answers).some(id => !known.has(id))) return false;
  return questions.every(question => {
    const values = Object.hasOwn(answers, question.id) ? (answers as AgentQuestionAnswers)[question.id] : [];
    const min = question.required === false ? 0 : Math.max(1, question.minChoices ?? 0);
    const max = question.multiple ? question.maxChoices ?? Infinity : 1;
    return Array.isArray(values) && (values.length === 0 || values.length >= (question.minChoices ?? 0)) &&
      values.length >= min && values.length <= max && new Set(values).size === values.length &&
      values.every(value => typeof value === "string" && Boolean(value.trim()) && value.length <= 10_000 &&
        (question.allowCustom || !question.options.length || question.options.some(option => option.value === value)));
  });
}

export function visibleQuestionAnswers(questions: AgentQuestion[], answers: AgentQuestionAnswers): AgentQuestionAnswers {
  return Object.fromEntries(questions.flatMap(question => !question.secret && Object.hasOwn(answers, question.id)
    ? [[question.id, answers[question.id]]] : []));
}
