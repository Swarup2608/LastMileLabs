'use client';
import { motion } from 'motion/react';
import { forwardRef, useId } from 'react';
import { PiStamp } from 'react-icons/pi';
import { DUR, EASE } from '@/lib/motion';

/**
 * SealButton: the human-authority action (approve notice, send fix request now). Ink fill, accent ring, stamp glyph,
 * the actor printed below. Disabled states explain why via aria-describedby (handoff §1, §6).
 */
export const SealButton = forwardRef<HTMLButtonElement, {
  children: React.ReactNode; note?: React.ReactNode; disabledReason?: string | null; onClick?: () => void; icon?: React.ReactNode; small?: boolean; busy?: boolean; align?: 'left' | 'right';
}>(function SealButton({ children, note, disabledReason, onClick, icon, small, busy, align = 'left' }, ref) {
  const id = useId();
  const disabled = !!disabledReason || busy;
  return (
    <div style={{ textAlign: align }}>
      <motion.button
        ref={ref}
        type="button"
        className={`seal${small ? ' seal-sm' : ''}`}
        disabled={disabled}
        aria-busy={busy || undefined}
        aria-describedby={id}
        onClick={onClick}
        whileTap={disabled ? undefined : { scale: 0.98, transition: { duration: DUR.instant, ease: EASE } }}
      >
        {icon ?? <PiStamp aria-hidden />}
        {children}
      </motion.button>
      <p className="seal-note" id={id}>{disabledReason ?? note}</p>
    </div>
  );
});

/** Segmented radio group (`.seg`), keyboard-native radios. */
export function Seg<T extends string>({ label, name, value, options, onChange }: { label: string; name: string; value: T; options: { value: T; label: React.ReactNode }[]; onChange: (v: T) => void }) {
  return (
    <div className="seg" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <label key={o.value}>
          <input type="radio" name={name} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} />
          {o.label}
        </label>
      ))}
    </div>
  );
}

/** Roving-tabindex tabs (arrow keys), handoff §6. */
export function Tabs<T extends string>({ label, tabs, value, onChange, idPrefix, style }: { label: string; tabs: { value: T; label: React.ReactNode }[]; value: T; onChange: (v: T) => void; idPrefix: string; style?: React.CSSProperties }) {
  return (
    <div className="tabs" role="tablist" aria-label={label} style={style}>
      {tabs.map((t, i) => (
        <button
          key={t.value}
          role="tab"
          type="button"
          id={`${idPrefix}-tab-${t.value}`}
          aria-selected={value === t.value}
          aria-controls={`${idPrefix}-panel`}
          tabIndex={value === t.value ? 0 : -1}
          onClick={() => onChange(t.value)}
          onKeyDown={(e) => {
            if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
            const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
            onChange(next.value);
            document.getElementById(`${idPrefix}-tab-${next.value}`)?.focus();
          }}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}
