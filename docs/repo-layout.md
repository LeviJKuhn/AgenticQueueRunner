# Repo layout

How the runner's code is organized, and where the parts that aren't built yet will go. The step numbers match the [setup checklist](https://github.com/LeviJKuhn/AgenticQueue/blob/master/Setup/Agentic%20Queue%20Setup%20Checklist.md).

## Today (step 5, and the gate and packages from step 6)

```text
src/
  cli.ts                Reads the command line and config, then calls a command
  config.ts             Loads and checks queue.config.json
  gate.ts               `queue gate`: checks the package files, then runs setup, build, lint and test
  packages.ts           `queue add`: the safety checks, the install, and the record the gate relies on
  process.ts            Runs commands with a time limit, npm without a shell, and git
  run.ts                One pass over the queue: load, pick, plan, then update notes
  queue/                Decisions. Pure functions: no files, no clock
    item.ts             What a work item is, and its allowed values
    pick.ts             Which item is next, and why the others aren't
    plan.ts             The status and folder each item should have
  vault/                The only code that touches the vault
    load.ts             Notes -> work items, plus a list of notes that make no sense
    frontmatter.ts      Changes runner-owned properties without touching anything else
    repos.ts            Reads Repos/*.md, and finds which repo a folder or worktree belongs to
    update.ts           The safe write: skip recent edits, re-read, write, move
test/                   Mirrors src/. Tests use throwaway vaults in the temp folder
docs/
.github/workflows/      CI: types, lint and tests on Windows
queue.config.example.json
```

## Later in the MVP

```text
src/
  worktree.ts           (6) A worktree and claude/ branch per item
  stage/                (6) Starts `claude -p`, tracks attempts and limits, reads results
  github.ts             (7) Secret scan, push, draft PR, and noticing merges
prompts/
  shared/public-output.md   (6) Added to every prompt
  build.md                  (6)
```

## Rules that shape the layout

- **Decisions and effects are separate.** `queue/` says what should happen, and `run.ts` makes it happen. That's why a dry run is accurate: it makes the same decisions and skips only the writing.
- **All vault writes go through `vault/update.ts`.** It's the one place that enforces the 30-second rule, the re-read and property ownership.
- **Local state stays out of the repo.** Logs, locks and results go in the state folder, and `queue.config.json` is ignored by git because it holds local paths.
- **No build step.** Node 24 runs TypeScript directly, and `tsc` only checks types. `yaml` is the only runtime dependency.

## Choices the design doc leaves open

- **A missing or unreadable dependency** makes an item wait with the reason in `waiting`, so fixing the link is enough to release it. Only a cycle or a dropped dependency blocks.
- **Unticking `ready` on a queued item** sends it back to `Filed`. Once an item is `Active`, unticking `ready` does nothing; use `paused` or `dropped`.
- **Priority is inherited only from items that could run.** A paused, blocked or not-ready item doesn't push its dependencies forward.
- **Package limits:** a version must be at least 7 days old, and the package needs 10,000 downloads a week. The age limit also covers the packages it brings in; the download limit only covers the one asked for.
- **Any edit to `package.json` counts as a package change,** including its scripts. An item that needs one fails the gate, so a person has to make that edit.
- **The gate needs a `test` command.** Without tests, green would mean nothing.
- **"Oldest" means the `created` date,** then the name, because notes don't record when they were queued.
- **Unblocking by hand:** set `status` back to `queued`, and the next run moves the note and clears `blocked_reason`.
