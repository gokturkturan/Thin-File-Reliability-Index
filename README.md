# Thin-File Reliability Index

A small TypeScript service that syncs bank transactions from the Banking API into SQLite and computes a deterministic, explainable Reliability Index (0–100) from the local data only.

Stack: Node.js 22+, TypeScript (strict), Express 5, SQLite via better-sqlite3, Vitest + supertest. Two runtime dependencies.

## Setup and run

Requires Node.js 22 or 24 (better-sqlite3 ships prebuilt binaries for both, so no C++ toolchain is needed).

```bash
npm install
cp .env.example .env          # Windows: copy .env.example .env
npm start                     # http://localhost:3000
```

| Variable | Default | Purpose |
|---|---|---|
| `BANKING_API_BASE_URL` | required | Banking API base URL |
| `BANKING_API_KEY` | required | Bearer token for the Banking API |
| `PORT` | `3000` | HTTP port |
| `DB_PATH` | `./data/reliability.db` | SQLite file (created on startup) |
| `SYNC_DEFAULT_FROM` | `2025-09-01` | Default start of the sync range |

```bash
npm test          # 61 tests, no network
npm run test:tz   # the same suite under UTC+14 and UTC-11
npm run typecheck
npm run smoke     # with the service running: syncs and scores all 10 test users against the real API
```

## Example requests

```bash
# Sync. Optional ?from=&to= (YYYY-MM-DD); defaults are SYNC_DEFAULT_FROM and today (UTC).
# The mock data runs until 2027-06-30, so pass `to` to include it.
curl -X POST "http://localhost:3000/api/users/user_1001/sync?to=2027-06-30"
```

```json
{ "user_id": "user_1001", "synced_accounts": 2, "new_transactions": 631, "duplicate_transactions": 0,
  "rejected_transactions": 0, "synced_from": "2025-09-01", "synced_to": "2027-06-30" }
```

```bash
curl "http://localhost:3000/api/users/user_1001/reliability?as_of=2026-02-20"
```

```json
{
  "user_id": "user_1001",
  "as_of": "2026-02-20",
  "window": { "from": "2025-09-01", "to": "2026-02-20" },
  "currency": "EUR",
  "model_version": "1.0.0",
  "reliability_index": 61,
  "score_band": "MEDIUM",
  "metrics": {
    "income_regularity": 0.83, "income_coverage_ratio": 1.34, "essential_payments_consistency": 0.89,
    "good_months": 4, "negative_balance_days": 54, "late_fee_events": 1,
    "savings_rate": 0.07, "high_risk_spending_share": 0
  },
  "components": {
    "income_regularity": 21, "income_coverage": 18, "essential_payments_consistency": 22,
    "resilience": { "savings": 8, "negative_balance": -6, "late_fees": -2, "high_risk": 0, "total": 0 }
  },
  "drivers": [
    "Essential payments present in 32/36 category-months (+22)",
    "Income present in 5/6 months (+21)",
    "Income covers essential expenses (1.34x) (+18)",
    "Net savings of €900.00 (7% of income) (+8)",
    "Estimated 54 day(s) with a negative running balance (-6)",
    "1 late fee event(s) (-2)",
    "0% of spending in high-risk categories (0)"
  ],
  "data_warnings": []
}
```

For user_1001 at `as_of=2026-02-20`, five of the example response's metrics come out exactly (0.83, 0.89, 4, 54, 1). That is also a golden test (`test/scoring.test.ts`) on recorded API data. The coverage ratio is 1.34 rather than the illustrative 1.41, because only the `income` group counts as income (see Assumptions).

## API contract

| Situation | Status | `error.code` |
|---|---|---|
| `as_of` missing or not a calendar date (`2026-02-30`, `2026-2-5`) | 400 | `INVALID_AS_OF` |
| `as_of` and legacy `from` both sent and different | 400 | `CONFLICTING_PARAMETERS` |
| Sync `from`/`to` invalid or `from > to` | 400 | `INVALID_DATE_RANGE` |
| Banking API does not know the user | 404 | `USER_NOT_FOUND` |
| User has no completed sync | 404 | `USER_NOT_SYNCED` |
| No single completed sync covers the whole scoring window | 409 | `SYNC_COVERAGE_INSUFFICIENT` (details list the required window and the completed ranges) |
| Banking API failed after retries; nothing was written | 502 | `UPSTREAM_ERROR` |

Every error has the same shape: `{ "error": { "code", "message", "details"? } }`. 409 because the request is valid but the service's state cannot answer it yet; a sync fixes it.

`as_of` is the canonical parameter. `from` is accepted as an alias because the example response and an earlier contract use that name.

## Architecture

```mermaid
flowchart LR
  R[routes/*] --> S[services/syncService]
  R --> RS[services/reliabilityService]
  S --> C[clients/bankingClient] --> API[(Banking API)]
  S --> Repo[repositories/*] --> DB[(SQLite)]
  RS --> Repo
  RS --> D[domain/scoring<br/>pure function]
```

Express 5 forwards errors thrown in async handlers to one error middleware, which owns the error format. The scoring path never calls the Banking API. `domain/` holds pure code (dates, scoring) with no I/O and no clock. Wiring is done by hand in `buildApp(deps)`, which lets tests pass an in-memory DB and a fake `fetch`.

```mermaid
sequenceDiagram
  participant Client
  participant Sync as syncService
  participant Bank as bankingClient
  participant DB as SQLite
  Client->>Sync: POST /sync?from&to
  Sync->>DB: sync_runs: running
  Sync->>Bank: categories, accounts
  loop each account
    loop until next_cursor is null (cap 1000 pages, repeated cursor = error)
      Bank-->>Sync: page of 15, any order
    end
  end
  Sync->>Sync: validate (EUR, date, amount sign vs type), dedupe by id
  alt everything fetched
    Sync->>DB: one transaction: categories, accounts, INSERT ... ON CONFLICT DO NOTHING, run = completed
    Sync-->>Client: 200 summary
  else any error
    Sync->>DB: run = failed (no transactions written)
    Sync-->>Client: 502 / 404
  end
```

## Scoring model

Window: the calendar month of `as_of` plus the five preceding months, `as_of` included. Dates are handled as `YYYY-MM-DD` strings with integer arithmetic, so the host timezone cannot affect results. Money is stored in integer cents.

| Component | Points | Rule |
|---|---|---|
| A. Income regularity | 0–25 | `round(months_with_income / 6 × 25)`. Income = transactions in the `income` group with a positive amount |
| B. Income coverage | 0–25 | Ratio `income / essential spend`, mapped piecewise-linear: 0x→0, 1x→15, 2x→23, then +2 per extra 1x up to 25 (diminishing returns). No essential spend → ratio `null`, 0 points |
| C. Essential consistency | 0–25 | `round(category-months present / (6 × essential categories) × 25)`; essential categories come from the dictionary |
| D. Savings | 0 to +25 | Net money moved into savings / income; 20% of income → 25 points. Withdrawals from savings reduce it |
| D. Negative balance days | 0 to −10 | Running balance across all accounts, starting at 0 on the window start; 90+ negative days → −10 |
| D. Late fees | 0 to −5 | −2 per `fees` transaction |
| D. High-risk spending | 0 to −5 | Share of spending in `high_risk`; 10%+ → −5. Spending excludes moves to/from savings |

Total = `clamp(A + B + C + D, 0, 100)`. Bands: LOW 0–49, MEDIUM 50–74, HIGH 75–100. All constants live in one `MODEL` object in `src/domain/scoring.ts`, next to `MODEL_VERSION`. Drivers list every component with its points, largest impact first. `data_warnings` flags short histories so "no data" is not read as "bad behaviour".

## Assumptions

1. **Income is the `income` group only.** The spec says "income (or a credit)". Credits also include transfers into savings, which would count the same money as both income and savings. user_1010 has only such transfers and would otherwise look like an earner.
2. **`amount` sign is the source of truth for direction.** `type` is redundant. A record where they disagree is rejected and counted in `rejected_transactions`, not guessed.
3. **Negative balance days are an estimate.** The account `balance` field does not reconcile with the ledger (walking back from it gives user_1001 an opening balance of about −€17,000) and its as-of time is unknown. The running balance therefore starts at 0 on the first day of the window, summed across all of the user's accounts.
4. **Coverage means one completed sync whose `[from, to]` contains the whole window.** A failed sync writes nothing and never counts.
5. **Savings**: debits to the `savings` category from a checking account and credits on a savings account count as saving; debits on a savings account are withdrawals.
6. **No essential spend** gives 0 coverage points rather than full points: absence of evidence is not evidence of coverage.
7. `good_months` is not defined in the spec: a month with income where income ≥ essential spend.
8. A transaction id seen again (in the same sync or a later one) is a duplicate and is never updated, because ids are immutable.

## Decision record

| Decision | Choice | Why within this timebox | Limitation or risk | Production trigger or next step |
|---|---|---|---|---|
| Sync atomicity | Fetch everything, then write it all plus the `completed` run in one DB transaction | Simplest way to guarantee a partial sync can never produce a score | Memory grows with history; one failed page discards the whole sync | Large histories → per-account checkpoints and resumable syncs |
| Storage | SQLite, `id` primary key, `(user_id, date)` index | Survives restarts, uniqueness enforced by the DB, no setup | Single writer, single node | Multiple instances or real traffic → Postgres with the same schema |
| Date handling | `YYYY-MM-DD` strings and integer arithmetic, no `Date` in the domain | Timezone bugs become impossible rather than tested away | No time-of-day | If upstream sends timestamps, normalise to UTC dates once at ingestion |
| Income definition | `income` group only | Avoids counting transfers as income | Real income with a wrong category is missed | Validate with Data Science / Risk on labelled data |
| Negative balance | Estimated running balance from 0 at window start | Upstream balance is not usable; method is explainable | Overstates negatives early in the window for users with a real buffer | Ask the Banking API for dated balance snapshots |

## Top risks before production (ranked)

1. **Data completeness and reconciliation.** Offset cursors can skip or repeat records if data changes during a sync, and upstream corrections or deletions are never seen. A wrong ledger gives a wrong score silently. Next: per-account count/hash reconciliation and a stable cursor or snapshot from the API.
2. **Model governance and fairness.** The income definition and the "all six essential categories" denominator can systematically lower scores for gig workers, people paid in cash, or people living with family. Scores are not stored with their inputs. Next: persist score runs (model version, sync id, dictionary version), shadow-test changes, monitor bands by segment, add a human review path.
3. **Operational resilience.** Sync runs in the request, with retries but no circuit breaker, rate limiting or metrics. Next: move sync to a background job with per-user locking, add a circuit breaker and metrics (sync duration, failure rate, duplicate rate, score distribution).

## One assumption to validate

With **Data Science / Risk**: should income be the `income` group only, or all credits? It changes A, B and the savings rate, it is the biggest swing factor in the score, and it has fairness consequences for people whose income arrives as transfers.

## Scoring limitations and bias

- Category-based: depends on upstream merchant categories being right; the service treats them as authoritative.
- One bank connection is not the whole picture. Income or rent paid from another account is invisible.
- Requiring all six essential categories penalises people who do not have them (no car-free commute, no rent because they live with family, no healthcare spend). Healthcare spend can also act as a proxy for health or disability.
- Irregular income (gig, seasonal, freelance) scores lower on A even when the yearly total is good.
- Short histories (user_1005) score low because of missing months, not bad behaviour. `data_warnings` makes this visible, but the number alone does not.
- High-risk categories (gambling, crypto) may correlate with demographics and need monitoring before they drive decisions.
- The score is a heuristic, not a calibrated probability. It has not been validated against outcomes.

## API design notes (Banking API)

- `type` duplicates the sign of `amount`, so two fields can disagree; one should go.
- Offset-based cursors are unstable under concurrent changes; keyset cursors or snapshot tokens would be safer.
- Invalid dates are accepted silently (`from=2026-02-30` returns March data), and an unknown account returns 200 with an empty list instead of 404.
- `balance` has no as-of timestamp and does not reconcile with the transactions.
- The example reliability response's `from` field holds the `as_of` value; this service returns `as_of` and an explicit `window` instead, and accepts `from` as an alias.

## Time allocation and omitted work

Approximate split of the 4-hour timebox:

| Activity | Time |
|---|---|
| Reading the spec and OpenAPI, probing the API | 25 min |
| Dates and scoring (pure domain) | 70 min |
| Banking client, repositories, sync | 60 min |
| HTTP layer and error contract | 20 min |
| Tests | 40 min |
| README | 25 min |

Deliberately left out: concurrent-sync protection (out of scope), incremental sync (each sync fetches its full range; dedupe keeps it idempotent), parallel account fetching, circuit breaker and rate limiting, persisted score history, authentication of this service, reconciliation of upstream deletions, metrics and tracing. Each is listed above with the trigger that would bring it in.

## AI usage

I used Claude (Anthropic) as a pair programmer throughout:

- **Analysis:** reading the spec and OpenAPI document, and probing the Banking API to find its real behaviour (page size, unordered results, unvalidated dates, the unreconcilable `balance` field).
- **Drafting:** the implementation, tests and this README were drafted with AI assistance, including the initial point mappings in `MODEL`.

What I did myself:

- Made the judgement calls where the spec is open: income = `income` group only, the estimated negative-balance method, a parametric sync range, Express instead of Fastify, and SQLite as storage.
- Reviewed every file and the scoring mappings, and checked the result against the spec's example response (`test/scoring.test.ts` reproduces it for user_1001).
- Ran the type check, the test suite (including the two-timezone run) and the smoke test against the real Banking API.

I can explain, defend and change any part of the code.
