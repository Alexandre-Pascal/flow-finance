import { describe, expect, it } from "vitest";
import { fetchAllRows } from "./fetch-all";

const table = (size: number) => {
  const rows = Array.from({ length: size }, (_, index) => index);
  return async (from: number, to: number) => ({
    data: rows.slice(from, to + 1),
    error: null,
  });
};

describe("fetchAllRows", () => {
  it("lit au-delà du plafond, sans perte ni doublon", async () => {
    for (const size of [0, 999, 1000, 1001, 2500]) {
      const { data } = await fetchAllRows(table(size));
      expect(new Set(data).size).toBe(size);
      expect(data).toHaveLength(size);
    }
  });

  it("remonte une erreur plutôt qu'un historique partiel", async () => {
    const full = table(2500);
    const result = await fetchAllRows<number, string>(async (from, to) =>
      from === 0 ? full(from, to) : { data: null, error: "coupure" },
    );
    expect(result).toEqual({ data: [], error: "coupure" });
  });
});
