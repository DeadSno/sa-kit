import { resolve } from 'node:path';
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
  {
    // F-57.1: браузерный бандл ядра (playground на docs/site) без node:-рантайма.
    entry: { 'sa-kit-browser': 'src/browser/index.ts' },
    format: ['iife'],
    globalName: 'SaKitBrowser',
    platform: 'browser',
    target: 'es2022',
    splitting: false,
    dts: false,
    sourcemap: false,
    clean: true,
    minify: true,
    outDir: 'dist/browser',
    external: [],
    noExternal: [/.*/],
    removeNodeProtocol: false,
    esbuildOptions(options) {
      const shim = resolve('src/browser/shims.ts');
      options.external = [];
      options.alias = {
        'node:crypto': shim,
        crypto: shim,
        'node:fs/promises': shim,
        'fs/promises': shim,
        'node:fs': shim,
        fs: shim,
        'node:path': shim,
        path: shim,
        'node:zlib': shim,
        zlib: shim,
        'node:child_process': shim,
        child_process: shim,
        'node:string_decoder': shim,
        string_decoder: shim,
        'node:module': shim,
        module: shim,
      };
    },
    esbuildPlugins: [
      {
        name: 'sa-kit-browser-node-shims',
        setup(build) {
          const shim = resolve('src/browser/shims.ts');
          build.onResolve(
            {
              filter:
                /^(?:node:)?(?:fs(?:\/promises)?|path|crypto|zlib|child_process|module|string_decoder|os|url|util|events|buffer|assert)$/,
            },
            () => ({ path: shim }),
          );
        },
      },
    ],
  },
]);
