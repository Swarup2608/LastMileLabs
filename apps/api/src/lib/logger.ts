// Structured JSON logs (pino). Secrets, cookies, passwords, raw email text and tokens are redacted (BLUEPRINT §9).
import pino from 'pino';
import { env } from '../config/env';

export const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-csrf-token"]',
  'req.headers["x-tick-secret"]',
  'res.headers["set-cookie"]',
  '*.password',
  '*.password_hash',
  '*.raw_text',
  '*.token',
  '*.csrf_token',
  'password',
  'raw_text',
  'token',
];

/** Request-log URL: query string dropped and the bearer update token in `/api/public/update/<token>` masked
 *  (the link is a single-use credential; access logs must not hold a replayable copy). */
export const logUrl = (url: string | undefined): string | undefined =>
  url?.split('?')[0].replace(/(\/update\/)[^/]+/i, '$1[redacted]');

export const logger = pino({
  level: env.NODE_ENV === 'test' ? 'silent' : env.LOG_LEVEL,
  base: { service: 'lml-api' },
  redact: { paths: REDACT_PATHS, censor: '[redacted]' },
});
