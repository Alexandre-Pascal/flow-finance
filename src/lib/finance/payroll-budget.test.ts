import { describe, expect, it } from "vitest";
import { getIncomeMonthKey, shiftMonthKey, sumBudgetMonthIncome } from "./payroll-budget";
import type { TransactionWithAccount } from "@/types/database";

function payrollTx(bookingDate: string, amount: number): TransactionWithAccount {
  return {
    id: `tx-${bookingDate}`,
    account_id: "acc-1",
    entry_reference: "ref",
    booking_date: bookingDate,
    amount,
    currency: "EUR",
    description: "VIREMENT EN VOTRE FAVEUR VIR INST de Acme Paye",
    status: "BOOK",
    category_id: null,
    category_manual: false,
    recurring_payment_id: null,
    recurring_payment_manual: false,
    note: null,
    created_at: `${bookingDate}T00:00:00Z`,
    updated_at: `${bookingDate}T00:00:00Z`,
    account_name: "Compte courant",
    account_type: "checking",
  };
}

const payrollOptions = {
  payrollKeyword: "ACME",
  budgetShiftMonths: 1 as const,
};

describe("payroll-budget", () => {
  it("shifts July payroll to August budget month when configured", () => {
    expect(getIncomeMonthKey(payrollTx("2025-07-28", 3000), payrollOptions)).toBe(
      "2025-08",
    );
  });

  it("keeps an early-month payroll top-up in the month it lands", () => {
    // Le solde du salaire d'août versé le 2 septembre finance septembre :
    // le décaler l'enverrait financer octobre, un mois encore à venir.
    expect(getIncomeMonthKey(payrollTx("2026-09-02", 128.06), payrollOptions)).toBe(
      "2026-09",
    );
    // Le virement de fin de mois, lui, finance bien le mois suivant.
    expect(getIncomeMonthKey(payrollTx("2026-08-31", 2000), payrollOptions)).toBe(
      "2026-09",
    );
  });

  it("keeps payroll in booking month when shift is 0", () => {
    expect(
      getIncomeMonthKey(payrollTx("2025-07-28", 3000), {
        payrollKeyword: "ACME",
        budgetShiftMonths: 0,
      }),
    ).toBe("2025-07");
  });

  it("keeps non-payroll income in booking month", () => {
    const tx = payrollTx("2025-07-28", 100);
    tx.description = "VIREMENT EN VOTRE FAVEUR VIR INST de MARTIN CLAIRE";
    expect(getIncomeMonthKey(tx, payrollOptions)).toBe("2025-07");
  });

  it("sums August budget income from July payroll", () => {
    const income = sumBudgetMonthIncome(
      [payrollTx("2025-07-28", 3200)],
      new Date("2025-08-15T12:00:00Z"),
      payrollOptions,
    );
    expect(income).toBe(3200);
  });

  it("counts tracked family income in the budget month and skips BATICO", () => {
    const mother = payrollTx("2025-08-10", 200);
    mother.description = "VIREMENT EN VOTRE FAVEUR DE MME MARTIN CLAIRE";
    const batico = payrollTx("2025-08-12", 5000);
    batico.description =
      "VIREMENT EN VOTRE FAVEUR BATICO MME MARTIN CLAIRE BATICO";

    const options = {
      ...payrollOptions,
      incomeSources: [
        {
          id: "claire",
          label: "Claire",
          keywords: ["MARTIN CLAIRE"],
          excludeKeywords: ["BATICO"],
          requireRoundAmount: true,
        },
      ],
    };

    expect(
      sumBudgetMonthIncome(
        [mother, batico, payrollTx("2025-07-28", 3200)],
        new Date("2025-08-15T12:00:00Z"),
        options,
      ),
    ).toBe(3400);
  });

  it("keeps tracked income in booking month even with payroll shift", () => {
    const mother = payrollTx("2025-07-28", 200);
    mother.description = "VIREMENT EN VOTRE FAVEUR DE MME MARTIN CLAIRE";
    const options = {
      ...payrollOptions,
      incomeSources: [
        {
          id: "claire",
          label: "Claire",
          keywords: ["MARTIN CLAIRE"],
          excludeKeywords: [],
          requireRoundAmount: true,
        },
      ],
    };
    expect(getIncomeMonthKey(mother, options)).toBe("2025-07");
  });

  it("shifts across year boundary", () => {
    expect(shiftMonthKey("2025-12", 1)).toBe("2026-01");
    expect(getIncomeMonthKey(payrollTx("2025-12-30", 3000), payrollOptions)).toBe(
      "2026-01",
    );
  });
});
