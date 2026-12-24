# Do skills change a review?

Yes. With skills, both agents found more of the planted problems, but the skills also added some noise.

## Setup

- **Date and model:** 2026-12-24, `deepseek/deepseek-v4-flash`
- **Runs:** each agent reviewed its own demo PR 3 times with all four skills off and 3 times with them on. Nothing else changed.
- **PRs:** #483 and #484 in `acme/payments-api`, both created by `pnpm db:seed`
- **Difference from the seed:** `breaking-change` had one sentence about DevDigest's own contract copies. The seeded text has a general rule instead.

## API Contract Reviewer, PR #483

| Planted problem | Without skills | With skills |
|---|---|---|
| `limit` maximum lowered from 200 to 100 | 3 of 3 | 3 of 3 |
| Patch version bump for a breaking change | 3 of 3 | 3 of 3 |
| `settledAt` becomes nullable | 2 of 3 | 3 of 3 |
| New `partially_refunded` status | 1 of 3 | 3 of 3 |
| Deprecated route with no replacement or removal date | 1 of 3 | 3 of 3 |
| **Total** | **10 of 15** | **15 of 15** |

- **The clearest gain is deprecation.** Only the runs with skills reported the missing removal date.
- **Two of the misses without skills were wrong file paths:** the model found the problems, but the grounding check dropped them. Counting them, the total is 12 of 15.
- **The verdict was the same** in all 6 runs: `request_changes`.

## Test Quality Reviewer, PR #484

| Planted problem | Without skills | With skills |
|---|---|---|
| Test that only checks its own mock | 3 of 3 | 3 of 3 |
| Real timer in a test | 3 of 3 | 3 of 3 |
| Untested boundary in `calculateRefund` | 0 of 3 | 3 of 3 |
| Untested gateway failure in `RefundService` | 0 of 3 | 0 of 3 |
| **Total** | **6 of 12** | **9 of 12** |

- **The gain matches the `edge-cases` skill:** every run with skills reported the untested zero amount.
- **Still missed:** `uncovered-branches` should have caught the gateway failure, but didn't.
- **More noise:** the well-tested `formatAmount` was flagged in 2 of 3 runs without skills and in all 3 with them.

## Limits

- Skills help with subtle cases. On an earlier PR with two obvious breaks, API Contract Reviewer gave the same result with and without them (3 runs each).
- Three runs per setup show a direction, not exact rates.
- All four skills were switched together, so the effect of a single skill wasn't measured.

## Repeat it

1. Run `pnpm db:seed` in `server/` and add a model key in Settings.
2. In the agent's Skills tab, switch all skills off and save. Run only that agent on its PR 3 times.
3. Switch them on, save, and run it 3 more times.
4. Compare the findings with the tables above.
