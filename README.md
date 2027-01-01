# AgenticQueueRunner
Runs an agentic work queue: picks work items from an Obsidian vault, builds them with Claude Code and opens draft PRs.

> **Status: in progress.** The runner can read the vault, file items by status, pick the next one, and check a project with its gate. It doesn't start any agents yet.

The work items and the design live in the vault, [AgenticQueue](https://github.com/LeviJKuhn/AgenticQueue). The code is described in [docs/repo-layout.md](docs/repo-layout.md).

## Setup
Needs Node 24 on Windows.

1. `npm ci`
2. Copy `queue.config.example.json` to `queue.config.json` and set both folders. The state folder must be outside the vault.
3. `npm link`, which makes the `queue` command available everywhere. If PowerShell says running scripts is disabled, delete `queue.ps1` from the folder `npm prefix -g` prints; `queue.cmd` is used instead.

## Use
```
queue run --dry-run    # print what would happen, change nothing
queue run              # update the notes and report the next item
queue gate             # in a project: setup, build, lint and test
queue add <package>    # in a project: add a package, if it passes the safety checks
```

## Development
`npm run check` runs the type check, lint and tests, the same as CI.
