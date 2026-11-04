'use client';
// react-hot-toast, styled from tokens.json → toast (handoff §3). Phosphor Fill icons are used only here.
import toast, { Toaster } from 'react-hot-toast';
import { PiCheckCircleFill, PiWarningFill, PiXCircleFill } from 'react-icons/pi';
import { toast as T, icons } from '@/lib/design-tokens';

export function AppToaster() {
  return (
    <Toaster
      position={T.position as 'bottom-right'}
      gutter={T.gutter}
      toastOptions={{
        style: {
          background: 'var(--toast-bg)', color: 'var(--toast-fg)', borderRadius: T.radius, padding: '10px 14px',
          fontSize: T.fontSize, lineHeight: `${T.lineHeight}px`, maxWidth: T.maxWidth, boxShadow: 'var(--e2)',
        },
        success: { duration: T.durations.success ?? undefined, icon: <PiCheckCircleFill size={icons.notice} color="var(--toast-success-icon)" aria-hidden /> },
        error: { duration: T.durations.error ?? undefined, icon: <PiXCircleFill size={icons.notice} color="var(--toast-error-icon)" aria-hidden />, ariaProps: { role: 'alert', 'aria-live': 'assertive' } },
        loading: { iconTheme: { primary: 'var(--toast-loading-icon)', secondary: 'var(--border)' } },
      }}
    />
  );
}

/** Custom degraded toast, fired once per session when getHealth.llm flips to degraded (handoff §3). */
export function toastDegraded(message = 'LLM unavailable: parsed with the rule-based extractor. Risk scoring is unaffected.') {
  toast.custom(
    () => (
      <div className="toast-degraded" role="status" aria-live="polite">
        <PiWarningFill aria-hidden />
        <span>{message}</span>
      </div>
    ),
    { id: 'llm-degraded', duration: T.durations.degraded ?? 8000 },
  );
}
