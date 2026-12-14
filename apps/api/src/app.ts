// Express app factory (supertest-able); server.ts connects the DB and listens.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import swaggerUi from 'swagger-ui-express';
import { parse as parseYaml } from 'yaml';
import { CSRF_HEADER } from './domain';
import { REPO_ROOT, env } from './config/env';
import { ulid } from './lib/ids';
import { logUrl, logger } from './lib/logger';
import { errorHandler, notFoundRoute } from './middleware/http';
import { authRouter } from './routes/auth';
import { insightsRouter } from './routes/insights';
import { ordersRouter } from './routes/orders';
import { publicRouter } from './routes/public';
import { referenceRouter } from './routes/reference';
import { systemRouter } from './routes/system';
import { maybeSweep } from './services/system';

export const OPENAPI_PATH = path.join(REPO_ROOT, '.forge/contracts/openapi.yaml');

export function createApp(opts: { sweepOnRequest?: boolean } = {}): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', env.TRUST_PROXY); // hops in front (Render; + Vercel rewrite when TRUST_PROXY=2)
  app.set('query parser', 'simple'); // repeated keys become arrays and fail strict zod; no nested objects

  app.use(
    pinoHttp({
      logger,
      genReqId: (req, res) => {
        const incoming = req.headers['x-request-id'];
        const id = typeof incoming === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(incoming) ? incoming : ulid();
        res.setHeader('X-Request-Id', id);
        return id;
      },
      customLogLevel: (_req, res, err) => (err || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info'),
      serializers: { req: (r) => ({ id: r.id, method: r.method, url: logUrl(r.url) }), res: (r) => ({ statusCode: r.statusCode }) },
    }),
  );
  app.use('/docs', helmet({ contentSecurityPolicy: false }));
  app.use(helmet());
  app.use(
    cors({
      origin: (origin, cb) => cb(null, !origin || env.CORS_ORIGIN.includes(origin)),
      credentials: true,
      allowedHeaders: ['Content-Type', CSRF_HEADER, 'Authorization', 'X-Request-Id'],
      exposedHeaders: ['X-Request-Id', 'Retry-After'],
      methods: ['GET', 'POST', 'PATCH', 'OPTIONS'],
      maxAge: 600,
    }),
  );
  app.use(express.json({ limit: '256kb', strict: true }));
  app.use(cookieParser());
  if (opts.sweepOnRequest ?? env.NODE_ENV !== 'test') {
    app.use('/api', (_req, _res, next) => {
      maybeSweep();
      next();
    });
  }

  app.get('/', (_req, res) => {
    res.json({ name: 'Last Mile Labs Control Tower API', docs: '/docs', health: '/api/health' });
  });
  mountDocs(app);

  app.use(systemRouter);
  app.use(authRouter);
  app.use(publicRouter);
  app.use(referenceRouter);
  app.use(ordersRouter);
  app.use(insightsRouter);

  app.use(notFoundRoute);
  app.use(errorHandler);
  return app;
}

function mountDocs(app: Express): void {
  if (!existsSync(OPENAPI_PATH)) {
    logger.warn({ path: OPENAPI_PATH }, 'openapi.yaml not found; /docs disabled');
    return;
  }
  const text = readFileSync(OPENAPI_PATH, 'utf8');
  const spec = parseYaml(text) as Record<string, unknown>;
  app.get('/docs/openapi.yaml', (_req, res) => {
    res.type('application/yaml').send(text);
  });
  app.get('/docs/openapi.json', (_req, res) => {
    res.json(spec);
  });
  app.use('/docs', swaggerUi.serve, swaggerUi.setup(spec, { customSiteTitle: 'LML Control Tower API' }));
}
