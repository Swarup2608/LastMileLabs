'use client';
// shadcn/ui-style Dialog on radix-ui (focus trap, Esc, focus return to the trigger), styled with the
// Dispatch Ledger tokens (radius lg, e3, scrim fade + 6 px rise, 200 ms; handoff §1 ApprovalDialog).
import { useRef } from 'react';
import { Dialog as D } from 'radix-ui';

export function Dialog({
  open, onOpenChange, title, description, children, footer,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  title: React.ReactNode;
  description?: React.ReactNode;
  children?: React.ReactNode;
  footer: React.ReactNode;
}) {
  // These dialogs are opened from state, not from a <Dialog.Trigger>, so Radix has no trigger to give focus back to
  // and would leave it on <body> (WCAG 2.4.3). Remember the opener and return focus to it when the dialog closes.
  const opener = useRef<HTMLElement | null>(null);
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="scrim" />
        <D.Content
          className="dialog"
          onOpenAutoFocus={() => { opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; }}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            if (opener.current?.isConnected) opener.current.focus();
          }}
        >
          <header>
            <D.Title asChild><h2>{title}</h2></D.Title>
          </header>
          <div className="body">
            {description ? <D.Description asChild><div>{description}</div></D.Description> : <D.Description className="sr-only">{typeof title === 'string' ? title : 'Dialog'}</D.Description>}
            {children}
          </div>
          <footer>{footer}</footer>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

export const DialogClose = D.Close;
