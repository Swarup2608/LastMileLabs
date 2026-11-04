// Motion timings from tokens.json → motion (lib/design-tokens.ts), in the shapes Motion expects.
import { motion as M } from './design-tokens';

const bezier = (s: string) => s.match(/[\d.]+/g)!.map(Number) as [number, number, number, number];
export const EASE = bezier(M.ease.standard);
export const EASE_EXIT = bezier(M.ease.exit);
export const DUR = {
  instant: M.duration.instant / 1000,
  fast: M.duration.fast / 1000,
  base: M.duration.base / 1000,
  highlight: M.duration.highlight / 1000,
};
export const STAGGER = { step: M.stagger.step / 1000, max: M.stagger.maxItems };
