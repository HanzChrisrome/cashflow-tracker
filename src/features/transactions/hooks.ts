import {
  useMutation,
  useQuery,
  useQueryClient,
  keepPreviousData,
} from "@tanstack/react-query";
import { queryKeys } from "@/lib/query-keys";
import {
  createTransaction,
  deleteTransaction,
  fetchTransactionTotals,
  listTransactions,
  releaseTransaction,
  updateTransaction,
} from "./api";
import type { TransactionFormValues } from "./schema";

export function useTransactionTotals({
  accountId,
  from,
  to,
}: {
  accountId?: string;
  from?: Date;
  to?: Date;
} = {}) {
  return useQuery({
    queryKey: queryKeys.transactions.totals({
      accountId: accountId ?? undefined,
      from: from?.toISOString(),
      to: to?.toISOString(),
    }),
    queryFn: () => fetchTransactionTotals({ accountId, from, to }),
    placeholderData: keepPreviousData,
  });
}

export function useTransactions({
  accountId,
  from,
  to,
}: {
  accountId?: string;
  from?: Date;
  to?: Date;
} = {}) {
  return useQuery({
    queryKey: queryKeys.transactions.list({
      accountId: accountId ?? undefined,
      from: from?.toISOString(),
      to: to?.toISOString(),
    }),
    queryFn: () => listTransactions({ accountId, from, to }),
    placeholderData: keepPreviousData,
  });
}

export function useSaveTransaction(transactionId?: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (values: TransactionFormValues) =>
      transactionId
        ? updateTransaction(transactionId, values)
        : createTransaction(values),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.transactions.all });
      queryClient.invalidateQueries({ queryKey: queryKeys.accounts.all });
    },
  });
}

export function useDeleteTransaction() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (id: string) => deleteTransaction(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.transactions.all });
      queryClient.invalidateQueries({ queryKey: queryKeys.accounts.all });
    },
  });
}

export function useReleaseTransaction() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (id: string) => releaseTransaction(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.transactions.all });
    },
  });
}
