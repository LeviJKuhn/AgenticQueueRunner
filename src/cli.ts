import { parseArgs } from 'node:util';
import { loadConfig } from './config.ts';
import { run } from './run.ts';

const USAGE = `Usage: node src/cli.ts run [--dry-run] [--config <file>]

  run          Bring the vault's work items up to date and report which one is next
  --dry-run    Print what would happen without changing anything
  --config     Use this config file instead of queue.config.json`;

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      'dry-run': { type: 'boolean', default: false },
      config: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  if (values.help) {
    console.log(USAGE);
  } else if (positionals.length !== 1 || positionals[0] !== 'run') {
    console.error(USAGE);
    process.exitCode = 2;
  } else {
    const { vaultDir } = loadConfig(values.config);
    run({ vaultDir, dryRun: values['dry-run'], log: (line) => console.log(line) });
  }
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
}
