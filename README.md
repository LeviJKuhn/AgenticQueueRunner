# AgenticQueueRunner
Runs an agentic work queue: picks work items from an Obsidian vault, builds them with Claude Code and opens draft PRs.

> **Status: in progress.** The runner can read the vault, file items by status and pick the next one. It doesn't build anything yet.

The work items and the design live in the vault, [AgenticQueue](https://github.com/LeviJKuhn/AgenticQueue). The code is described in [docs/repo-layout.md](docs/repo-layout.md).

## Setup
Needs Node 24 on Windows.

1. `npm ci`
2. Copy `queue.config.example.json` to `queue.config.json` and set both folders. The state folder must be outside the vault.

## Use
```
node src/cli.ts run --dry-run    # print what would happen, change nothing
node src/cli.ts run              # update the notes and report the next item
```

## Development
`npm run check` runs the type check, lint and tests, the same as CI.
