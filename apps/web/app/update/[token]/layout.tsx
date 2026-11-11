import type { Metadata } from 'next';

// Public, no shell, never indexed; the token must not leak as a referrer (next.config.ts headers do the same).
export const metadata: Metadata = { title: 'Update your order', robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default function UpdateLayout({ children }: { children: React.ReactNode }) {
  return children;
}
