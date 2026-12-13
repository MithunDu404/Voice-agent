import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { createVoiceAgentHandler, type VoiceAgentServerOptions } from './handler.ts';

/*
 * The voice-agent routes as Node middleware: Express, Connect, Vite's dev server, or a plain http server.
 *   app.use(voiceAgentMiddleware(optionsFromEnv(process.env)))
 */

function toRequest(req: IncomingMessage, signal: AbortSignal): Request {
  const host = req.headers.host ?? 'localhost';
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (Array.isArray(v)) v.forEach((x) => headers.append(k, x));
    else if (v !== undefined) headers.set(k, v);
  }
  const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
  return new Request(`http://${host}${req.url ?? '/'}`, {
    method: req.method,
    headers,
    signal,
    ...(hasBody ? { body: Readable.toWeb(req) as unknown as ReadableStream, duplex: 'half' } : {}),
  } as RequestInit);
}

async function send(res: ServerResponse, r: Response) {
  res.statusCode = r.status;
  r.headers.forEach((v, k) => res.setHeader(k, v));
  if (!r.body) return res.end();
  const reader = r.body.getReader();
  for (;;) {
    const { value, done } = await reader.read().catch(() => ({ value: undefined, done: true as const }));
    if (done || !value) break;
    if (res.destroyed) {
      void reader.cancel().catch(() => {});
      break;
    }
    res.write(value);
  }
  if (!res.destroyed) res.end();
}

export function voiceAgentMiddleware(opts: VoiceAgentServerOptions) {
  const handle = createVoiceAgentHandler(opts);
  return async (req: IncomingMessage, res: ServerResponse, next: (err?: unknown) => void) => {
    // Cheap check first, so every other request passes straight through without building a Request.
    const base = (opts.basePath ?? '/api/voice-agent').replace(/\/+$/, '');
    if (!(req.url ?? '').includes(`${base}/`)) return next();
    const ctrl = new AbortController();
    // The page went away: stop reading (and paying for) the rest.
    res.on('close', () => {
      if (!res.writableEnded) ctrl.abort();
    });
    try {
      const r = await handle(toRequest(req, ctrl.signal));
      if (!r) return next();
      await send(res, r);
    } catch (e) {
      if (ctrl.signal.aborted) return;
      if (!res.headersSent) {
        res.statusCode = 500;
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ error: { message: 'The voice agent server failed.' } }));
      }
      console.error('[voice-agent]', e);
    }
  };
}
