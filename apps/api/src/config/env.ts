// Single read point for configuration (STACK Conventions "Env vars", BLUEPRINT §11 auth addendum).
// Validated at boot; the process fails fast on a missing or malformed value.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

export const API_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const REPO_ROOT = path.resolve(API_ROOT, '../..');

// Load the repo-root .env without overriding variables already set (tests and hosts win).
const dotenv = path.join(REPO_ROOT, '.env');
if (process.env.NODE_ENV !== 'test' && existsSync(dotenv)) process.loadEnvFile(dotenv);

const bool = z
  .enum(['true', 'false', '1', '0', ''])
  .optional()
  .transform((v) => v === 'true' || v === '1');
const int = (def: number) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === '' ? def : Number(v)))
    .pipe(z.number().int().nonnegative());
const optStr = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() ? v.trim() : null));

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: int(4000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  MONGODB_URI: z.string().min(1),
  MONGODB_DB: z.string().min(1).default('lml'),
  DATA_DIR: z.string().default('../../last_mile_labs'),
  CORS_ORIGIN: z
    .string()
    .default('http://localhost:3000')
    .transform((s) => s.split(',').map((x) => x.trim()).filter(Boolean)),
  PUBLIC_WEB_URL: z.string().url().default('http://localhost:3000'),
  API_ORIGIN: z.string().optional(),
  SESSION_SECRET: z.string().min(32, 'SESSION_SECRET must be at least 32 characters'),
  UPDATE_TOKEN_SECRET: z.string().min(32, 'UPDATE_TOKEN_SECRET must be at least 32 characters'),
  TICK_SECRET: z.string().min(16, 'TICK_SECRET must be at least 16 characters'),
  INTAKE_API_TOKEN: z.string().min(24, 'INTAKE_API_TOKEN must be at least 24 characters'),
  AZURE_OPENAI_ENDPOINT: optStr,
  AZURE_OPENAI_API_KEY: optStr,
  AZURE_OPENAI_DEPLOYMENT: optStr,
  LLM_TIMEOUT_MS: int(15000),
  LLM_MAX_RETRIES: int(2),
  LLM_MAX_INPUT_CHARS: int(12000),
  LLM_MAX_OUTPUT_TOKENS_INTAKE: int(800),
  LLM_MAX_OUTPUT_TOKENS_ALLOCATION: int(400),
  LLM_MAX_OUTPUT_TOKENS_NOTIFICATION: int(400),
  LLM_MAX_OUTPUT_TOKENS_EXPLAINER: int(250),
  LLM_CACHE_TTL_DAYS: int(30),
  LLM_CACHE_REDIS_TTL_S: int(86400),
  REDIS_URL: optStr,
  REDIS_KEY_PREFIX: z.string().default('lml:'),
  QUEUE_ENABLED: z
    .string()
    .optional()
    .transform((v) => v !== 'false'),
  SEED_RANDOM_SEED: int(20261104),
  ALLOW_CLOCK_OVERRIDE: bool,
  SWEEP_INTERVAL_MS: int(60000),
  // Reverse-proxy hops in front of the API (Express `trust proxy`). 1 = Render only; 2 = browser → Vercel rewrite →
  // Render, so per-IP limits key on the real client instead of a shared Vercel egress IP.
  TRUST_PROXY: int(1),
});

export type Env = z.infer<typeof EnvSchema>;

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
const isLoopback = (u: string): boolean => {
  try {
    return LOOPBACK.has(new URL(u).hostname);
  } catch {
    return false;
  }
};

/**
 * ALLOW_CLOCK_OVERRIDE lets X-Tick-Secret holders move "now" (token/session expiry, fix-request deadlines). It is a
 * test-only switch: refused with NODE_ENV=production and also whenever the web origin is not loopback, so a deployed
 * host that forgot NODE_ENV (it defaults to development) still cannot boot with it (security finding SEC-06).
 */
export function assertClockOverrideAllowed(e: Pick<Env, 'NODE_ENV' | 'ALLOW_CLOCK_OVERRIDE' | 'PUBLIC_WEB_URL' | 'CORS_ORIGIN'>): void {
  if (!e.ALLOW_CLOCK_OVERRIDE) return;
  if (e.NODE_ENV === 'production') throw new Error('ALLOW_CLOCK_OVERRIDE must not be enabled when NODE_ENV=production');
  if (!isLoopback(e.PUBLIC_WEB_URL) || !e.CORS_ORIGIN.every(isLoopback)) {
    throw new Error('ALLOW_CLOCK_OVERRIDE is only allowed when PUBLIC_WEB_URL and CORS_ORIGIN are loopback (local tests)');
  }
}

function load(): Env {
  const parsed = EnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${lines}\nSee .env.example.`);
  }
  assertClockOverrideAllowed(parsed.data);
  return parsed.data;
}

export const env: Env = load();
export const dataDir = (): string => path.resolve(API_ROOT, env.DATA_DIR);
