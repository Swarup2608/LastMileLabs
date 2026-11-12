// Fonts per handoff §0.2 (Newsreader as the variable font so the opsz axis 6..72 is available), exposed as --ff-<family>; app/tokens.css maps them into --font-display/sans/mono.
import { IBM_Plex_Mono, IBM_Plex_Sans, Newsreader } from 'next/font/google';

export const newsreader = Newsreader({ subsets: ['latin'], weight: 'variable', style: ['normal', 'italic'], axes: ['opsz'], variable: '--ff-newsreader', display: 'swap' });
export const plexSans = IBM_Plex_Sans({ subsets: ['latin'], weight: ['400', '500', '600'], variable: '--ff-ibm-plex-sans', display: 'swap' });
export const plexMono = IBM_Plex_Mono({ subsets: ['latin'], weight: ['400', '500', '600'], variable: '--ff-ibm-plex-mono', display: 'swap' });

export const fontVars = `${newsreader.variable} ${plexSans.variable} ${plexMono.variable}`;
