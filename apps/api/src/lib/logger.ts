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

export const logger = pino({
  level: env.NODE_ENV === 'test' ? 'silent' : env.LOG_LEVEL,
  base: { service: 'lml-api' },
  redact: { paths: REDACT_PATHS, censor: '[redacted]' },
});
