// F-58.1: Danger-ревью по SARIF SA-Kit (проверяет error-уровень, не падает на warn).
const { readFileSync, existsSync } = require('node:fs');

const sarifPath = process.env.SA_KIT_SARIF || 'sa-kit.sarif';
if (existsSync(sarifPath)) {
  const sarif = JSON.parse(readFileSync(sarifPath, 'utf8'));
  const errors = [];
  for (const run of sarif.runs ?? []) {
    for (const result of run.results ?? []) {
      const level = result.level || 'warning';
      if (level !== 'error') continue;
      const loc = result.locations?.[0]?.physicalLocation;
      errors.push(`${loc?.artifactLocation?.uri ?? '?'}:${loc?.region?.startLine ?? 1} — ${result.message?.text ?? ''}`);
    }
  }
  if (errors.length > 0) {
    fail(`SA-Kit: ${errors.length} ошибок в требованиях:\n${errors.slice(0, 20).join('\n')}`);
  } else {
    message('SA-Kit: error-уровень чист');
  }
}
