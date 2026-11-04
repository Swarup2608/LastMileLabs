'use client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MotionConfig } from 'motion/react';
import { useState } from 'react';
import { AppToaster } from './toaster';

export function Providers({ children }: { children: React.ReactNode }) {
  const [qc] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { staleTime: 20_000, refetchOnWindowFocus: false, retry: (n, e) => ((e as { status?: number }).status ?? 500) >= 500 && n < 1 },
        },
      }),
  );
  return (
    <QueryClientProvider client={qc}>
      {/* reducedMotion="user": every Motion transition becomes instant under prefers-reduced-motion (handoff §4). */}
      <MotionConfig reducedMotion="user">
        {children}
        <AppToaster />
      </MotionConfig>
    </QueryClientProvider>
  );
}
