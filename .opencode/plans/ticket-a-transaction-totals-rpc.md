# Ticket A: server-side transaction totals (RPC) for cards

## Goal

Replace client-side card aggregation (downloading every row to sum it) with a
Postgres aggregate function. Cards on the transactions page and dashboard
become O(1) data regardless of row count. Table, chart, recent-activity, and
export keep using `listTransactions` (unchanged in this ticket).

## 1. New migration `supabase/migrations/20261129213000_create_transaction_totals.sql`

```sql
-- Server-side aggregation for summary cards. The function runs with invoker
-- rights, so the caller's row level security on public.transactions applies.
create or replace function public.transaction_totals(
  p_from timestamptz,
  p_to timestamptz,
  p_account_id uuid
)
returns table (
  cash_in text,
  cash_out text,
  total_fees text,
  row_count bigint
)
language sql
stable
as $$
  select
    coalesce(sum(
      case when t.type = 'cash_in'
        then t.amount + case when t.count_fee then t.fee else 0 end
        else 0 end), 0)::text,
    coalesce(sum(
      case when t.type = 'cash_out'
        then t.amount + case when t.count_fee then t.fee else 0 end
        else 0 end), 0)::text,
    coalesce(sum(t.fee), 0)::text,
    count(*)
  from public.transactions t
  where (p_from is null or t.occurred_at >= p_from)
    and (p_to is null or t.occurred_at < p_to)
    and (p_account_id is null or t.account_id = p_account_id)
$$;

revoke execute on function public.transaction_totals(timestamptz, timestamptz, uuid)
  from public, anon;
grant execute on function public.transaction_totals(timestamptz, timestamptz, uuid)
  to authenticated;
```

- Mirrors `summarizeTransactions` exactly: in/out = amount + counted fee,
  total_fees = all fees, start inclusive / end exclusive (`>=` / `<`).
- `language sql stable` = invoker rights → RLS applies per user, no service key.
- `::text` casts match the repo's numeric-as-text transport convention
  (`amount::text` in the existing select).
- Returns exactly one row (aggregates, no GROUP BY); PostgREST delivers it as
  a 1-element array.

## 2. `src/features/transactions/api.ts` — add fetchTransactionTotals

```ts
export type TransactionTotals = {
  inCentavos: number;
  outCentavos: number;
  netCentavos: number;
  totalFeeCentavos: number;
  count: number;
};

export async function fetchTransactionTotals({
  accountId,
  from,
  to,
}: {
  accountId?: string;
  from?: Date;
  to?: Date;
} = {}): Promise<TransactionTotals> {
  const { data, error } = await supabase.rpc("transaction_totals", {
    p_from: from?.toISOString() ?? null,
    p_to: to?.toISOString() ?? null,
    p_account_id: accountId ?? null,
  });
  if (error) throw error;

  const row = ((Array.isArray(data) ? data[0] : data) ?? {}) as {
    cash_in?: string | null;
    cash_out?: string | null;
    total_fees?: string | null;
    row_count?: number | null;
  };
  const inCentavos = Math.round(Number(row.cash_in ?? 0) * 100);
  const outCentavos = Math.round(Number(row.cash_out ?? 0) * 100);
  return {
    inCentavos,
    outCentavos,
    netCentavos: outCentavos - inCentavos,
    totalFeeCentavos: Math.round(Number(row.total_fees ?? 0) * 100),
    count: row.row_count ?? 0,
  };
}
```

## 3. `src/lib/query-keys.ts` — totals key (under the transactions prefix so existing mutation invalidations cover it)

```ts
totals: (filters: { accountId?: string; from?: string; to?: string }) =>
  ["transactions", "totals", filters] as const,
```

## 4. `src/features/transactions/hooks.ts` — add useTransactionTotals

Same shape as `useTransactions` (query key from ISO strings, `placeholderData:
keepPreviousData` so cards behave like today while switching filters).

## 5. `src/routes/_authenticated/transactions.tsx` — cards from the RPC

- Add `useTransactionTotals({ accountId: selectedAccountId, from: range?.start,
  to: range?.end })`.
- Cards read `totalsQuery.data` with `?? 0` fallbacks (same ₱0.00 loading
  behavior as today); drop the `summarizeTransactions` import.
- Table + ExportPdfButton unchanged (still `useTransactions`).

## 6. `src/routes/_authenticated/index.tsx` — dashboard cards from the RPC

- `const currentRange = periodRange(period)` / `previousRange = previousPeriodRange(period)`.
- Two `useTransactionTotals` calls (current + previous) feed the Cash In / Cash
  Out cards and `percentChangeLabel`.
- Chart (`monthlyCashIn`) + `RecentTransactionsCard` keep `useTransactions()`
  (Ticket C). Drop `summarizeTransactions` import.

## 7. Tests

- `src/features/transactions/api.test.ts`: add `rpc: vi.fn()` to the supabase
  mock; new `fetchTransactionTotals` describe —
  - called with `p_from`/`p_to` ISO strings + `p_account_id`
  - open range → null params
  - numeric strings → centavos (+net, count)
  - empty array data → zeros
  - error → throws
- `src/routes/_authenticated/transactions.test.tsx`: add
  `fetchTransactionTotals` to the api module mock; rework the
  "recalculates the summary cards" test to drive cards via the RPC mock;
  assert the RPC receives the same today/month bounds as `listTransactions`.
- NEW `src/routes/_authenticated/index.test.tsx`: dashboard test following the
  transactions route-test pattern (mock supabase auth, app shell, accounts api,
  transactions api, `@/hooks/use-app-settings`):
  - cards show RPC values for the default "This Month" (e.g. Cash In ₱1,100.00)
  - "+10.0%" change badge from the previous-period RPC
  - recent transactions list renders from `listTransactions` rows
  - both period ranges requested

## Verification

1. `npx supabase migration up` (non-destructive local apply)
2. Curl the local RPC with the service key and month bounds — expect sane
   non-zero totals for October (the local data)
3. `npm run lint`, `npm run typecheck`, `npm test`

## Out of scope (follow-ups)

- Ticket B: server-side pagination for the transactions table
- Ticket C: dashboard chart via grouped RPC; export summary via RPC
- Known limitation until then: export still sums fetched rows (capped at
  MAX_ROWS 10k; export guard triggers at ROW_CAP 5k first, so cards and export
  stay consistent)
