import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderQRSvg } from './qr.js';
import { RetroStore, ValidationError } from './store.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');

const MAX_BODY_BYTES = 16 * 1024;
const SSE_HEARTBEAT_MS = 20_000;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.ico': 'image/x-icon',
};

function sendJson(res, statusCode, data) {
  const payload = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

async function readJsonBody(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      throw new ValidationError('Request body too large');
    }
    chunks.push(chunk);
  }
  if (chunks.length === 0) return {};
  const raw = Buffer.concat(chunks).toString('utf8');
  try {
    const parsed = JSON.parse(raw);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new ValidationError('JSON body must be an object');
    }
    return parsed;
  } catch (err) {
    if (err instanceof ValidationError) throw err;
    throw new ValidationError('Invalid JSON payload');
  }
}

async function serveStatic(res, relPath) {
  const safePath = path.normalize(relPath).replace(/^(\.\.(\/|\\|$))+/, '');
  const fullPath = path.join(PUBLIC_DIR, safePath);
  if (!fullPath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  try {
    const content = await fs.readFile(fullPath);
    const ext = path.extname(fullPath);
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300',
    });
    res.end(content);
  } catch (err) {
    if (err.code === 'ENOENT') {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
    throw err;
  }
}

export function createRetroServer({ publicUrl = process.env.PUBLIC_URL || '' } = {}) {
  const store = new RetroStore({ publicUrl: publicUrl.replace(/\/+$/, '') });
  const startedAt = Date.now();
  const activeSseResponses = new Set();

  const server = http.createServer(async (req, res) => {
    try {
      const hostHeader = req.headers.host || 'localhost';
      const url = new URL(req.url || '/', `http://${hostHeader}`);
      const { pathname } = url;
      const method = req.method || 'GET';

      // Health check for Docker / orchestrators
      if (method === 'GET' && pathname === '/api/health') {
        return sendJson(res, 200, {
          status: 'ok',
          uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
          clients: store.connectedClients,
        });
      }

      // Current shared state snapshot
      if (method === 'GET' && pathname === '/api/state') {
        return sendJson(res, 200, store.getPublicState());
      }

      // Server-Sent Events stream for real-time updates
      if (method === 'GET' && pathname === '/api/events') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        });
        res.flushHeaders?.();
        activeSseResponses.add(res);

        const pushState = (snapshot) => {
          if (res.writableEnded) return;
          res.write(`event: state\ndata: ${JSON.stringify(snapshot)}\n\n`);
        };

        const unsubscribe = store.subscribe(pushState);
        const heartbeat = setInterval(() => {
          if (!res.writableEnded) {
            res.write(': keepalive\n\n');
          }
        }, SSE_HEARTBEAT_MS);
        heartbeat.unref?.();

        const cleanup = () => {
          clearInterval(heartbeat);
          activeSseResponses.delete(res);
          unsubscribe();
        };

        req.on('close', cleanup);
        res.on('close', cleanup);
        return;
      }

      // Dynamic SVG QR Code endpoint
      if (method === 'GET' && pathname === '/api/qr') {
        const target = (url.searchParams.get('url') || '').trim();
        if (!target) {
          return sendJson(res, 400, { error: 'Missing url query parameter' });
        }
        if (Buffer.byteLength(target, 'utf8') > 210) {
          return sendJson(res, 400, { error: 'URL is too long for QR code (max 210 bytes)' });
        }
        const svg = renderQRSvg(target, { margin: 4 });
        res.writeHead(200, {
          'Content-Type': 'image/svg+xml; charset=utf-8',
          'Cache-Control': 'public, max-age=3600',
        });
        res.end(svg);
        return;
      }

      // ESVP anonymous vote
      if (method === 'POST' && pathname === '/api/esvp/vote') {
        const body = await readJsonBody(req);
        const result = store.castEsvpVote(body.voterId, body.choice);
        return sendJson(res, 200, result);
      }

      // HHH submit one-liner
      if (method === 'POST' && pathname === '/api/hhh/items') {
        const body = await readJsonBody(req);
        const item = store.addHhhItem(body.voterId, body.category, body.text);
        return sendJson(res, 201, item);
      }

      // HHH upvote toggle
      const upvoteMatch = pathname.match(/^\/api\/hhh\/items\/([^/]+)\/upvote$/);
      if (method === 'POST' && upvoteMatch) {
        const body = await readJsonBody(req);
        const result = store.toggleHhhUpvote(decodeURIComponent(upvoteMatch[1]), body.voterId);
        return sendJson(res, 200, result);
      }

      // HHH delete item
      const itemMatch = pathname.match(/^\/api\/hhh\/items\/([^/]+)$/);
      if (method === 'DELETE' && itemMatch) {
        const body = await readJsonBody(req);
        const result = store.deleteHhhItem(decodeURIComponent(itemMatch[1]), {
          voterId: body.voterId || null,
          facilitator: Boolean(body.facilitator),
        });
        return sendJson(res, 200, result);
      }

      // Elephant in the Room: submit, upvote, delete
      if (method === 'POST' && pathname === '/api/elephant/items') {
        const body = await readJsonBody(req);
        const item = store.addElephantItem(body.voterId, body.text);
        return sendJson(res, 201, item);
      }

      const elephantUpvoteMatch = pathname.match(/^\/api\/elephant\/items\/([^/]+)\/upvote$/);
      if (method === 'POST' && elephantUpvoteMatch) {
        const body = await readJsonBody(req);
        const result = store.toggleElephantUpvote(decodeURIComponent(elephantUpvoteMatch[1]), body.voterId);
        return sendJson(res, 200, result);
      }

      const elephantItemMatch = pathname.match(/^\/api\/elephant\/items\/([^/]+)$/);
      if (method === 'DELETE' && elephantItemMatch) {
        const body = await readJsonBody(req);
        const result = store.deleteElephantItem(decodeURIComponent(elephantItemMatch[1]), {
          voterId: body.voterId || null,
          facilitator: Boolean(body.facilitator),
        });
        return sendJson(res, 200, result);
      }

      // Remember the Future: headlines, upvoting, and theme grouping
      if (method === 'POST' && pathname === '/api/future/items') {
        const body = await readJsonBody(req);
        const item = store.addFutureItem(body.voterId, body.text);
        return sendJson(res, 201, item);
      }

      const futureUpvoteMatch = pathname.match(/^\/api\/future\/items\/([^/]+)\/upvote$/);
      if (method === 'POST' && futureUpvoteMatch) {
        const body = await readJsonBody(req);
        const result = store.toggleFutureUpvote(decodeURIComponent(futureUpvoteMatch[1]), body.voterId);
        return sendJson(res, 200, result);
      }

      const futureAssignGroupMatch = pathname.match(/^\/api\/future\/items\/([^/]+)\/group$/);
      if (method === 'POST' && futureAssignGroupMatch) {
        const body = await readJsonBody(req);
        const result = store.assignFutureItemGroup(
          decodeURIComponent(futureAssignGroupMatch[1]),
          body.groupId ?? null
        );
        return sendJson(res, 200, result);
      }

      const futureItemMatch = pathname.match(/^\/api\/future\/items\/([^/]+)$/);
      if (method === 'DELETE' && futureItemMatch) {
        const body = await readJsonBody(req);
        const result = store.deleteFutureItem(decodeURIComponent(futureItemMatch[1]), {
          voterId: body.voterId || null,
          facilitator: Boolean(body.facilitator),
        });
        return sendJson(res, 200, result);
      }

      if (method === 'POST' && pathname === '/api/future/groups') {
        const body = await readJsonBody(req);
        const group = store.createFutureGroup(body.name);
        return sendJson(res, 201, group);
      }

      const futureGroupMatch = pathname.match(/^\/api\/future\/groups\/([^/]+)$/);
      if (method === 'PATCH' && futureGroupMatch) {
        const body = await readJsonBody(req);
        const group = store.renameFutureGroup(decodeURIComponent(futureGroupMatch[1]), body.name);
        return sendJson(res, 200, group);
      }
      if (method === 'DELETE' && futureGroupMatch) {
        const result = store.deleteFutureGroup(decodeURIComponent(futureGroupMatch[1]));
        return sendJson(res, 200, result);
      }

      // Session configuration (activity switch, blind mode, title)
      if (method === 'POST' && pathname === '/api/session/config') {
        const body = await readJsonBody(req);
        const state = store.updateConfig(body);
        return sendJson(res, 200, state);
      }

      // Session reset
      if (method === 'POST' && pathname === '/api/session/reset') {
        const body = await readJsonBody(req);
        const state = store.reset(body.scope || 'all');
        return sendJson(res, 200, state);
      }

      // Frontend routes & static assets
      if (method === 'GET') {
        if (pathname === '/' || pathname === '/board') {
          return await serveStatic(res, 'index.html');
        }
        if (pathname === '/join' || pathname === '/vote') {
          return await serveStatic(res, 'join.html');
        }
        return await serveStatic(res, pathname.slice(1));
      }

      sendJson(res, 405, { error: 'Method Not Allowed' });
    } catch (err) {
      const status = err.statusCode || 500;
      if (status >= 500) {
        console.error('[retro-server] Unexpected error:', err);
      }
      if (!res.headersSent) {
        sendJson(res, status, { error: err.message || 'Internal Server Error' });
      }
    }
  });

  server.closeAllSse = () => {
    for (const res of activeSseResponses) {
      try {
        res.end();
      } catch {
        // ignore
      }
    }
    activeSseResponses.clear();
  };

  return { server, store };
}

// Start server when run directly
const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || '0.0.0.0';
  const { server } = createRetroServer();

  server.listen(port, host, () => {
    console.log(`Retro Board listening on http://${host}:${port}`);
    if (process.env.PUBLIC_URL) {
      console.log(`Public QR base URL: ${process.env.PUBLIC_URL}`);
    }
  });

  const shutdown = (signal) => {
    console.log(`Received ${signal}, shutting down...`);
    server.closeAllSse();
    server.close(() => process.exit(0));
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}
