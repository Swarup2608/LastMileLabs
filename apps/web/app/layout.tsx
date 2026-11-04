import type { Metadata, Viewport } from 'next';
import { fontVars } from './fonts';
import { Providers } from '@/components/providers';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'Delivery Risk Control Tower · Last Mile Labs', template: '%s · Control Tower' },
  description: "Score every order's late-delivery risk before it ships, fix the cause upstream, and tell clients early, with a person approving every notice.",
};

export const viewport: Viewport = { width: 'device-width', initialScale: 1 };

// Theme: light by default; a stored choice (lml-theme) is applied before paint to avoid a flash.
const themeScript = `try{var t=localStorage.getItem('lml-theme');if(t==='dark'||t==='light')document.documentElement.dataset.theme=t}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-IN" data-theme="light" className={fontVars} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
