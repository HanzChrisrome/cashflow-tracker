# Fix: production cards/export wrong — PostgREST 1000-row truncation

## Root cause

`listTransactions` fetches without pagination. PostgREST caps responses at
`max_rows = 1000` (repo `supabase/config.toml:18`, Supabase hosted default).
Production has ~3,400 transactions, so "This Month" (~3,050), "This Year" and
"All Time" (~3,403) all silently return the **same newest 1,000 rows**
(ordered `occurred_at desc`) → identical Cash In / Cash Out / Total Income
cards and identical incorrect PDF exports. Filters under the cap (Today = 115,
Last Month = 353) are correct. The dashboard is also silently affected
("Last Month" cards show ₱0; 6-month chart only renders November).

User confirmed on prod: table footer shows "of 1000" with All Time selected.

## Changes

### 1. `src/features/transactions/api.ts` — paginate `listTransactions`

- Export `PAGE_SIZE = 1000` and `MAX_ROWS = 10000`.
- Extract `buildPageQuery()` (select + `eq`/`gte`/`lt` filters + order) —
  rebuilt per page because postgrest-js builders are stateful.
- Loop: `await buildPageQuery().range(rows.length, rows.length + PAGE_SIZE - 1)`;
  accumulate raw `TransactionRow`s; stop on error / empty page / short page;
  hard stop at `MAX_ROWS`. Map rows to `TransactionItem[]` once at the end.

```ts
export const PAGE_SIZE = 1000;
export const MAX_ROWS = 10000;

export async function listTransactions({ accountId, from, to } = {}) {
  function buildPageQuery() {
    let query = supabase.from("transactions").select(`...same select...`);
    if (accountId) query = query.eq("account_id", accountId);
    if (from) query = query.gte("occurred_at", from.toISOString());
    if (to) query = query.lt("occurred_at", to.toISOString());
    return query.order("occurred_at", { ascending: false });
  }

  const rows: TransactionRow[] = [];
  while (rows.length < MAX_ROWS) {
    const { data, error } = await buildPageQuery().range(
      rows.length,
      rows.length + PAGE_SIZE - 1,
    );
    if (error) throw error;
    if (!data || data.length === 0) break;
    rows.push(...(data as unknown as TransactionRow[]));
    if (data.length < PAGE_SIZE) break;
  }

  return rows.map((row) => ({ /* same mapping as today */ }));
}
```

### 2. `src/features/reports/report-model.ts` — raise cap (user-approved)

`export const ROW_CAP = 2000;` → `5000`. (With true row counts, the export
guard becomes reachable; user chose 5,000 so current ~3,400-row ranges can
still export complete PDFs.)

### 3. `src/features/reports/ExportPdfButton.test.tsx`

Update hardcoded cap text `/2,001 transactions exceed the 2,000-row limit/`
→ `/5,001 transactions exceed the 5,000-row limit/` (the row count itself is
already dynamic via `ROW_CAP + 1`).

### 4. `src/features/transactions/api.test.ts` — rewrite for pagination

- Mock builder: `select/eq/gte/gt/lt/lte/order` chain + record calls;
  `range(from, to)` records the call and resolves the next page
  (repeats the last page when exhausted, for the cap test).
- `pageOf(count, prefix)` helper generating valid DB-shaped rows.
- Tests:
  - bounds: `gte` with `from.toISOString()`, `lt` with `to.toISOString()`,
    no `lte` (regression for the earlier boundary fix)
  - no date bounds when range open; `eq` for accountId; `order` desc
  - single short page → one `range(0, 999)` call
  - full page + short page → merged rows, `range(0,999)` + `range(1000,1999)`,
    exactly 2 range calls
  - endless full pages → stops at `MAX_ROWS` (10 pages)
  - row mapping (timestamp via `nowLocalInput`, accountLabel join)
  - error page → throws

### 5. No component changes

Transactions page cards/table, ExportPdfButton, dashboard, and
RecentTransactionsCard all consume `useTransactions` data — they become
correct automatically once the API returns complete data. Route tests mock
the API and are unaffected.

## Verification

- `npm run lint`, `npm run typecheck`, `npm test` (full suite)
- Manual (user, after deploy): "All Time" table footer should show ~3,400
  transactions; This Month / This Year / All Time cards should differ.

## Out of scope / follow-ups

- Server-side aggregation (RPC/view returning per-period sums) so cards don't
  need full row data — the scalable long-term fix once data grows past ~10k.
- No Supabase `max_rows` config change needed (pagination handles it).
- Deploy of the earlier `lt` boundary fix + this change together.
