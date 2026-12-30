import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Command } from 'commander';
import {
  ARTIFACT_TEMPLATE_DOCS,
  ARTIFACT_TEMPLATE_FILES,
  ARTIFACT_TEMPLATES,
  type ArtifactTemplate,
  domainTemplateDoc,
  domainTemplateSuite,
  isArtifactTemplate,
  isTargetTemplateType,
  isTemplateType,
  planFixes,
  TARGET_TEMPLATES,
  TEMPLATES,
  workspaceFor,
} from '../../core/index.js';
import type { DocCollector } from '../collect.js';
import type { CliIo } from '../io.js';

/** P2-70.3: команда `init` вынесена из cli/index.ts. */
export function registerInitCommand(program: Command, io: CliIo, collector: DocCollector): void {
  const { collectFiles, readInputs } = collector;

  program
    .command('init')
    .description('Создать шаблон требования')
    .option('--config <path>', 'путь к sa-kit.config.json')
    .option('--type <type>', 'user-story|use-case|prd', 'user-story')
    .option('--dir <dir>', 'каталог назначения (по умолчанию spec, для --target — по фреймворку)')
    .option('--name <file>', 'имя файла (по умолчанию <type>.md или spec.md для --target)')
    .option('--force', 'перезаписать существующий файл')
    .option('--target <target>', 'speckit|openspec|gost|ears: шаблон под фреймворк/стиль')
    .option(
      '--artifact <name>',
      'артефакт этапа: adr|test-plan|acceptance-checklist|elicitation-brief|brd|frd|nfr (F-32.1)',
    )
    .option(
      '--domain-template <name>',
      'доменный шаблон документа по профилю domain/domainProfiles (F-31.1)',
    )
    .option('--full', 'с --domain-template: связный комплект BRD→SRS→UC→TC (F-49.4)')
    .action((opts) => {
      try {
        const type = opts.type as string;
        if (!isTemplateType(type)) {
          io.fail(`Неизвестный тип "${type}": ожидается user-story|use-case|prd`);
          return;
        }
        const targetKind = opts.target as string | undefined;
        const artifact = opts.artifact as string | undefined;
        const domainTemplate =
          typeof opts.domainTemplate === 'string' && opts.domainTemplate
            ? (opts.domainTemplate as string)
            : undefined;
        if (opts.full === true && domainTemplate === undefined) {
          io.fail('--full используется только с --domain-template <name>');
          return;
        }
        if (artifact !== undefined || domainTemplate !== undefined) {
          if (artifact !== undefined && domainTemplate !== undefined) {
            io.fail('--domain-template несовместим с --artifact');
            return;
          }
          if (targetKind !== undefined) {
            io.fail(
              `${artifact !== undefined ? '--artifact' : '--domain-template'} несовместим с --target`,
            );
            return;
          }
          if (artifact !== undefined && !isArtifactTemplate(artifact)) {
            io.fail(
              `Неизвестный артефакт "${artifact}": ожидается ${ARTIFACT_TEMPLATES.join('|')}`,
            );
            return;
          }
          const dir = resolve(
            process.cwd(),
            (opts.dir as string | undefined) ?? (domainTemplate ? 'spec' : 'spec/artifacts'),
          );
          const target = join(
            dir,
            (opts.name as string | undefined) ??
              (domainTemplate
                ? `${domainTemplate}.md`
                : ARTIFACT_TEMPLATE_FILES[artifact as ArtifactTemplate]),
          );
          const config = workspaceFor(process.cwd(), opts.config as string | undefined).getConfig();
          // F-49.4: --domain-template --full — связный комплект BRD→SRS→UC→TC.
          if (domainTemplate && opts.full === true) {
            const suite = domainTemplateSuite(domainTemplate, config.externalDomainProfiles);
            if (opts.name !== undefined) {
              io.fail('--name несовместим с --domain-template --full (имена файлов фиксированы)');
              return;
            }
            for (const entry of suite) {
              if (existsSync(join(dir, entry.file)) && opts.force !== true) {
                io.fail(`Файл уже существует: ${join(dir, entry.file)} (используйте --force)`);
                return;
              }
            }
            const corpus = readInputs(
              collectFiles(['**/*.{md,adoc}'], config, process.cwd()),
              process.cwd(),
            );
            const used = new Set<string>();
            for (const f of corpus) {
              for (const m of f.source.matchAll(/^id:\s*"?([\w.-]+)"?/m)) {
                if (m[1]) used.add(m[1]);
              }
            }
            const nextId = (prefix: string, start: number): string => {
              let n = start;
              while (used.has(`${prefix}-${String(n).padStart(3, '0')}`)) n++;
              const id = `${prefix}-${String(n).padStart(3, '0')}`;
              used.add(id);
              return id;
            };
            const ids = {
              'FR-001': nextId('FR', 1),
              'FR-002': nextId('FR', 1),
              'UC-001': nextId('UC', 1),
              'TC-001': nextId('TC', 1),
            };
            mkdirSync(dir, { recursive: true });
            for (const entry of suite) {
              let content = entry.content;
              for (const [placeholder, id] of Object.entries(ids)) {
                content = content.split(placeholder).join(id);
              }
              writeFileSync(join(dir, entry.file), content, 'utf8');
              io.log(
                `Создан ${join(dir, entry.file)} (id: ${content.match(/^id:\s*(\S+)/m)?.[1]})`,
              );
            }
            return;
          }
          const content = domainTemplate
            ? domainTemplateDoc(domainTemplate, config.externalDomainProfiles)
            : ARTIFACT_TEMPLATE_DOCS[artifact as ArtifactTemplate];
          // P2-98: каталог создаём только после валидации конфига/домена —
          // при ошибке не оставляем пустую папку spec/ в воркспейсе.
          if (existsSync(target) && !opts.force) {
            io.fail(`Файл уже существует: ${target} (используйте --force)`);
            return;
          }
          mkdirSync(dir, { recursive: true });
          // Свободный ID для артефакта (как init): не дублировать занятый US-001.
          const templateId = content.match(/^id:\s*"?([\w.-]+)"?/m)?.[1];
          let finalContent = content;
          if (templateId) {
            const corpus = readInputs(
              collectFiles(['**/*.{md,adoc}'], config, process.cwd()),
              process.cwd(),
            );
            const [gen] = planFixes(
              [{ path: target, source: content.replace(/^id:.*\n/m, '') }],
              config,
              { onlyRule: 'SA-STR-001', workspaceInputs: corpus },
            );
            const genId = gen?.source.match(/^id:\s*(\S+)/m)?.[1];
            if (genId) {
              const m = /^(.*?)(\d+)$/.exec(genId);
              const tm = /(\d+)$/.exec(templateId);
              const nextId =
                m?.[1] !== undefined && m?.[2] !== undefined && tm?.[1] !== undefined
                  ? `${m[1]}${String(Number(m[2])).padStart(tm[1].length, '0')}`
                  : genId;
              if (nextId !== templateId) finalContent = content.split(templateId).join(nextId);
            }
          }
          writeFileSync(target, finalContent, 'utf8');
          const contentId = finalContent.match(/^id:\s*"?([\w.-]+)"?/m)?.[1];
          io.log(`Создан ${target}${contentId ? ` (id: ${contentId})` : ''}`);
          return;
        }
        if (targetKind !== undefined && !isTargetTemplateType(targetKind)) {
          io.fail(`Неизвестный target "${targetKind}": ожидается speckit|openspec|gost|ears`);
          return;
        }
        const defaultDir = targetKind
          ? targetKind === 'speckit'
            ? 'specs/example-feature'
            : targetKind === 'openspec'
              ? 'openspec/specs/example-capability'
              : targetKind === 'ears'
                ? 'spec/ears'
                : 'spec/gost'
          : 'spec';
        const dir = resolve(process.cwd(), (opts.dir as string | undefined) ?? defaultDir);
        mkdirSync(dir, { recursive: true });
        const fileName =
          (opts.name as string | undefined) ??
          (targetKind
            ? targetKind === 'gost' || targetKind === 'ears'
              ? 'requirement.md'
              : 'spec.md'
            : `${type}.md`);
        const target = join(dir, fileName);
        if (existsSync(target) && !opts.force) {
          io.fail(`Файл уже существует: ${target} (используйте --force)`);
          return;
        }
        let content = targetKind
          ? TARGET_TEMPLATES[targetKind]
          : TEMPLATES[type as 'user-story' | 'use-case' | 'prd'];
        // P1-17.1: следующий свободный ID по корпусу и паттернам конфига,
        // чтобы повторный init в другой каталог не создавал дубликат US-001.
        const config = workspaceFor(process.cwd(), opts.config as string | undefined).getConfig();
        const corpusPaths = new Set([
          ...collectFiles([], config, process.cwd()),
          // Уже созданные init-шаблоны вне config.include тоже не должны дублировать ID.
          ...collectFiles(['**/*.{md,adoc}'], config, process.cwd()),
        ]);
        const corpus = readInputs([...corpusPaths], process.cwd());
        // P1-53: шаблон со своим id (ears/gost — FR-01, обычные шаблоны) получает следующий
        // свободный ID корпуса по типу шаблона, а не жёстко зашитый (иначе дубликат FR-01).
        const templateId = content.match(/^id:\s*"?([\w.-]+)"?/m)?.[1];
        if (templateId) {
          const stripped = content.replace(/^id:.*\n/m, '');
          const [generatedFromTemplate] = planFixes([{ path: target, source: stripped }], config, {
            onlyRule: 'SA-STR-001',
            workspaceInputs: corpus,
          });
          const genId = generatedFromTemplate?.source.match(/^id:\s*(\S+)/m)?.[1];
          if (genId) {
            // Ширину номера сохраняем как в шаблоне (FR-01 → FR-02, а не FR-002).
            const numMatch = /^(.*?)(\d+)$/.exec(genId);
            const tmplNum = /(\d+)$/.exec(templateId);
            const genPrefix = numMatch?.[1];
            const genNum = numMatch?.[2];
            const tmplWidth = tmplNum?.[1]?.length;
            const nextId =
              genPrefix !== undefined && genNum !== undefined && tmplWidth !== undefined
                ? `${genPrefix}${String(Number(genNum)).padStart(tmplWidth, '0')}`
                : genId;
            if (nextId !== templateId) {
              content = content.split(templateId).join(nextId);
            }
          }
        } else {
          const [generated] = planFixes([{ path: target, source: '' }], config, {
            onlyRule: 'SA-STR-001',
            workspaceInputs: corpus,
          });
          const nextId = generated?.source.match(/^id:\s*(\S+)/m)?.[1];
          if (nextId && !targetKind) {
            content = content.replaceAll(/\b(?:US|UC|FR|NFR)(?:-[A-Z]{2,4})?-\d{2,6}\b/g, nextId);
          }
        }
        writeFileSync(target, content, 'utf8');
        // Печатаем id, который реально в содержимом (P2-26.2).
        const contentId = content.match(/^id:\s*"?([\w.-]+)"?/m)?.[1];
        io.log(`Создан ${target}${contentId ? ` (id: ${contentId})` : ''}`);
      } catch (err) {
        io.fail(err instanceof Error ? err.message : String(err));
      }
    });
}
