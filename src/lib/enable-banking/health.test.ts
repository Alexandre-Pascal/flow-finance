import { describe, expect, it } from "vitest";
import { listBankAlerts } from "./health";
import type { Account, BankConnection } from "@/types/database";

const now = new Date("2026-12-27T12:00:00Z");
const alerts = (synced: string | null, valid_until: string, status = "active", linked = true) =>
  listBankAlerts(
    [{ id: "c", aspsp_name: "CA", status, valid_until } as BankConnection],
    [{ connection_id: linked ? "c" : null, last_transactions_synced_at: synced } as Account],
    now,
  ).map((alert) => alert.kind);

describe("listBankAlerts", () => {
  it("se tait quand tout va bien ou qu'aucun compte n'est concerné", () => {
    expect(alerts("2026-12-27T06:00:00Z", "2027-06-01T00:00:00Z")).toEqual([]);
    expect(alerts(null, "2026-12-01T00:00:00Z", "expired", false)).toEqual([]);
  });

  it("signale consentement fini, synchro muette et fin prochaine", () => {
    expect(alerts("2026-12-12T06:00:00Z", "2026-12-12T20:00:00Z")).toEqual(["expired"]);
    expect(alerts("2026-12-25T06:00:00Z", "2027-06-01T00:00:00Z")).toEqual(["stale"]);
    expect(alerts("2026-12-27T06:00:00Z", "2027-01-05T00:00:00Z")).toEqual(["expiring"]);
  });
});
