import { describe, expect, it } from "vitest";
import { mapEnableBankingTransactions } from "./types";

const tx = (booking_date: string | undefined, value_date: string) => ({
  entry_reference: value_date,
  booking_date,
  value_date,
  credit_debit_indicator: "DBIT",
  transaction_amount: { amount: "16.00", currency: "EUR" },
});

describe("mapEnableBankingTransactions", () => {
  it("prend la date de valeur quand la date comptable est absente ou vaut 1970", () => {
    const dates = mapEnableBankingTransactions([
      tx("1970-01-01", "2026-12-05"),
      tx(undefined, "2026-12-06"),
      tx("2026-12-04", "2026-12-03"),
    ]).map((row) => row.booking_date);

    expect(dates).toEqual(["2026-12-04", "2026-12-05", "2026-12-06"]);
  });
});
