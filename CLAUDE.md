@AGENTS.md

# Gym Management System

## Stack and commands
- Next.js 16.5 (App Router, no `src/`), React 19, TypeScript strict, Tailwind 4, pnpm. Import alias `@/*` is the repo root.
- PostgreSQL via Drizzle ORM, Redis via Docker Compose, Zod. Check `package.json` before importing: not all are installed yet.
- Roles: ADMIN, TRAINER, MEMBER.
- Before calling any task done, all three must pass: `pnpm lint`, `pnpm typecheck`, `pnpm test`.
- If a script is missing from `package.json`, report it as MISSING. Missing is not a pass.

## Git
- Work only on `feat/<short-name>` branches. One feature per branch.
- Never commit to, push to, or merge into `main`.
- If the current branch is `main`, create a `feat/*` branch before editing.

## Authorization
- Enforce RBAC server-side only: Server Actions, Route Handlers, data-access layer. Hiding UI is never authorization.
- Start every mutation and every read of non-public data with a session check and a role check.
- Use one shared helper (e.g. `requireRole()`) as the single source of truth. Never write inline role strings.

## IDOR prevention
- Never trust an ID from the client.
- Scope every query by session user and role. MEMBER: own records only. TRAINER: only assigned members. ADMIN: full access.
- Put ownership checks in the query's WHERE clause or the data-access layer, never after fetching.

## Validation
- Parse every external input with Zod at the boundary: body, params, searchParams, form data, webhooks.
- Derive TypeScript types from the schema.
- Never spread raw input into Drizzle writes. Whitelist fields; no mass assignment of `role`, `memberId`, etc.

## Secrets and env
- Never log or commit secrets.
- Validate env with Zod at startup.

## Tests
- Write only high-value tests: authorization/IDOR, billing and membership state, concurrency (double check-in, double payment), input validation on security-relevant paths.
- Skip trivial UI and snapshot tests.

## Handoff
- Read `docs/handoff.md` at session start, if it exists.
- After each feature, or when the session gets long, run the `feature-handoff` skill so a fresh agent can continue.

## Pointers
- Detailed rules live in `.claude/rules/`. Skills: `feature-handoff`, `gym-security-audit`.
- Rules load by `paths:` glob. If new DB, action, route or Redis code falls outside the globs, update them in the same change.
