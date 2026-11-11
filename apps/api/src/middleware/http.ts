// Envelope + strict parsing helpers (STACK "Conventions"): success `{ data, meta }`, error `{ error: { code, message,
// details } }`. Query and body are parsed with strict zod schemas, so no client object reaches a Mongo filter.
import type { ErrorRequestHandler, Request, RequestHandler, Response } from 'express';
import { ZodError, type ZodType, z } from 'zod';
import type { LlmMode, Meta } from '../domain';
import { AppError, validationError } from '../lib/errors';
import { logger } from '../lib/logger';
import { refData } from '../services/refdata';
import { requestId } from './auth';

export function parse<T>(schema: ZodType<T>, value: unknown, where: 'body' | 'query' | 'params' = 'body'): T {
  const r = schema.safeParse(value ?? (where === 'body' ? undefined : {}));
  if (!r.success) throw validationError(r.error, `Invalid request ${where}`);
  return r.data;
}

/** Path ids that do not match the documented pattern are reported as NOT_FOUND (the contract lists 404, not 400). */
export function pathId(schema: ZodType<string>, value: unknown, what: string): string {
  const r = schema.safeParse(value);
  if (!r.success) throw new AppError('NOT_FOUND', `${what} not found`);
  return r.data;
}

export async function meta(req: Request, extra: Partial<Meta> = {}): Promise<Meta> {
  let rules_version = 'unknown';
  try {
    rules_version = (await refData()).rules.version;
  } catch {
    /* DB down: health reports it */
  }
  return { rules_version, request_id: requestId(req), ...extra };
}

export async function send<T>(req: Request, res: Response, data: T, opts: { status?: number; meta?: Partial<Meta>; llm_mode?: LlmMode } = {}): Promise<void> {
  const m = await meta(req, { ...(opts.llm_mode ? { llm_mode: opts.llm_mode } : {}), ...opts.meta });
  res.status(opts.status ?? 200).json({ data, meta: m });
}

export const notFoundRoute: RequestHandler = (req) => {
  throw new AppError('NOT_FOUND', `No route ${req.method} ${req.path}`);
};

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  void _next;
  let e: AppError;
  if (err instanceof AppError) e = err;
  else if (err instanceof ZodError) e = validationError(err);
  else if ((err as { type?: string }).type === 'entity.parse.failed') e = new AppError('VALIDATION_ERROR', 'Request body is not valid JSON', [{ path: '', message: 'malformed JSON' }]);
  else if ((err as { type?: string }).type === 'entity.too.large') e = new AppError('VALIDATION_ERROR', 'Request body is too large', [{ path: '', message: 'too large' }]);
  else if ((err as { status?: number }).status === 404) e = new AppError('NOT_FOUND', 'Not found');
  else {
    logger.error({ err: { message: (err as Error)?.message, name: (err as Error)?.name, code: (err as { code?: unknown })?.code }, request_id: requestId(req) }, 'unhandled error');
    e = new AppError('INTERNAL', 'Something went wrong; the error has been logged', { request_id: requestId(req) });
  }
  if (res.headersSent) return;
  res.status(e.status).json({ error: { code: e.code, message: e.message, ...(e.details !== undefined ? { details: e.details } : {}) } });
};

export const emptyBody = z.union([z.undefined(), z.strictObject({})]);
