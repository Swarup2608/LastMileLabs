'use client';
// shadcn/ui-style Dialog on radix-ui (focus trap, Esc, focus return to the trigger), styled with the
// Dispatch Ledger tokens (radius lg, e3, scrim fade + 6 px rise, 200 ms; handoff §1 ApprovalDialog).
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
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="scrim" />
        <D.Content className="dialog" aria-describedby={description ? undefined : undefined}>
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
