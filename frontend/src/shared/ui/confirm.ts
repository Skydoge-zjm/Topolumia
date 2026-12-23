/** An in-app confirmation request; the ConfirmHost renders it in the workbench theme and language. */
export type ConfirmRequest = {
  title: string;
  body?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "danger" | "default";
};
type Pending = ConfirmRequest & {
  origin: HTMLElement | null;
  resolve: (accepted: boolean) => void;
};

let pending: Pending | null = null;
const listeners = new Set<() => void>();
const publish = () => { for (const listener of listeners) listener(); };

export function confirmAction(request: ConfirmRequest, signal?: AbortSignal): Promise<boolean> {
  if (pending || signal?.aborted) return Promise.resolve(false);
  const origin = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  return new Promise(resolve => {
    const abort = () => settleConfirm(next, false);
    const next: Pending = {
      ...request,
      origin,
      resolve: accepted => {
        signal?.removeEventListener("abort", abort);
        resolve(accepted);
      },
    };
    pending = next;
    signal?.addEventListener("abort", abort, { once: true });
    publish();
  });
}

export function confirmDiscard(en: boolean, body?: string, signal?: AbortSignal) {
  return confirmAction({
    title: en ? "Discard unsaved changes?" : "放弃未保存的修改？",
    body: body ?? (en ? "Your edits on this page have not been saved." : "当前页面的修改尚未保存。"),
    confirmLabel: en ? "Discard" : "放弃修改",
    cancelLabel: en ? "Keep editing" : "继续编辑",
    tone: "danger",
  }, signal);
}

export function settleConfirm(request: Pending, accepted: boolean) {
  if (pending !== request) return;
  pending = null;
  publish();
  request.resolve(accepted);
}

export const subscribeConfirm = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const currentConfirm = () => pending;
