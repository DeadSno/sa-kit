import { InvalidArgumentError } from 'commander';
import { type CliLocale, cliTranslate } from './i18n.js';

/** P2-70.3: общий слой вывода CLI, переиспользуемый вынесенными командами. */
export interface CliIo {
  locale: CliLocale;
  log: (...args: unknown[]) => void;
  err: (...args: unknown[]) => void;
  fail: (message: string) => void;
}

/**
 * P2-77: ошибка значения опции для Commander: сообщение без stack trace
 * и согласованный с io.fail exit 2 (стандартный InvalidArgumentError даёт exit 1).
 */
export function invalidArgument(message: string): never {
  const err = new InvalidArgumentError(message);
  err.exitCode = 2;
  throw err;
}

/** Общий парсер порога --fail-under (0..100), без parseInt-усечения дробей (P2-13.1). */
export function parseFailUnder(v: string): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 100) {
    return invalidArgument('--fail-under должен быть целым числом 0..100');
  }
  return n;
}

export function createCliIo(locale: CliLocale): CliIo {
  const write = (stream: NodeJS.WritableStream, args: unknown[]): void => {
    stream.write(`${cliTranslate(args.map((a) => String(a)).join(' '), locale)}\n`);
  };
  const err = (...args: unknown[]): void => write(process.stderr, args);
  return {
    locale,
    log: (...args: unknown[]) => write(process.stdout, args),
    err,
    fail: (message: string) => {
      err(`sa-kit: ${message}`);
      process.exitCode = 2;
    },
  };
}
