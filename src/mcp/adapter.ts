/**
 * MCP-адаптер прототипа: собственный stdio JSON-RPC (initialize/tools/prompts/resources).
 * Единственная точка замены на официальный SDK (@modelcontextprotocol/server) без правок в core:
 * handleMessage принимает/отдаёт JSON-RPC сообщения, транспортный цикл — в startStdio.
 */
export { createMcpHandler, type McpDeps, startStdio } from './server.js';
