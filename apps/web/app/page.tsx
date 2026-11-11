// S-13 / landing (public, no shell, indexable). The headline is read from getPublicHeadline on the server so the
// numbers are in the first HTML; the 3D hero loads after hydration and never blocks it.
import type { Metadata } from 'next';
import { Landing } from '@/components/landing/Landing';
import { getHeadlineOnServer } from '@/lib/api/server-headline';
import './landing.css';

export const revalidate = 300;

export const metadata: Metadata = {
  title: { absolute: 'Delivery Risk Control Tower · Last Mile Labs' },
  robots: { index: true, follow: true },
};

export default async function LandingPage() {
  const initial = await getHeadlineOnServer();
  return <Landing initial={initial} />;
}
