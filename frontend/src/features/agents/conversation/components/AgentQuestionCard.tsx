import { useId, useState } from "react";
import { CircleHelp } from "lucide-react";
import {
  questionAnswersValid,
  type AgentQuestionAnswers,
  type AgentQuestionRequest,
} from "@domain/agents/agent-question";
import styles from "./AgentQuestionCard.module.css";

export function AgentQuestionCard({ request, status, answers, en, onReply }: {
  request: AgentQuestionRequest;
  status?: string;
  answers?: AgentQuestionAnswers;
  en: boolean;
  onReply?: (id: string, answers: AgentQuestionAnswers | null) => Promise<void>;
}) {
  const formId = useId();
  const [selected, setSelected] = useState(new Map<string, string[]>());
  const [custom, setCustom] = useState(new Map<string, string>());
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const pending = status === "pending";
  const draft = Object.fromEntries(request.questions.map(question => [
    question.id,
    [...(selected.get(question.id) ?? []), ...(custom.get(question.id)?.trim() ? [custom.get(question.id)!.trim()] : [])],
  ]));
  const canSubmit = pending && !submitting && questionAnswersValid(request.questions, draft);

  async function reply(value: AgentQuestionAnswers | null) {
    if (!onReply || submitting || !pending) return;
    setError("");
    setSubmitting(true);
    try {
      await onReply(request.requestId, value);
      setSelected(new Map());
      setCustom(new Map());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : en ? "Could not send the answer." : "发送回答失败。");
    } finally {
      setSubmitting(false);
    }
  }

  const statusText = status === "answered" ? (en ? "Answered" : "已回答")
    : status === "skipped" ? (en ? "Skipped" : "已略过")
      : status === "expired" ? (en ? "Expired" : "已失效") : null;

  return (
    <section className={styles.card} aria-labelledby={formId + "-title"} data-message-key={"question:" + request.requestId}>
      <div className={styles.heading}>
        <CircleHelp size={16} aria-hidden />
        <h3 id={formId + "-title"}>{request.title || (en ? "Agent question" : "Agent 提问")}</h3>
        {statusText && <span className={styles.status}>{statusText}</span>}
      </div>
      {pending ? (
        <form className={styles.form} onSubmit={event => {
          event.preventDefault();
          if (canSubmit) void reply(draft);
        }}>
          {request.questions.map((question, index) => (
            <fieldset key={question.id} className={styles.field} disabled={submitting || !onReply}>
              <legend>{question.text}</legend>
              {question.options.map(option => {
                const values = selected.get(question.id) ?? [];
                const checked = values.includes(option.value);
                return (
                  <label className={styles.option} key={option.value}>
                    <input
                      name={formId + "-" + index}
                      type={question.multiple ? "checkbox" : "radio"}
                      checked={checked}
                      onChange={() => {
                        const next = question.multiple
                          ? (checked ? values.filter(value => value !== option.value) : [...values, option.value])
                          : [option.value];
                        setSelected(previous => new Map(previous).set(question.id, next));
                        if (!question.multiple) setCustom(previous => new Map(previous).set(question.id, ""));
                      }}
                    />
                    <span>
                      {option.label}
                      {option.description && <small>{option.description}</small>}
                    </span>
                  </label>
                );
              })}
              {(question.allowCustom || !question.options.length) && (
                <label className={styles.custom}>
                  <span>{question.options.length ? (en ? "Your own answer" : "自定义回答") : (en ? "Your answer" : "你的回答")}</span>
                  <input
                    type={question.secret ? "password" : "text"}
                    autoComplete="off"
                    maxLength={10_000}
                    value={custom.get(question.id) ?? ""}
                    onChange={event => {
                      setCustom(previous => new Map(previous).set(question.id, event.target.value));
                      if (!question.multiple) setSelected(previous => new Map(previous).set(question.id, []));
                    }}
                  />
                </label>
              )}
              {question.multiple && (question.maxChoices !== undefined || (question.minChoices ?? 0) > 1) && (
                <small className={styles.status}>{en
                  ? [question.minChoices && "At least " + question.minChoices, question.maxChoices !== undefined && "up to " + question.maxChoices].filter(Boolean).join(" · ")
                  : [(question.minChoices ?? 0) > 1 && "至少选 " + question.minChoices + " 项", question.maxChoices !== undefined && "最多选 " + question.maxChoices + " 项"].filter(Boolean).join(" · ")}</small>
              )}
            </fieldset>
          ))}
          {error && <p className={styles.error} role="alert">{error}</p>}
          {onReply && <div className={styles.actions}>
            <button type="button" className="button" disabled={submitting} onClick={() => void reply(null)}>{en ? "Skip" : "略过"}</button>
            <button type="submit" className="button primary" disabled={!canSubmit}>
              {submitting ? (en ? "Sending…" : "发送中…") : (en ? "Submit answers" : "提交回答")}
            </button>
          </div>}
        </form>
      ) : (
        <div className={styles.history}>
          {request.questions.map(question => {
            const values = answers && Object.hasOwn(answers, question.id) ? answers[question.id] : [];
            return <div key={question.id}>
              <p>{question.text}</p>
              {status === "answered" && question.secret && <small>{en ? "Answer hidden" : "回答已隐藏"}</small>}
              {values.length > 0 && <small>{values.map(value => question.options.find(option => option.value === value)?.label ?? value).join(en ? ", " : "、")}</small>}
            </div>;
          })}
        </div>
      )}
    </section>
  );
}
