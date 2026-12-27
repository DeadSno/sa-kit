import { timingSafeEqual } from 'node:crypto';
import type { Server } from 'node:http';
import { createServer } from 'node:http';
import {
  hostHeaderValidation,
  localhostHostValidation,
  localhostOriginValidation,
  originValidation,
  toNodeHandler,
} from '@modelcontextprotocol/node';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { isLoopbackHost } from '../core/index.js';
import { createServer as createMcpServer } from './server.js';

export interface HttpServerOptions {
  port: number;
  host?: string;
  token?: string;
  rootDir?: string;
  /** Дополнительные доверенные Host-имена (без портов) поверх loopback (P2-29). */
  allowedHosts?: string[];
}

const LOOPBACK_HOSTNAMES = ['localhost', '127.0.0.1', '[::1]'];

export interface RunningHttpServer {
  server: Server;
  port: number;
  host: string;
  close: () => Promise<void>;
}

/** Сравнение Bearer-токена без утечки длины/времени. */
export function tokenMatches(provided: string | undefined, expected: string): boolean {
  if (provided === undefined) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Streamable HTTP MCP на loopback (DNS-rebinding guards из SDK), опциональный Bearer-токен.
 * На не-loopback хосте токен обязателен (P1-32): без него все инструменты, включая
 * пишущие и сетевые, оказались бы доступны сети.
 */
export async function startHttpServer(opts: HttpServerOptions): Promise<RunningHttpServer> {
  const host = opts.host ?? '127.0.0.1';
  if (!isLoopbackHost(host) && !opts.token) {
    throw new Error(
      `HTTP MCP на хосте ${host} без токена запрещён: задайте SA_KIT_MCP_TOKEN или слушайте loopback (127.0.0.1/localhost/::1)`,
    );
  }
  const handler = createMcpHandler(() => createMcpServer({ rootDir: opts.rootDir }));
  const nodeHandler = toNodeHandler(handler);
  // С токеном удалённый доступ возможен только для явно доверенных Host-имен
  // (P2-29): loopback всегда разрешён, остальные — из allowedHosts.
  const extraHosts = (opts.allowedHosts ?? []).map((h) => h.trim()).filter(Boolean);
  const validateHost =
    extraHosts.length > 0
      ? hostHeaderValidation([...LOOPBACK_HOSTNAMES, ...extraHosts])
      : localhostHostValidation();
  const validateOrigin =
    extraHosts.length > 0
      ? originValidation([...LOOPBACK_HOSTNAMES, ...extraHosts])
      : localhostOriginValidation();

  const server = createServer((req, res) => {
    if (opts.token) {
      const auth = req.headers.authorization;
      if (!auth?.startsWith('Bearer ') || !tokenMatches(auth.slice(7), opts.token)) {
        res.writeHead(401, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'unauthorized' }));
        return;
      }
    }
    if (!validateHost(req, res) || !validateOrigin(req, res)) return;
    void nodeHandler(req, res);
  });

  await new Promise<void>((resolvePromise, rejectPromise) => {
    server.once('error', rejectPromise);
    server.listen(opts.port, host, () => resolvePromise());
  });
  const address = server.address();
  const actualPort = typeof address === 'object' && address !== null ? address.port : opts.port;

  const onSigint = (): void => {
    void close().finally(() => process.exit(0));
  };
  process.once('SIGINT', onSigint);

  async function close(): Promise<void> {
    process.removeListener('SIGINT', onSigint);
    try {
      await Promise.race([
        handler.close(),
        new Promise((resolvePromise) => setTimeout(resolvePromise, 2000)),
      ]);
    } catch {
      // handler уже закрыт — продолжаем закрытие HTTP-сервера
    }
    server.closeAllConnections?.();
    await new Promise<void>((resolvePromise) => server.close(() => resolvePromise()));
  }

  return { server, port: actualPort, host, close };
}
