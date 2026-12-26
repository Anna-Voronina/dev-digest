## Summary

Describe each change in its own bullet: start with a bold title, then explain what changed and why.

## Critical changes

List what must be done or known before running this change: new dependencies, migrations, environment variables or breaking changes. Otherwise leave `-`.

## References

- **Plan or spec:** `docs/plans/`, `docs/specs/` or `<package>/specs/`
- **Issue or ticket:** code and link
- **Optional:** screenshots, screencasts or other links

## Checklist

Tick each item once it's done. Items that don't apply to your change can stay unticked.

- [ ] I ran `/pr-self-review` and fixed the critical findings
- [ ] Typecheck + tests pass in changed packages (`reviewer-core` change → also `server`)
- [ ] `server` or `reviewer-core` change → `pnpm check:layers` passes in `server`
- [ ] New behaviour has tests
- [ ] No secrets, `.env` or `server/clones/` committed
- [ ] UI text → in `messages/en/*.json`, not hardcoded
- [ ] Docs / insights updated if needed
- [ ] Schema change → new migration via `pnpm db:generate`, old ones untouched
- [ ] `@devdigest/shared` change → made in both copies
