---
name: feature-handoff
description: "Verify the current feature and write docs/handoff.md so a fresh agent can resume. Use when a feature is finished, before ending a session, when the context is getting long, or when the user asks for a handoff or a manual test checklist."
---

# Feature handoff

## 1. List what changed
- Run `git branch --show-current` and `git status --short` (untracked files appear only here).
- Run `git merge-base main HEAD`, then `git diff --stat <that commit>`. This covers committed and uncommitted work.
- If `main` has no commits yet, say so and use `git status` alone.

## 2. Run the checks
- Run `pnpm lint`, `pnpm typecheck` and `pnpm test` separately.
- Record each as PASS, FAIL (with the key error line) or MISSING (no such script). Never assume a result.
- A failure does not stop the handoff. Record it under known gaps.

## 3. Write the Manual Test checklist
Cover this feature only. One line per item:

`- [ ] ROLE | exact steps | expected result`

ROLE is ADMIN, TRAINER or MEMBER. Always include these negative cases:
- A MEMBER opens another member's record by changing the ID: denied.
- A TRAINER opens an unassigned member: denied.
- An invalid payload is submitted: rejected, nothing written.
- For billing or check-in: the same request is sent twice, and only one record exists.

If a negative case cannot apply to this feature, keep the line and say why.

## 4. Update `docs/handoff.md`
Create it if missing. Keep it under 80 lines. Overwrite stale sections; never append a log.

Sections, in this order:
1. Branch
2. What was built
3. Key decisions and why
4. Files touched
5. Env vars and migrations added (names only, never values)
6. Check results from step 2
7. Manual Test checklist
8. Known gaps
9. Exact next step (one concrete action, with the file to open first)

Count the lines and trim if there are 80 or more.

## 5. Finish
- Never commit to `main`. Do not commit or push in this skill.
- Remind the user to review, commit and push the `feat/*` branch themselves.
