import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { routeTree } from "@/routeTree.gen";
import { supabase } from "@/lib/supabase";
import { listAccounts } from "@/features/accounts/api";
import {
  fetchTransactionTotals,
  listTransactions,
} from "@/features/transactions/api";
import type { TransactionItem } from "@/features/transactions/api";
import { nowLocalInput } from "@/features/transactions/schema";

vi.mock("@/lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: vi.fn(),
      onAuthStateChange: vi.fn(() => ({
        data: { subscription: { unsubscribe: vi.fn() } },
      })),
      signOut: vi.fn(),
    },
  },
}));

vi.mock("@/components/layout/app-shell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock("@/features/accounts/api", () => ({
  listAccounts: vi.fn(),
  getAccount: vi.fn(),
  createAccount: vi.fn(),
  updateAccount: vi.fn(),
}));

vi.mock("@/features/transactions/api", () => ({
  listTransactions: vi.fn(),
  fetchTransactionTotals: vi.fn(),
  createTransaction: vi.fn(),
  updateTransaction: vi.fn(),
  deleteTransaction: vi.fn(),
  releaseTransaction: vi.fn(),
}));

vi.mock("@/hooks/use-app-settings", () => ({
  useAppSettings: () => ({ data: 80 }),
}));

const getSession = vi.mocked(supabase.auth.getSession);
const listAccountsMock = vi.mocked(listAccounts);
const listTransactionsMock = vi.mocked(listTransactions);
const fetchTransactionTotalsMock = vi.mocked(fetchTransactionTotals);

const accounts = [
  {
    id: "acc-1",
    nickname: "Main",
    ownerName: "Juan Dela Cruz",
    monthlyLimit: "20000",
    amount: "5000",
    isActive: true,
    providerName: "GCash",
  },
  {
    id: "acc-2",
    nickname: "Store",
    ownerName: "Juan Dela Cruz",
    monthlyLimit: "10000",
    amount: "2000",
    isActive: true,
    providerName: "Maya",
  },
];

function tx(id: string, accountId: string, amount: string): TransactionItem {
  return {
    id,
    type: "cash_in",
    accountId,
    accountLabel: "GCash · Main",
    amount,
    fee: "0",
    countFee: false,
    onHold: false,
    timestamp: nowLocalInput(),
  };
}

function monthBounds(offset: number) {
  const now = new Date();
  return {
    from: new Date(now.getFullYear(), now.getMonth() + offset, 1),
    to: new Date(now.getFullYear(), now.getMonth() + offset + 1, 1),
  };
}

function renderPage(initialUrl = "/") {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [initialUrl] }),
  });

  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

beforeEach(() => {
  vi.clearAllMocks();
  getSession.mockResolvedValue({
    data: { session: { user: { id: "user-1", email: "owner@example.com" } } },
  } as never);
  listAccountsMock.mockResolvedValue(accounts);
  listTransactionsMock.mockResolvedValue([]);
  fetchTransactionTotalsMock.mockImplementation(async ({ from } = {}) => {
    const current = monthBounds(0);
    return from?.getTime() === current.from.getTime()
      ? {
          inCentavos: 110000,
          outCentavos: 50000,
          netCentavos: -60000,
          totalFeeCentavos: 500,
          count: 3,
        }
      : {
          inCentavos: 100000,
          outCentavos: 0,
          netCentavos: -100000,
          totalFeeCentavos: 0,
          count: 2,
        };
  });
});

describe("Overview page summary cards", () => {
  it("renders the cards from the server totals for both periods", async () => {
    listTransactionsMock.mockResolvedValue([tx("t1", "acc-1", "100")]);

    renderPage();

    expect(
      await screen.findByText("₱1,100.00", {}, { timeout: 5000 }),
    ).toBeInTheDocument();
    expect(screen.getByText("₱500.00")).toBeInTheDocument();
    expect(screen.getByText("+10.0%")).toBeInTheDocument();
    expect(screen.getByText("-₱100.00")).toBeInTheDocument();

    const current = monthBounds(0);
    const previous = monthBounds(-1);
    await waitFor(() => {
      expect(fetchTransactionTotalsMock).toHaveBeenCalledWith(
        expect.objectContaining(current),
      );
      expect(fetchTransactionTotalsMock).toHaveBeenCalledWith(
        expect.objectContaining(previous),
      );
    });
  });

  it("re-queries the totals when the period changes", async () => {
    const user = userEvent.setup();
    renderPage();

    expect(
      await screen.findByText("₱1,100.00", {}, { timeout: 5000 }),
    ).toBeInTheDocument();

    await user.click(screen.getByLabelText("Select period"));
    await user.click(await screen.findByRole("option", { name: "Last Month" }));

    // Both the current and previous period queries re-fire on switch; the
    // call order between them is not guaranteed.
    await waitFor(() =>
      expect(fetchTransactionTotalsMock).toHaveBeenCalledWith(
        expect.objectContaining(monthBounds(-1)),
      ),
    );
    expect(
      await screen.findByText("₱1,000.00", {}, { timeout: 5000 }),
    ).toBeInTheDocument();
  });
});
