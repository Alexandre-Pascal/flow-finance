import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/finance/rematch-recurring-payments", () => ({
  rematchRecurringPaymentsForUser: vi.fn(async () => ({ matched: 0 })),
}));
vi.mock("@/lib/finance/rematch-categories", () => ({
  rematchCategoriesForUser: vi.fn(),
}));
vi.mock("./jwt", () => ({ createEnableBankingJwt: async () => "jwt" }));

import { syncUserFinanceData } from "./sync";

type Row = Record<string, unknown>;

/** Supabase en mémoire, limité aux opérations utilisées par la sync. */
function fakeSupabase(tables: Record<string, Row[]>) {
  return {
    from(table: string) {
      const filters: ((row: Row) => boolean)[] = [];
      let patch: Row | null = null;
      const run = () => {
        const rows = (tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
        if (patch) rows.forEach((r) => Object.assign(r, patch));
        return { data: rows.map((r) => ({ ...r })), error: null };
      };
      const query = {
        select: () => query,
        update: (values: Row) => ((patch = values), query),
        eq: (k: string, v: unknown) => (filters.push((r) => r[k] === v), query),
        in: (k: string, v: unknown[]) => (filters.push((r) => v.includes(r[k])), query),
        not: (k: string) => (filters.push((r) => r[k] != null), query),
        maybeSingle: async () => ({ data: run().data[0] ?? null, error: null }),
        upsert: async (rows: Row[]) => (tables[table].push(...rows), { error: null }),
        then: (resolve: (v: unknown) => unknown) => resolve(run()),
      };
      return query;
    },
  } as unknown as SupabaseClient;
}

function setup(failure: { status: number; error: string }) {
  const tables: Record<string, Row[]> = {
    profiles: [],
    transactions: [],
    bank_connections: [
      { id: "ca", user_id: "u", status: "active" },
      { id: "revolut", user_id: "u", status: "active" },
    ],
    accounts: [
      { id: "a1", user_id: "u", connection_id: "ca", external_uid: "uid-ca", balance: 5 },
      { id: "a2", user_id: "u", connection_id: "revolut", external_uid: "uid-rev", balance: 0 },
    ],
  };
  const fetchMock = vi.fn(async (url: string) => {
    if (url.includes("uid-ca")) return Response.json(failure, { status: failure.status });
    if (url.endsWith("/balances"))
      return Response.json({ balances: [{ balance_type: "CLAV", balance_amount: { amount: "42", currency: "EUR" } }] });
    return Response.json({
      transactions: [{ entry_reference: "t1", booking_date: "2026-12-20", transaction_amount: { amount: "3", currency: "EUR" } }],
    });
  });
  vi.stubEnv("ENABLE_BANKING_APP_ID", "app");
  vi.stubGlobal("fetch", fetchMock);
  return { tables, fetchMock, supabase: fakeSupabase(tables) };
}

describe("syncUserFinanceData", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("synchronise les autres banques quand un consentement a expiré", async () => {
    const { tables, fetchMock, supabase } = setup({ status: 401, error: "CLOSED_SESSION" });

    const result = await syncUserFinanceData("u", "default", supabase);

    expect(result).toMatchObject({ synced: 1, failed: 1 });
    expect(tables.accounts[1].balance).toBe(42);
    expect(tables.accounts[0].balance).toBe(5);
    expect(tables.bank_connections.map((c) => c.status)).toEqual(["expired", "active"]);

    // Une connexion expirée n'est plus interrogée ensuite.
    fetchMock.mockClear();
    expect(await syncUserFinanceData("u", "default", supabase)).toMatchObject({ failed: 0 });
    expect(fetchMock.mock.calls.some(([url]) => url.includes("uid-ca"))).toBe(false);
  });

  it("garde la connexion active sur une panne passagère", async () => {
    const { tables, supabase } = setup({ status: 429, error: "ASPSP_RATE_LIMIT_EXCEEDED" });

    const result = await syncUserFinanceData("u", "default", supabase);

    expect(result).toMatchObject({ synced: 1, failed: 1 });
    expect(tables.bank_connections[0].status).toBe("active");
  });
});
