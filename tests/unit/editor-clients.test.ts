import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** F-56.1: упакованные клиенты Neovim/Zed согласованы с контрактом LSP. */
describe('F-56.1: editor clients поверх sa-kit LSP', () => {
  const read = (rel: string): string => readFileSync(join(process.cwd(), 'editors', rel), 'utf8');

  it('Neovim-плагин использует LSP, code action и команду семантики', () => {
    const lua = read('neovim/lua/sa-kit.lua');
    const plugin = read('neovim/plugin/sa-kit.lua');
    expect(lua).toContain("M.SEMANTIC_REVIEW_COMMAND = 'sa-kit.semanticReview'");
    expect(lua).toContain('vim.lsp.start');
    expect(lua).toContain('vim.lsp.buf_execute_command');
    expect(lua).toContain("only = { 'quickfix', M.SEMANTIC_REVIEW_COMMAND }");
    expect(lua).toContain("filetypes = { 'markdown', 'asciidoc' }");
    expect(plugin).toContain('sa-kit-lsp');
    expect(existsSync(join(process.cwd(), 'editors/neovim/README.md'))).toBe(true);
  });

  it('Obsidian-плагин: манифест и команды lint/vault', () => {
    const manifest = JSON.parse(read('obsidian/manifest.json')) as {
      id: string;
      minAppVersion: string;
    };
    expect(manifest.id).toBe('sa-kit-requirements');
    expect(manifest.minAppVersion).toBe('1.4.0');
    const main = read('obsidian/src/main.ts');
    expect(main).toContain("id: 'sa-kit-lint-current'");
    expect(main).toContain("id: 'sa-kit-lint-vault'");
    expect(main).toContain('sa-kit.semanticReview');
  });

  it('JetBrains LSP4IJ: plugin.xml ссылается на LSP-сервер', () => {
    const xml = read('jetbrains-lsp4ij/plugin.xml');
    expect(xml).toContain('com.redhat.devtools.lsp4ij');
    expect(xml).toContain('dist/lsp/server.js');
    expect(xml).toContain('<filePattern>*.md</filePattern>');
  });

  it('Zed extension: манифест, Rust-исходник и Cargo crate-type', () => {
    const manifest = read('zed/extension.toml');
    const cargo = read('zed/Cargo.toml');
    const lib = read('zed/src/lib.rs');
    expect(manifest).toContain('[language_servers.sa-kit-lsp]');
    expect(manifest).toContain('languages = ["Markdown", "AsciiDoc"]');
    expect(cargo).toContain('crate-type = ["cdylib"]');
    expect(cargo).toContain('zed_extension_api');
    expect(lib).toContain('fn language_server_command');
    expect(lib).toContain('dist/lsp/server.js');
    expect(lib).toContain('zed::register_extension!');
    expect(existsSync(join(process.cwd(), 'editors/zed/README.md'))).toBe(true);
  });
});
