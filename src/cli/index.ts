import { Command } from 'commander';
import { workspaceFor } from '../core/index.js';
import { createDocCollector } from './collect.js';
import { registerCorpusCommand } from './commands/corpus.js';
import { registerDashboardCommand } from './commands/dashboard.js';
import { registerDoctorCommand } from './commands/doctor.js';
import { registerDraftCommand } from './commands/draft.js';
import { registerEarsCompileCommand } from './commands/ears-compile.js';
import { registerElicitationCommand } from './commands/elicitation.js';
import { registerEvidenceCommand } from './commands/evidence.js';
import { registerExchangeCommand, registerTestManagementCommand } from './commands/exchange.js';
import { registerExplainCommand } from './commands/explain.js';
import { registerGraphCommand } from './commands/graph.js';
import { registerInitCommand } from './commands/init.js';
import { registerInterviewCommand } from './commands/interview.js';
import { registerKataCommand } from './commands/kata.js';
import { registerLintCommand } from './commands/lint.js';
import { registerMigrateCommand } from './commands/migrate.js';
import { registerMutationScoreCommand } from './commands/mutation-score.js';
import { registerOpenApiDriftCommand } from './commands/openapi-drift.js';
import { registerPacksCommand } from './commands/packs.js';
import { registerReleaseBomCommand } from './commands/release-bom.js';
import { registerReleaseNotesCommand } from './commands/release-notes.js';
import { registerReviewCommand } from './commands/review.js';
import { registerReviewApproveCommand } from './commands/review-approve.js';
import { registerReviewNotifyCommand } from './commands/review-notify.js';
import { registerReviewStatusCommand } from './commands/review-status.js';
import { registerRiskCommand } from './commands/risk.js';
import { registerRulesCommand } from './commands/rules.js';
import { registerSemanticCalibrateCommand } from './commands/semantic-calibrate.js';
import { registerSemanticDiffCommand } from './commands/semantic-diff.js';
import { registerShowcaseCommand } from './commands/showcase.js';
import { registerSiteCommand } from './commands/site.js';
import { registerTraceCommand } from './commands/trace.js';
import { registerVolatilityCommand } from './commands/volatility.js';
import { type CliLocale, cliTranslate } from './i18n.js';
import { createCliIo, parseFailUnder } from './io.js';

/** Локаль CLI определяется до парсинга (нужна для справки/ошибок/doctor) — F-19.2. */
const cliLocale: CliLocale = (() => {
  try {
    const argv = process.argv.slice(2);
    const idx = argv.indexOf('--config');
    let cfgPath: string | undefined;
    if (idx >= 0) cfgPath = argv[idx + 1];
    else {
      const eq = argv.find((a) => a.startsWith('--config='));
      if (eq) cfgPath = eq.slice('--config='.length);
    }
    return workspaceFor(process.cwd(), cfgPath).getConfig().locale === 'en' ? 'en' : 'ru';
  } catch {
    return 'ru';
  }
})();

const cliIo = createCliIo(cliLocale);
const collector = createDocCollector(cliIo);
const program = new Command();
program.configureOutput({
  writeOut: (str) => process.stdout.write(cliTranslate(str, cliLocale)),
  writeErr: (str) => process.stderr.write(cliTranslate(str, cliLocale)),
});

// P2-70.3: команды вынесены в src/cli/commands/*, точка входа — только сборка и регистрация.
registerLintCommand(program, cliIo, collector, parseFailUnder);
const traceCommand = registerTraceCommand(program, cliIo, collector);
registerMigrateCommand(traceCommand, cliIo, collector);
registerDashboardCommand(program, cliIo, collector);
registerDraftCommand(program, cliIo);
registerExchangeCommand(program, cliIo, collector);
registerTestManagementCommand(program, cliIo, collector);
registerGraphCommand(program, cliIo, collector);
registerInterviewCommand(program, cliIo, collector);
registerInitCommand(program, cliIo, collector);
registerDoctorCommand(program, cliIo, collector);
registerReviewCommand(program, cliIo, collector);
registerRulesCommand(program, cliIo);
registerExplainCommand(program, cliIo);
registerCorpusCommand(program, cliIo);
registerSemanticDiffCommand(program, cliIo, collector);
registerSemanticCalibrateCommand(program, cliIo);
registerPacksCommand(program, cliIo);
registerVolatilityCommand(program, cliIo, collector);
registerOpenApiDriftCommand(program, cliIo, collector);
registerShowcaseCommand(program, cliIo, collector);
registerElicitationCommand(program, cliIo);
registerReviewStatusCommand(program, cliIo, collector);
registerReviewApproveCommand(program, cliIo);
registerReleaseNotesCommand(program, cliIo, collector);
registerReleaseBomCommand(program, cliIo, collector);
registerRiskCommand(program, cliIo, collector);
registerMutationScoreCommand(program, cliIo, collector);
registerSiteCommand(program, cliIo, collector);
registerReviewNotifyCommand(program, cliIo, collector);
registerKataCommand(program, cliIo);
registerEarsCompileCommand(program, cliIo, collector);
registerEvidenceCommand(program, cliIo, collector);

await program.parseAsync(process.argv);
