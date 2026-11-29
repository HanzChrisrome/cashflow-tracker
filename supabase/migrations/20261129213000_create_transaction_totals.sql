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
