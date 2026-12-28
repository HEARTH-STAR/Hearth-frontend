import { createShutdown } from './shutdown.js';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { dirname, join } from 'node:path';
import { Store } from './store.js';
import { createApp } from './app.js';
import { resolveAppOrigins } from './app-origin.js';
import { clerkAuth, clerkFromEnv, clerkFrontendApi } from './auth.js';
import { configFromEnv } from './config.js';
import { openAccounts } from './db/index.js';
import { WorkspaceStore } from './workspace.js';
import { Platform } from './platform.js';
import { attachTerminal } from './terminal.js';
import type { Server } from 'node:http';
const host = process.env.HOST ?? '127.0.0.1';
const port = Number(process.env.PORT ?? 4310);
const config = configFromEnv(process.env);
const clerk = clerkFromEnv(process.env);
const origin = resolveAppOrigins(process.env.APP_ORIGIN, process.env.NODE_ENV);
// Requests are only accepted for loopback and APP_ORIGIN's hosts (app-origin.ts).
// A host such as Launchpad only gives the URL with the first deploy, so the pages are served without it
// and /api stays closed until APP_ORIGIN is set.
const needsOrigin =
  !['127.0.0.1', '::1', 'localhost'].includes(host) && !origin;
if (needsOrigin)
  console.warn(
    'APP_ORIGIN is not set: /api is closed. Set it to the URL people open Hearth at, e.g. https://hearth.example.com.',
  );
const databaseUrl = process.env.DATABASE_URL?.trim();
if (!databaseUrl)
  throw new Error(
    'DATABASE_URL is not set: Hearth keeps users and their Dots there (postgres://…, or file:/data/accounts.sqlite on a disk).',
  );
const accountsDb = await openAccounts(databaseUrl);
const { accounts } = accountsDb;
const database = process.env.DATABASE_PATH ?? 'data/hearth.sqlite';
const store = new Store(database);
// No shared Scout: each user gets their own first Dot (workspace-routes.ts).
const workspace = new WorkspaceStore(
  database,
  process.env.OWNER_ID ?? 'hearth-owner',
  false,
);
const platform = new Platform(store, workspace, config, {
  threadsDatabase:
    process.env.THREADS_DATABASE_PATH ??
    join(dirname(database), 'hearth-threads.sqlite'),
  ownerOf: (spaceId) => accounts.ownerOf(spaceId),
});
const app = createApp({
  store,
  platform,
  accounts,
  auth: clerkAuth(clerk, origin),
  clerk,
  origin,
});
// Clerk's sign-in loads from its Frontend API, with Cloudflare's bot check and Clerk's avatars.
const clerkHost = `https://${clerkFrontendApi(clerk.publishableKey)}`;
const challenges = 'https://challenges.cloudflare.com';
app.use('*', async (c, next) => {
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'no-referrer');
  c.header(
    'Content-Security-Policy',
    `default-src 'self'; script-src 'self' ${clerkHost} ${challenges}; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://img.clerk.com; connect-src 'self' ${clerkHost}; frame-src ${challenges}; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'`,
  );
  await next();
});
app.get('/api/*', (c) => c.json({ error: 'Not found.' }, 404));
// The landing page is dist/client/welcome/index.html; without the slash, /welcome would get the app.
app.get('/welcome', (c) => c.redirect('/welcome/', 301));
app.use('/*', serveStatic({ root: './dist/client' }));
app.get('*', serveStatic({ path: './dist/client/index.html' }));
const fetch: typeof app.fetch = (request, env, context) =>
  needsOrigin && /^\/api(\/|$)/i.test(new URL(request.url).pathname)
    ? Response.json(
        { error: 'Set APP_ORIGIN to the address people open Hearth at.' },
        { status: 503 },
      )
    : app.fetch(request, env, context);
const server = serve({ fetch, hostname: host, port }, (info) => {
  console.log(`Hearth listening on http://${host}:${info.port}`);
  console.log(`  Hearth-backend: ${config.backendUrl}`);
  console.log(`  Space template: ${config.containerTemplate}`);
});
// The Computer panel's terminal: WebSocket upgrades, checked like /api and piped to Hearth-backend.
// The one-use ticket it needs is only issued to the Dot's owner (POST /api/dots/:id/computer/terminal).
attachTerminal(server as Server, {
  computers: platform.computers,
  config,
  origin,
});
const shutdown = createShutdown({
  stopPlatform: async () => {
    platform.stop();
    await accountsDb.close();
  },
  closeServer: () =>
    new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    ),
  exit: (code) => process.exit(code),
  report: (operation, error) =>
    console.error(
      operation,
      error instanceof Error ? error.message : String(error),
    ),
});
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
