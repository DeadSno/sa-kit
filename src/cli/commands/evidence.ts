import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Command } from 'commander';
import {
  applyDomainProfile,
  buildEvidenceBundle,
  buildRuleProvenance,
  computeApprovalState,
  EVIDENCE_DOMAINS,
  type EvidenceDomain,
  parseReviewComments,
  runStructural,
  traceRequirements,
  workspaceFor,
  writeZipEntries,
} from '../../core/index.js';
import type { DocCollector } from '../collect.js';
import type { CliIo } from '../io.js';

/**
 * F-75: упаковка доказательств для аудитора (compliance evidence bundle) —
 * ZIP с матрицей трассировки, approval/DoR/DoD, baseline-diff, provenance
 * правил, manifest SHA256 и HTML-оглавлением.
 */
export function registerEvidenceCommand(
  program: Command,
  io: CliIo,
  collector: DocCollector,
): void {
  program
    .command('evidence')
    .description(
      'Compliance evidence bundle: трассировка, approvals, baseline, DoR/DoD, provenance, SHA256 (F-75)',
    )
    .requiredOption('--domain <name>', `доменный профиль: ${EVIDENCE_DOMAINS.join('|')}`)
    .option('--since <ref>', 'метка среза/ревизии для manifest')
    .option('--out <bundle.zip>', 'путь к ZIP-пакету', 'evidence-bundle.zip')
    .option('--baseline <path>', 'файл baseline для сравнения')
    .option('--review <path>', 'Markdown-файл с комментариями ревью (approval)')
    .option('--provenance <path>', 'размеченный корпус labeled.jsonl для provenance правил')
    .option('--config <path>', 'путь к sa-kit.config.json')
    .action(async (opts) => {
      try {
        const domain = String(opts.domain).toLowerCase() as EvidenceDomain;
        if (!EVIDENCE_DOMAINS.includes(domain)) {
          io.fail(`Неизвестный домен "${opts.domain}": ожидается ${EVIDENCE_DOMAINS.join(', ')}`);
          return;
        }
        const cwd = process.cwd();
        let config = workspaceFor(cwd, opts.config as string | undefined).getConfig();
        config = applyDomainProfile(config, domain);
        const docs = collector.collectDocs([], config, cwd);
        const report = runStructural(docs, config);
        const requirementIds = [
          ...new Set(
            docs
              .map((d) => (d.frontmatter?.id ? String(d.frontmatter.id) : undefined))
              .filter((x): x is string => Boolean(x)),
          ),
        ];
        const trace = await traceRequirements({
          rootDir: cwd,
          requirementIds,
          exclude: config.exclude,
          prefixes: config.ids.prefixes,
          strict: config.trace.strict,
          includeDocs: true,
        });
        const reviewPath =
          typeof opts.review === 'string' && opts.review ? resolve(cwd, opts.review) : undefined;
        if (reviewPath && !existsSync(reviewPath)) {
          io.fail(`Файл ревью не найден: ${opts.review}`);
          return;
        }
        const reviewSource = reviewPath ? readFileSync(reviewPath, 'utf8') : undefined;
        const approval = computeApprovalState(
          reviewSource ? parseReviewComments(reviewSource) : [],
        );
        const baselinePath =
          typeof opts.baseline === 'string' && opts.baseline
            ? resolve(cwd, opts.baseline)
            : undefined;
        if (baselinePath && !existsSync(baselinePath)) {
          io.fail(`Baseline не найден: ${opts.baseline}`);
          return;
        }
        const baseline = baselinePath
          ? (JSON.parse(readFileSync(baselinePath, 'utf8')) as Parameters<
              typeof buildEvidenceBundle
            >[0]['baseline'])
          : undefined;
        const provPath =
          typeof opts.provenance === 'string' && opts.provenance
            ? resolve(cwd, opts.provenance)
            : resolve(cwd, 'spec/corpus/labeled.jsonl');
        const provenance = existsSync(provPath)
          ? buildRuleProvenance(readFileSync(provPath, 'utf8'))
          : undefined;

        const bundle = buildEvidenceBundle({
          domain,
          ...(typeof opts.since === 'string' && opts.since ? { since: opts.since } : {}),
          config,
          report,
          docs,
          trace,
          approval,
          ...(baseline ? { baseline } : {}),
          ...(provenance ? { provenance } : {}),
          ...(reviewSource ? { reviewSource } : {}),
        });
        const outPath = resolve(cwd, String(opts.out ?? 'evidence-bundle.zip'));
        mkdirSync(dirnameOf(outPath), { recursive: true });
        writeFileSync(
          outPath,
          writeZipEntries(
            [...bundle.files.entries()].map(([p, buf]) => [p, buf] as [string, Buffer]),
          ),
        );
        io.log(
          `evidence: записан ${opts.out} (домен ${domain}, артефактов ${bundle.manifest.artifacts.length}, score ${report.summary.score}, покрытие ${trace.coverage.percent}%)`,
        );
      } catch (err) {
        io.fail(err instanceof Error ? err.message : String(err));
      }
    });
}

function dirnameOf(path: string): string {
  const idx = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  return idx < 0 ? '.' : path.slice(0, idx);
}
