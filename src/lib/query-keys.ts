export const queryKeys = {
  auth: {
    user: ["auth", "user"] as const,
  },
  providers: {
    all: ["providers"] as const,
  },
  appSettings: {
    all: ["app-settings"] as const,
  },
  accounts: {
    all: ["accounts"] as const,
    detail: (id: string) => ["accounts", id] as const,
  },
  transactions: {
    all: ["transactions"] as const,
    list: (filters: { accountId?: string; from?: string; to?: string }) =>
      ["transactions", filters] as const,
    totals: (filters: { accountId?: string; from?: string; to?: string }) =>
      ["transactions", "totals", filters] as const,
  },
};
