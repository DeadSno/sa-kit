#!/usr/bin/env node
/**
 * F-92.2: физический round-trip DOCX-экспорта:
 *   5 требований (US/UC/FR×2/NFR, списки и markdown-таблица AC, враждебные строки)
 *   → sa-kit export --format docx → реальный ZIP/OOXML
 *   → sa-kit import --format docx → 5 markdown-документов
 *   → sa-kit lint (exit 0, errors=0).
 * Проверяются exit-коды, файлы на диске, состав ZIP и сохранность ID/полей/AC.
 *
 * Использование: npm run build && node scripts/docx-export-physical-test.mjs
 */
import { spawn } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const cli = join(repoRoot, 'dist', 'cli', 'index.js');
if (!existsSync(cli)) {
  console.error('docx-export-physical-test: нет dist/cli/index.js — выполните npm run build');
  process.exit(2);
}
const { readZipEntries } = await import(pathToFileURL(join(repoRoot, 'dist', 'index.js')).href);

let failures = 0;
function check(label, cond, detail = '') {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${detail ? ` - ${detail}` : ''}`);
  if (!cond) failures++;
}

function runCli(args, cwd) {
  return new Promise((resolvePromise) => {
    const child = spawn(process.execPath, [cli, ...args], { cwd, env: process.env });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (c) => (stdout += c.toString('utf8')));
    child.stderr.on('data', (c) => (stderr += c.toString('utf8')));
    child.on('close', (code) => resolvePromise({ status: code, stdout, stderr }));
  });
}

const DOCS = {
  'US-100.md': `---
id: US-100
type: user-story
title: Вход по паролю
status: approved
priority: must
---

# Вход по паролю

Как зарегистрированный пользователь, я хочу входить по почте и паролю, чтобы получать доступ к заказам.

## Критерии приёмки

- AC1: При верном пароле главная страница открывается не более чем за 2 секунды.
- AC2: После трёх неверных попыток учётная запись блокируется на 15 минут.

## Негативный сценарий

При пустом пароле форма показывает ошибку и не отправляет запрос.
`,
  'UC-100.md': `---
id: UC-100
type: use-case
title: Оформление заказа
status: draft
priority: must
---

# Оформление заказа

Основной поток:

1. Пользователь добавляет товар в корзину.
2. Пользователь подтверждает адрес и оплату.
3. Система создаёт заказ за 1 секунду.

## Критерии приёмки

- AC1: При подтверждённой оплате заказ создаётся не более чем за 1 секунду.

## Негативный сценарий

При отклонённой оплате заказ не создаётся, пользователь видит причину.
`,
  'FR-100.md': `---
id: FR-100
type: prd
title: Расчёт стоимости заказа
status: in-review
priority: should
version: 2
---

# Расчёт стоимости заказа

Система обязана рассчитывать итоговую стоимость с учётом скидок и налогов.

## Критерии приёмки

| ID | Критерий |
|---|---|
| AC1 | Итоговая сумма пересчитывается при изменении количества не более чем за 500 мс. |
| AC2 | Скидка применяется один раз и не превышает 20 процентов. |

## Негативный сценарий

При недоступном сервисе скидок расчёт идёт без скидки с предупреждением.
`,
  'NFR-100.md': `---
id: NFR-100
type: nfr
title: Производительность поиска
status: approved
priority: must
---

# Производительность поиска

Система должна отвечать на поисковый запрос не более чем за 200 мс по p95 при 1000 RPS.

## Критерии приёмки

- AC1: p95 времени ответа поиска не превышает 200 мс при 1000 RPS в течение 30 минут.

## Негативный сценарий

При деградации поиска возвращается устаревший кэшированный результат с уведомлением.
`,
  'FR-200.md': `---
id: FR-200
type: prd
title: Экспорт отчёта
status: draft
priority: could
---

# Экспорт отчёта

Пользователь выгружает отчёт за период; символы <>&" и одинарная кавычка ' сохраняются.

## Критерии приёмки

- AC1: Отчёт за месяц формируется не более чем за 5 секунд и сохраняет символы <>&" и "кавычки".

## Негативный сценарий

При пустом периоде показывается сообщение «Нет данных для выгрузки».
`,
};

const tmp = mkdtempSync(join(tmpdir(), 'sa-kit-docx-'));
const proj = join(tmp, 'proj');
const specDir = join(proj, 'spec');
const outDir = join(proj, 'reimported');
const docxPath = join(proj, 'requirements.docx');

try {
  mkdirSync(specDir, { recursive: true });
  for (const [name, content] of Object.entries(DOCS)) {
    writeFileSync(join(specDir, name), content, 'utf8');
  }
  writeFileSync(
    join(proj, 'sa-kit.config.json'),
    JSON.stringify({ include: ['spec/**/*.md'] }, null, 2),
    'utf8',
  );

  // 0) Эталон: исходный комплект сам проходит lint (exit 0).
  const sourceLint = await runCli(['lint', 'spec'], proj);
  check(
    'F-92.2: исходный комплект из 5 требований lintится с exit 0',
    sourceLint.status === 0,
    `status=${sourceLint.status}`,
  );

  // 1) Экспорт в DOCX с явным --output.
  const exported = await runCli(
    ['export', 'spec', '--format', 'docx', '--output', 'requirements.docx'],
    proj,
  );
  check(
    'F-92.1: export --format docx завершается exit 0',
    exported.status === 0,
    `status=${exported.status} stderr=${exported.stderr.trim().slice(0, 200)}`,
  );
  check('F-92.1: файл requirements.docx создан и не пуст', existsSync(docxPath) && statSync(docxPath).size > 1000,
    existsSync(docxPath) ? `${statSync(docxPath).size} байт` : 'нет файла');

  const zip = readZipEntries(readFileSync(docxPath));
  const documentXml = zip.get('word/document.xml')?.toString('utf8') ?? '';
  check(
    'F-92.1: DOCX — ZIP с обязательными частями OOXML',
    ['[Content_Types].xml', '_rels/.rels', 'word/document.xml', 'word/styles.xml'].every((n) =>
      zip.has(n),
    ),
  );
  check(
    'F-92.1: в document.xml ровно 5 Heading1 (по одному на требование) и есть таблицы',
    (documentXml.match(/<w:pStyle w:val="Heading1"\/>/g) ?? []).length === 5 &&
      documentXml.includes('<w:tbl>'),
    `h1=${(documentXml.match(/Heading1/g) ?? []).length}`,
  );
  check(
    'F-92.1: AC и враждебные символы экранированы в XML (нет сырого <script>/<b>)',
    documentXml.includes('&lt;') && documentXml.includes('&amp;') && !documentXml.includes('<script>'),
  );

  // 2) Экспорт без --output пишет requirements.docx по умолчанию (в отдельном каталоге).
  const defaultProj = join(tmp, 'default-out');
  cpSync(proj, defaultProj, { recursive: true });
  rmSync(join(defaultProj, 'requirements.docx'), { force: true });
  const defaultExport = await runCli(['export', 'spec', '--format', 'docx'], defaultProj);
  check(
    'F-92.1: export docx без --output создаёт requirements.docx (exit 0)',
    defaultExport.status === 0 && existsSync(join(defaultProj, 'requirements.docx')),
    `status=${defaultExport.status}`,
  );

  // 3) Неизвестный формат — exit 2 с подсказкой по docx.
  const badFormat = await runCli(['export', 'spec', '--format', 'pdf'], proj);
  check(
    'F-92.1: неизвестный формат export отклоняется (exit 2, текст reqif|jira|docx)',
    badFormat.status === 2 && badFormat.stderr.includes('reqif|jira|docx'),
    `status=${badFormat.status}`,
  );

  // 4) Обратный импорт DOCX.
  const imported = await runCli(
    ['import', 'requirements.docx', '--output', 'reimported', '--force'],
    proj,
  );
  check(
    'F-92.2: import requirements.docx завершается exit 0',
    imported.status === 0,
    `status=${imported.status} stderr=${imported.stderr.trim().slice(0, 200)}`,
  );
  const files = existsSync(outDir)
    ? readdirSync(outDir).filter((f) => f.endsWith('.md')).sort()
    : [];
  const expected = ['FR-100.md', 'FR-200.md', 'NFR-100.md', 'UC-100.md', 'US-100.md'].sort();
  check(
    'F-92.2: импорт создаёт ровно 5 ожидаемых markdown-документов',
    JSON.stringify(files) === JSON.stringify(expected),
    `files=${files.join(',')}`,
  );

  const allText = files
    .map((f) => readFileSync(join(outDir, f), 'utf8'))
    .join('\n\n');
  const mustContain = [
    // ID и заголовки
    'US-100', 'UC-100', 'FR-100', 'NFR-100', 'FR-200',
    'Вход по паролю', 'Оформление заказа', 'Расчёт стоимости заказа',
    'Производительность поиска', 'Экспорт отчёта',
    // Значения полей frontmatter (таблица полей переживает экспорт)
    'approved', 'in-review', 'must', 'should', 'version',
    // AC из списков и из markdown-таблицы
    'главная страница открывается не более чем за 2 секунды',
    'блокируется на 15 минут',
    'заказ создаётся не более чем за 1 секунду',
    'пересчитывается при изменении количества не более чем за 500 мс',
    'Скидка применяется один раз и не превышает 20 процентов',
    'p95 времени ответа поиска не превышает 200 мс',
    'Отчёт за месяц формируется не более чем за 5 секунд',
    // Негативные сценарии
    'При пустом пароле форма показывает ошибку',
    'При деградации поиска возвращается устаревший кэшированный результат',
    // Враждебные символы
    '<>&"',
    "одинарная кавычка ' сохраняются",
  ];
  const missing = mustContain.filter((needle) => !allText.includes(needle));
  check(
    'F-92.2: ID/поля/AC/негативные сценарии/враждебные строки сохранены в reimported',
    missing.length === 0,
    missing.length ? `отсутствует: ${missing.slice(0, 4).join(' | ')}` : '',
  );

  // 5) Линт обратно импортированного комплекта — главная планка round-trip.
  const reLint = await runCli(['lint', 'reimported'], proj);
  const errorsZero = /errors=0/.test(reLint.stdout);
  check(
    'F-92.2: lint reimported exit 0 и без error-диагностик',
    reLint.status === 0 && errorsZero,
    `status=${reLint.status} summary=${(reLint.stdout.match(/Итого:[^\n]*/) ?? [''])[0]}`,
  );
} catch (err) {
  check('docx physical: неперехваченное исключение', false, err instanceof Error ? err.stack ?? err.message : String(err));
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

console.log(failures === 0 ? '\ndocx-export-physical: ВСЕ ПРОВЕРКИ ПРОШЛИ' : `\ndocx-export-physical: ПРОВАЛЕНО ПРОВЕРОК: ${failures}`);
process.exit(failures === 0 ? 0 : 1);
