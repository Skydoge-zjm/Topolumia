import { useRef, useSyncExternalStore } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { useUiStore } from "@/shared/state/ui";
import { currentConfirm, settleConfirm, subscribeConfirm } from "./confirm";

/** Renders the pending confirmation above every other dialog. Mounted once at the application root. */
export function ConfirmHost() {
  const request = useSyncExternalStore(subscribeConfirm, currentConfirm);
  const en = useUiStore(state => state.locale) === "en";
  const cancel = useRef<HTMLButtonElement>(null);
  if (!request) return null;

  return (
    <Dialog.Root open onOpenChange={open => { if (!open) settleConfirm(request, false); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay confirm-dialog-overlay" />
        <Dialog.Content
          className="dialog-content confirm-dialog"
          role="alertdialog"
          translate="no"
          {...(!request.body && { "aria-describedby": undefined })}
          onOpenAutoFocus={event => {
            event.preventDefault();
            cancel.current?.focus();
          }}
          onCloseAutoFocus={event => {
            event.preventDefault();
            if (request.origin?.isConnected) request.origin.focus({ preventScroll: true });
          }}
          onPointerDownOutside={event => event.preventDefault()}
        >
          <Dialog.Title>{request.title}</Dialog.Title>
          {request.body && <Dialog.Description>{request.body}</Dialog.Description>}
          <div className="dialog-actions">
            <button ref={cancel} type="button" className="button" onClick={() => settleConfirm(request, false)}>
              {request.cancelLabel ?? (en ? "Cancel" : "取消")}
            </button>
            <button type="button" className={request.tone === "danger" ? "button danger" : "button primary"} onClick={() => settleConfirm(request, true)}>
              {request.confirmLabel ?? (en ? "Confirm" : "确认")}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
