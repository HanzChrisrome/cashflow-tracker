import { beforeEach, describe, expect, it, vi } from "vitest";

import { supabase } from "@/lib/supabase";
import { listTransactions } from "./api";
import { nowLocalInput } from "./schema";

vi.mock("@/lib/supabase", () => ({
  supabase: { from: vi.fn() },
}));

const fromMock = vi.mocked(supabase.from);

type QueryCall = { method: string; args: unknown[] };

function stubQuery(result: { data: unknown; error: unknown }) {
  const calls: QueryCall[] = [];
  const builder: Record<string, unknown> = {};

  for (const method of ["select", "eq", "gte", "gt", "lt", "lte"]) {
    builder[method] = (...args: unknown[]) => {
      calls.push({ method, args });
      return builder;
    };
  }

  builder.order = (...args: unknown[]) => {
    calls.push({ method: "order", args });
    return Promise.resolve(result);
  };

  fromMock.mockReturnValue(builder as never);
  return calls;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("listTransactions", () => {
  it("bounds the query with an inclusive start and an exclusive end", async () => {
    const calls = stubQuery({ data: [], error: null });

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
    const calls = stubQuery({ data: [], error: null });

    await listTransactions();

    const bounded = calls.filter((call) =>
      ["gte", "gt", "lt", "lte"].includes(call.method),
    );
    expect(bounded).toEqual([]);
  });

  it("filters by account when one is selected", async () => {
    const calls = stubQuery({ data: [], error: null });

    await listTransactions({ accountId: "acc-1" });

    expect(calls).toContainEqual({
      method: "eq",
      args: ["account_id", "acc-1"],
    });
  });

  it("orders by occurred_at newest first", async () => {
    const calls = stubQuery({ data: [], error: null });

    await listTransactions();

    expect(calls).toContainEqual({
      method: "order",
      args: ["occurred_at", { ascending: false }],
    });
  });

  it("maps joined rows to transaction items", async () => {
    const occurredAt = "2026-11-29T02:00:00.000Z";
    stubQuery({
      data: [
        {
          id: "t1",
          account_id: "acc-1",
          type: "cash_out",
          amount: "100.00",
          fee: "5.00",
          count_fee: true,
          occurred_at: occurredAt,
          note: null,
          on_hold: false,
          released_at: null,
          accounts: { nickname: "Main", providers: { name: "GCash" } },
        },
      ],
      error: null,
    });

    const transactions = await listTransactions();

    expect(transactions).toEqual([
      {
        id: "t1",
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
    stubQuery({ data: null, error: new Error("boom") });

    await expect(listTransactions()).rejects.toThrow("boom");
  });
});
