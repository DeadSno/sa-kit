/**
 * MCP-слой на официальном SDK v2 (@modelcontextprotocol/server):
 * server.ts — регистрация tools/prompts/resources и stdio-транспорт,
 * tools.ts — чистая логика инструментов поверх core (без транспорта).
 */
export { createServer, type McpDeps, startStdio } from './server.js';
export { callTool, getPromptMessages, readResourceContent } from './tools.js';
