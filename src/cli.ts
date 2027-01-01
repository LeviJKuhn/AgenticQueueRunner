#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { loadConfig } from './config.ts';
import { describeStep, runGate } from './gate.ts';
import { addPackage, PackageRefused } from './packages.ts';
import { run } from './run.ts';
import { findCheckout } from './vault/repos.ts';

const USAGE = `Usage:
  queue run [--dry-run]       Update the vault's work items and report which one is next.
                              --dry-run prints what would happen and changes nothing
  queue gate                  Check this repo: setup, build, lint and test
  queue add <package> [--dev] Add a package to this repo, if it passes the safety checks.
                              Takes a name, or a name and exact version: astro@7.5.3

Options:
  --config <file>  Use this config file instead of queue.config.json

Exit codes: 0 worked, 1 failed, 2 wrong usage, 3 package refused`;

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      'dry-run': { type: 'boolean', default: false },
      dev: { type: 'boolean', default: false },
      config: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  if (values.help) {
    console.log(USAGE);
    return 0;
  }
  const [command, ...rest] = positionals;

  if (command === 'run' && rest.length === 0) {
    const { vaultDir } = loadConfig(values.config);
    run({ vaultDir, dryRun: values['dry-run'], log: (line) => console.log(line) });
    return 0;
  }
  if (command === 'gate' && rest.length === 0) {
    const { vaultDir, stateDir } = loadConfig(values.config);
    const { ok } = await runGate(findCheckout(vaultDir, process.cwd()), stateDir, {
      onStep: (result) => console.log(describeStep(result) + (result.ok ? '' : `\n${result.detail}\n`)),
    });
    console.log(ok ? 'Gate: green' : 'Gate: red');
    return ok ? 0 : 1;
  }
  if (command === 'add' && rest.length === 1) {
    const { vaultDir, stateDir } = loadConfig(values.config);
    try {
      const record = await addPackage(findCheckout(vaultDir, process.cwd()), stateDir, rest[0]!, { dev: values.dev });
      console.log(`Added ${record.package}. New in the lockfile: ${record.added.join(', ') || 'nothing, it was already there indirectly'}.`);
      return 0;
    } catch (error) {
      if (!(error instanceof PackageRefused)) throw error;
      console.error(`Refused: ${error.message}\nNothing was installed. Don't work around this: stop and report which package is needed.`);
      return 3;
    }
  }
  console.error(USAGE);
  return 2;
}

try {
  process.exitCode = await main();
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
}
