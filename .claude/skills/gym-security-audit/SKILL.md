---
name: gym-security-audit
description: "Read-only security and billing audit of this gym app's current branch, ending in SAFE TO MERGE or BLOCKED. Use when the user says audit or security review, or before merging any feature that touches auth, members, payments or memberships. Prefer this over generic security skills in this repo."
---

# Security audit

Read-only. Do not edit files, fix anything or run destructive commands.

## 1. Scope
- Use the paths the user names. Otherwise audit the current `feat/*` branch against `main`.
- Run `git merge-base main HEAD`, then `git diff <that commit>`. Also read untracked files listed by `git status --short`.
- If `main` has no commits yet, audit all application files and say so.
- Follow each changed action, route or query into the helpers it calls. State what was not reviewed.

## 2. Check
Every finding needs `file:line` evidence that you have read.

**Session and role**
- Missing or inconsistent server-side session or role check on any action or route.
- Inline role strings instead of the shared helper. UI hiding used as authorization.

**IDOR**
- Any query that takes a client-supplied ID without scoping to the user or role.
- Ownership checked after the fetch instead of in the query.

**Input and output**
- Zod missing at a boundary. Raw input spread into a write (mass assignment).
- Fields returned that should not be: full rows, hashes, tokens.

**Billing and membership**
- Double charge: missing idempotency key or unique constraint.
- Expired or cancelled membership still granting access.
- Race on check-in or payment: missing transaction, lock or unique constraint.
- Price, status or expiry accepted from the client. Money stored as a float.

**Redis**
- Cache keys not scoped to user or role. Missing TTLs.
- Missing rate limits on auth and check-in.

**Secrets**
- Secrets in code or logs. Env read without Zod validation. Secrets exposed through `NEXT_PUBLIC_*`.

## 3. Report
| Severity | Location | Issue | Fix |
|---|---|---|---|
| Critical / High / Medium / Low | `file:line` | What is wrong and how it is exploited | Proposed change |

- Sort by severity. List the check areas that had no findings in one line.
- End with the verdict on its own line: **SAFE TO MERGE** or **BLOCKED**.
- Any Critical or High finding, or an in-scope file you could not review, means BLOCKED.

## 4. Stop
Propose fixes and wait for approval. Apply nothing automatically.
