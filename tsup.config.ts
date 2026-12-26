import { defineConfig } from 'tsup';

export default defineConfig([
  {
    entry: { index: 'src/core/index.ts' },
    format: ['esm'],
    dts: true,
    splitting: false,
    sourcemap: true,
    clean: true,
    target: 'node22',
    outDir: 'dist',
  },
  {
    entry: {
      'cli/index': 'src/cli/index.ts',
      'mcp/server': 'src/mcp/server.ts',
    },
    format: ['esm'],
    dts: true,
    splitting: false,
    sourcemap: true,
    clean: false,
    target: 'node22',
    outDir: 'dist',
    external: [
      '@modelcontextprotocol/server',
      '@modelcontextprotocol/server/*',
      '@modelcontextprotocol/node',
      '@modelcontextprotocol/node/*',
    ],
    banner: { js: '#!/usr/bin/env node' },
  },
  {
    entry: { 'lsp/server': 'src/lsp/server.ts' },
    format: ['esm'],
    dts: true,
    splitting: false,
    sourcemap: true,
    clean: false,
    target: 'node22',
    outDir: 'dist',
    external: [
      'vscode-languageserver',
      'vscode-languageserver/*',
      'vscode-languageserver-textdocument',
    ],
    banner: { js: '#!/usr/bin/env node' },
  },
]);
