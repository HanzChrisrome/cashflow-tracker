import { beforeEach, describe, expect, it, vi } from "vitest";

import { supabase } from "@/lib/supabase";
import {
  fetchTransactionTotals,
  listTransactions,
  MAX_ROWS,
  PAGE_SIZE,
} from "./api";
import { nowLocalInput } from "./schema";

vi.mock("@/lib/supabase", () => ({
  supabase: { from: vi.fn(), rpc: vi.fn() },
}));

const fromMock = vi.mocked(supabase.from);
const rpcMock = vi.mocked(supabase.rpc);

type QueryCall = { method: string; args: unknown[] };

function stubPages(pages: Array<{ data: unknown[]; error: unknown }>) {
  const calls: QueryCall[] = [];
  let pageIndex = 0;
  const builder: Record<string, unknown> = {};

  for (const method of [
    "select",
    "eq",
    "gte",
    "gt",
    "lt",
    "lte",
    "order",
  ]) {
    builder[method] = (...args: unknown[]) => {
      calls.push({ method, args });
      return builder;
    };
  }

  builder.range = (...args: unknown[]) => {
    calls.push({ method: "range", args });
    const page =
      pages[Math.min(pageIndex, pages.length - 1)] ?? { data: [], error: null };
    pageIndex += 1;
    return Promise.resolve(page);
  };

  fromMock.mockReturnValue(builder as never);
  return calls;
}

function pageOf(count: number, prefix = "t") {
  return Array.from({ length: count }, (_, index) => ({
    id: `${prefix}${index}`,
    account_id: "acc-1",
    type: "cash_out",
    amount: "100.00",
    fee: "5.00",
    count_fee: true,
    occurred_at: "2026-11-29T02:00:00.000Z",
    note: null,
    on_hold: false,
    released_at: null,
    accounts: { nickname: "Main", providers: { name: "GCash" } },
  }));
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("listTransactions", () => {
  it("bounds the query with an inclusive start and an exclusive end", async () => {
    const calls = stubPages([{ data: [], error: null }]);

    const from = new Date(2026, 10, 1);
    const to = new Date(2026, 11, 1);

    await listTransactions({ from, to });

    expect(calls).toContainEqual({
      method: "gte",
      args: ["occurred_at", from.toISOString()],
    });
    expect(calls).toContainEqual({
      method: "lt",
      args: ["occurred_at", to.toISOString()],
    });
    // The end bound must stay exclusive: an inclusive lte would pull
    // next-period midnight transactions into the filtered results.
    expect(calls.find((call) => call.method === "lte")).toBeUndefined();
  });

  it("sends no date bounds when the range is open", async () => {
    const calls = stubPages([{ data: [], error: null }]);

    await listTransactions();

    const bounded = calls.filter((call) =>
      ["gte", "gt", "lt", "lte"].includes(call.method),
    );
    expect(bounded).toEqual([]);
  });

  it("filters by account when one is selected", async () => {
    const calls = stubPages([{ data: [], error: null }]);

    await listTransactions({ accountId: "acc-1" });

    expect(calls).toContainEqual({
      method: "eq",
      args: ["account_id", "acc-1"],
    });
  });

  it("orders by occurred_at newest first", async () => {
    const calls = stubPages([{ data: [], error: null }]);

    await listTransactions();

    expect(calls).toContainEqual({
      method: "order",
      args: ["occurred_at", { ascending: false }],
    });
  });

  it("fetches a single page when the data fits", async () => {
    const calls = stubPages([{ data: pageOf(7), error: null }]);

    const transactions = await listTransactions();

    expect(transactions).toHaveLength(7);
    const rangeCalls = calls.filter((call) => call.method === "range");
    expect(rangeCalls).toEqual([
      { method: "range", args: [0, PAGE_SIZE - 1] },
    ]);
  });

  it("follows the pages until a short page and merges the rows", async () => {
    const calls = stubPages([
      { data: pageOf(PAGE_SIZE, "a"), error: null },
      { data: pageOf(3, "b"), error: null },
    ]);

    const transactions = await listTransactions();

    expect(transactions).toHaveLength(PAGE_SIZE + 3);
    expect(transactions[PAGE_SIZE - 1]?.id).toBe("a999");
    expect(transactions[PAGE_SIZE]?.id).toBe("b0");
    const rangeCalls = calls.filter((call) => call.method === "range");
    expect(rangeCalls).toEqual([
      { method: "range", args: [0, PAGE_SIZE - 1] },
      { method: "range", args: [PAGE_SIZE, 2 * PAGE_SIZE - 1] },
    ]);
  });

  it("stops at the safety cap when pages never end", async () => {
    const calls = stubPages([{ data: pageOf(PAGE_SIZE, "a"), error: null }]);

    const transactions = await listTransactions();

    expect(transactions).toHaveLength(MAX_ROWS);
    const rangeCalls = calls.filter((call) => call.method === "range");
    expect(rangeCalls).toHaveLength(MAX_ROWS / PAGE_SIZE);
    expect(rangeCalls[rangeCalls.length - 1]).toEqual({
      method: "range",
      args: [MAX_ROWS - PAGE_SIZE, MAX_ROWS - 1],
    });
  });

  it("maps joined rows to transaction items", async () => {
    const occurredAt = "2026-11-29T02:00:00.000Z";
    stubPages([{ data: pageOf(1), error: null }]);

    const transactions = await listTransactions();

    expect(transactions).toEqual([
      {
        id: "t0",
        type: "cash_out",
        accountId: "acc-1",
        accountLabel: "GCash · Main",
        amount: "100.00",
        fee: "5.00",
        countFee: true,
        timestamp: nowLocalInput(new Date(occurredAt)),
        note: undefined,
        onHold: false,
        releasedAt: undefined,
      },
    ]);
  });

  it("throws when the query fails", async () => {
    stubPages([{ data: [], error: new Error("boom") }]);

    await expect(listTransactions()).rejects.toThrow("boom");
  });
});

describe("fetchTransactionTotals", () => {
  it("passes the ISO bounds and the account to the rpc", async () => {
    rpcMock.mockResolvedValue({ data: [], error: null } as never);

    const from = new Date(2026, 10, 1);
    const to = new Date(2026, 11, 1);

    await fetchTransactionTotals({ accountId: "acc-1", from, to });

    expect(rpcMock).toHaveBeenCalledWith("transaction_totals", {
      p_from: from.toISOString(),
      p_to: to.toISOString(),
      p_account_id: "acc-1",
    });
  });

  it("sends nulls for an open range", async () => {
    rpcMock.mockResolvedValue({ data: [], error: null } as never);

    await fetchTransactionTotals();

    expect(rpcMock).toHaveBeenCalledWith("transaction_totals", {
      p_from: null,
      p_to: null,
      p_account_id: null,
    });
  });

  it("converts the numeric strings to centavos", async () => {
    rpcMock.mockResolvedValue({
      data: [
        {
          cash_in: "500.00",
          cash_out: "200.50",
          total_fees: "10.05",
          row_count: 3,
        },
      ],
      error: null,
    } as never);

    const totals = await fetchTransactionTotals();

    expect(totals).toEqual({
      inCentavos: 50000,
      outCentavos: 20050,
      netCentavos: -29950,
      totalFeeCentavos: 1005,
      count: 3,
    });
  });

  it("returns zeros when the rpc has no row", async () => {
    rpcMock.mockResolvedValue({ data: [], error: null } as never);

    const totals = await fetchTransactionTotals();

    expect(totals).toEqual({
      inCentavos: 0,
      outCentavos: 0,
      netCentavos: 0,
      totalFeeCentavos: 0,
      count: 0,
    });
  });

  it("throws when the rpc fails", async () => {
    rpcMock.mockResolvedValue({ data: null, error: new Error("boom") } as never);

    await expect(fetchTransactionTotals()).rejects.toThrow("boom");
  });
});
