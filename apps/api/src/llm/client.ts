// LLM wrapper (STACK §4): Azure OpenAI v1 endpoint via the plain OpenAI client; 15 s timeout, 2 retries,
// cache (Redis L1 → Mongo llm_cache), breaker (3 failures → open 60 s), strict JSON schema output re-parsed with zod.
// Off when endpoint/key/deployment is blank: callers fall back to deterministic code.
import OpenAI from 'openai';
import type { ZodType } from 'zod';
import { env } from '../config/env';
import { cols } from '../db/client';
import { sha256 } from '../lib/ids';
import { logger } from '../lib/logger';
import { cacheGet, cacheSet } from '../redis/client';

export type LlmTask = 'intake' | 'allocation' | 'explainer' | 'notification';

export interface LlmConfig {
  endpoint: string | null;
  apiKey: string | null;
  deployment: string | null;
  timeoutMs: number;
  maxRetries: number;
}

let config: LlmConfig = {
  endpoint: env.AZURE_OPENAI_ENDPOINT,
  apiKey: env.AZURE_OPENAI_API_KEY,
  deployment: env.AZURE_OPENAI_DEPLOYMENT,
  timeoutMs: env.LLM_TIMEOUT_MS,
  maxRetries: env.LLM_MAX_RETRIES,
};
let client: OpenAI | null = null;
let consecutiveFailures = 0;
let breakerOpenUntil = 0;

/** Tests point this at a stub server (BLUEPRINT §4 "Fake LLM"). */
export function configureLlm(c: Partial<LlmConfig>): void {
  config = { ...config, ...c };
  client = null;
  consecutiveFailures = 0;
  breakerOpenUntil = 0;
}

export const llmConfigured = () => !!(config.endpoint && config.apiKey && config.deployment);
export const breakerOpen = () => Date.now() < breakerOpenUntil;
export function llmHealth(): 'enabled' | 'disabled' | 'degraded' {
  if (!llmConfigured()) return 'disabled';
  return breakerOpen() ? 'degraded' : 'enabled';
}

const MAX_TOKENS: Record<LlmTask, number> = {
  intake: env.LLM_MAX_OUTPUT_TOKENS_INTAKE,
  allocation: env.LLM_MAX_OUTPUT_TOKENS_ALLOCATION,
  explainer: env.LLM_MAX_OUTPUT_TOKENS_EXPLAINER,
  notification: env.LLM_MAX_OUTPUT_TOKENS_NOTIFICATION,
};

export class LlmUnavailable extends Error {
  constructor(readonly reason: 'disabled' | 'breaker_open' | 'error') {
    super(`LLM unavailable: ${reason}`);
  }
}
export class LlmSchemaInvalid extends Error {}

export interface LlmRequest<T> {
  task: LlmTask;
  promptVersion: string;
  system: string;
  user: string;
  jsonSchema: Record<string, unknown>;
  schema: ZodType<T>;
}

export interface LlmResult<T> {
  mode: 'llm' | 'cache';
  value: T;
}

function getClient(): OpenAI {
  client ??= new OpenAI({
    baseURL: `${config.endpoint!.replace(/\/+$/, '')}/openai/v1/`,
    apiKey: config.apiKey!,
    timeout: config.timeoutMs,
    maxRetries: config.maxRetries,
  });
  return client;
}

/**
 * Runs one structured task. Throws LlmUnavailable (off, breaker open, transport error) or LlmSchemaInvalid
 * (response not valid JSON / fails zod). Only schema-valid outputs are cached.
 */
export async function runTask<T>(req: LlmRequest<T>): Promise<LlmResult<T>> {
  if (!llmConfigured()) throw new LlmUnavailable('disabled');
  if (breakerOpen()) throw new LlmUnavailable('breaker_open');
  const cacheKey = sha256(`${req.task}|${req.promptVersion}|${config.deployment}|${req.system}\n${req.user}`);
  const l1 = await cacheGet<T>(`llm:${cacheKey}`);
  if (l1 !== undefined) {
    const p = req.schema.safeParse(l1);
    if (p.success) return { mode: 'cache', value: p.data };
  }
  const l2 = await cols.llmCache().findOne({ _id: cacheKey, expires_at: { $gt: new Date() } });
  if (l2) {
    const p = req.schema.safeParse(l2.value);
    if (p.success) {
      await cacheSet(`llm:${cacheKey}`, p.data, env.LLM_CACHE_REDIS_TTL_S);
      return { mode: 'cache', value: p.data };
    }
  }
  let content: string | null | undefined;
  try {
    const res = await getClient().chat.completions.create({
      model: config.deployment!,
      messages: [
        { role: 'system', content: req.system },
        { role: 'user', content: req.user },
      ],
      max_completion_tokens: MAX_TOKENS[req.task],
      response_format: { type: 'json_schema', json_schema: { name: `${req.task}_output`, strict: true, schema: req.jsonSchema } },
    });
    content = res.choices?.[0]?.message?.content;
    logger.info({ task: req.task, usage: res.usage }, 'llm call');
    consecutiveFailures = 0;
  } catch (e) {
    consecutiveFailures++;
    if (consecutiveFailures >= 3) {
      breakerOpenUntil = Date.now() + 60_000;
      consecutiveFailures = 0;
      logger.warn('llm breaker open for 60 s');
    }
    logger.warn({ task: req.task, err: (e as Error).message }, 'llm call failed');
    throw new LlmUnavailable('error');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(content ?? '');
  } catch {
    throw new LlmSchemaInvalid('LLM output is not JSON');
  }
  const p = req.schema.safeParse(parsed);
  if (!p.success) throw new LlmSchemaInvalid('LLM output failed schema validation');
  const now = new Date();
  await cols
    .llmCache()
    .updateOne(
      { _id: cacheKey },
      { $set: { task: req.task, prompt_version: req.promptVersion, value: p.data, created_at: now, expires_at: new Date(now.getTime() + env.LLM_CACHE_TTL_DAYS * 86400000) } },
      { upsert: true },
    );
  await cacheSet(`llm:${cacheKey}`, p.data, env.LLM_CACHE_REDIS_TTL_S);
  return { mode: 'llm', value: p.data };
}
