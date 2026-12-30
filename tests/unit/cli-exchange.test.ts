import { splitCommandLine } from '../../src/cli/commands/exchange.js';

describe('P1-64: токенизация --ocr-cmd', () => {
  it('сохраняет аргументы с пробелами в двойных и одинарных кавычках', () => {
    expect(splitCommandLine('node "C:\\my dir\\fake ocr.cjs" {file}')).toEqual([
      'node',
      'C:\\my dir\\fake ocr.cjs',
      '{file}',
    ]);
    expect(splitCommandLine("tesseract 'C:/Program Files/tess' --psm 6")).toEqual([
      'tesseract',
      'C:/Program Files/tess',
      '--psm',
      '6',
    ]);
  });

  it('поддерживает {file} внутри кавычки и пустые кавычки', () => {
    expect(splitCommandLine('sh -c "ocr \\"{file}\\""')).toEqual(['sh', '-c', 'ocr "{file}"']);
    expect(splitCommandLine('cmd "" a')).toEqual(['cmd', 'a']);
  });
});
