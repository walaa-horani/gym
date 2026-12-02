# Handoff

## Branch
`feat/ci-workflow`. The repo has no commits and no `main` branch yet; everything is untracked.

## What was built
- `.github/workflows/ci.yml`: on every pull request to `main`, starts PostgreSQL and Redis service containers, installs with a frozen lockfile and runs `pnpm verify`.
- `typecheck` and `test` scripts, plus Vitest, so `pnpm verify` runs end to end.
- Earlier, still uncommitted: agent setup (`CLAUDE.md`, `.claude/` rules, skills and branch hook).

## Key decisions and why
- `postgres:17-alpine` and `redis:7-alpine`: no Compose file exists to copy versions from. Keep both in sync once one is added.
- Node 24 and pnpm 12.25.1: match the local machine. `package.json` has no `packageManager` field, so pnpm is pinned in the workflow.
- Service credentials are throwaway values in the workflow. No GitHub secrets are used, and the token is read-only.
- Vitest chosen by the user. Node environment only: tests target server logic, so jsdom and React Testing Library are not installed.
- `typecheck` runs `next typegen` first because `next-env.d.ts` and route types are not committed.
- `test` uses `--passWithNoTests` because no application logic exists to test yet.
- `@types/node` moved from 20 to 24: Vitest 5 requires it.

## Files touched
- `.github/workflows/ci.yml` (new)
- `vitest.config.mts` (new)
- `package.json`, `pnpm-lock.yaml`
- `docs/handoff.md` (new)

## Env vars and migrations added
- CI only: `DATABASE_URL`, `REDIS_URL`. The names are assumed; no application code reads them yet.
- Migrations: none.

## Check results
- `pnpm lint`: PASS
- `pnpm typecheck`: PASS
- `pnpm test`: PASS, but with zero test files
- `pnpm verify`: PASS locally and in a clean Linux Node 24 container
- actionlint on `ci.yml`: PASS
- Both service images reached healthy locally with the workflow's health commands.
- The workflow has not run on GitHub.

## Manual Test checklist
This feature has no application roles. The tester is whoever can open pull requests (listed as ADMIN).
- [ ] ADMIN | Open a pull request from a `feat/*` branch to `main` | CI starts, both services become healthy, `pnpm verify` runs
- [ ] ADMIN | Open a pull request to a branch other than `main` | CI does not start
- [ ] ADMIN | Push a lint error to an open pull request | CI fails
- [ ] ADMIN | Push a type error, then a failing test, to an open pull request | CI fails each time
- [ ] ADMIN | Push twice quickly to an open pull request | The first run is cancelled
- [ ] MEMBER | Open another member's record by changing the ID | Not applicable: no member records exist yet
- [ ] TRAINER | Open an unassigned member | Not applicable: no trainer assignments exist yet
- [ ] ANY ROLE | Submit an invalid payload | Not applicable: no endpoints exist yet

## Known gaps
- A green `pnpm test` proves nothing yet. Remove `--passWithNoTests` when the first real test lands.
- `pnpm peers check` warns that three ESLint plugins do not declare support for ESLint 10. Lint still passes.
- No migration step in CI: Drizzle is not installed. Add one before `pnpm verify` when it is.
- A failing CI run does not block merging until `verify` is a required check on `main`.
- `main` must exist on GitHub before a pull request can be opened. There is no git remote yet.

## Exact next step
Open `.github/workflows/ci.yml`, review it, then create `main`, add a GitHub remote and open the first pull request.
