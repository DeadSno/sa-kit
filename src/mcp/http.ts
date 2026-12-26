import type { Server } from 'node:http';
import { createServer } from 'node:http';
import {
  localhostHostValidation,
  localhostOriginValidation,
  toNodeHandler,
} from '@modelcontextprotocol/node';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { createServer as createMcpServer } from './server.js';

export interface HttpServerOptions {
  port: number;
  host?: string;
  token?: string;
  rootDir?: string;
}

export interface RunningHttpServer {
  server: Server;
  port: number;
  host: string;
  close: () => Promise<void>;
}

/** Streamable HTTP MCP на loopback (DNS-rebinding guards из SDK), опциональный Bearer-токен. */
export async function startHttpServer(opts: HttpServerOptions): Promise<RunningHttpServer> {
  const host = opts.host ?? '127.0.0.1';
  const handler = createMcpHandler(() => createMcpServer({ rootDir: opts.rootDir }));
  const nodeHandler = toNodeHandler(handler);
  const validateHost = localhostHostValidation();
  const validateOrigin = localhostOriginValidation();

  const server = createServer((req, res) => {
    if (opts.token) {
      const auth = req.headers.authorization;
      if (auth !== `Bearer ${opts.token}`) {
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
