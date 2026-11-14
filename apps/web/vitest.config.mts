import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

const here = path.dirname(fileURLToPath(import.meta.url));

// Component and screen tests (jsdom + Testing Library). API calls are answered by the app's own MSW handlers
// (mocks/), in-process, exactly as `npm run dev:mocks` does, so screens are tested against the contract-shaped mocks.
export default defineConfig({
  plugins: [react()],
  resolve: { alias: { '@': here } },
  define: { 'process.env.NEXT_PUBLIC_USE_MOCKS': JSON.stringify('true') },
  test: {
    environment: 'jsdom',
    setupFiles: ['./tests/unit/setup.ts'],
    include: ['tests/unit/**/*.test.{ts,tsx}'],
    css: false,
    testTimeout: 20_000,
    hookTimeout: 20_000,
    coverage: {
      provider: 'v8',
      reportsDirectory: './coverage',
      reporter: ['text-summary', 'json-summary', 'html'],
      include: ['app/**/*.{ts,tsx}', 'components/**/*.{ts,tsx}', 'lib/**/*.{ts,tsx}', 'mocks/**/*.{ts,tsx}', 'proxy.ts'],
      exclude: ['lib/api/schema.gen.ts', 'lib/design-tokens.ts', 'components/landing/IndiaNetwork.tsx', 'components/landing/network-data.ts', '**/*.d.ts'],
    },
  },
});
