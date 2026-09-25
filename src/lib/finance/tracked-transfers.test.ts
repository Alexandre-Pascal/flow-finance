import { describe, expect, it } from "vitest";
import {
  isPayrollTransfer,
  isTrackedIncomeTransfer,
  isTrackedOutgoingTransfer,
  isTrackedPersonTransfer,
} from "./tracked-transfers";
import type { TransactionWithAccount } from "@/types/database";

function tx(
  partial: Partial<TransactionWithAccount> & Pick<TransactionWithAccount, "description" | "amount">,
): TransactionWithAccount {
  return {
    id: "tx-1",
    account_id: "acc-1",
    entry_reference: "ref-1",
    booking_date: "2026-06-15",
    currency: "EUR",
    status: "BOOK",
    category_id: null,
    category_manual: false,
    recurring_payment_id: null,
    recurring_payment_manual: false,
    note: null,
    created_at: "2026-06-15T00:00:00Z",
    updated_at: "2026-06-15T00:00:00Z",
    account_name: "Compte courant",
    account_type: "checking",
    ...partial,
  };
}

describe("isPayrollTransfer", () => {
  it("matches employer keyword on incoming transfer", () => {
    expect(
      isPayrollTransfer(
        tx({
          amount: 3200,
          description: "VIREMENT EN VOTRE FAVEUR VIR INST de Acme Paye",
        }),
        "ACME",
      ),
    ).toBe(true);
  });

  it("rejects when keyword is missing", () => {
    expect(
      isPayrollTransfer(
        tx({
          amount: 3200,
          description: "VIREMENT EN VOTRE FAVEUR VIR INST de Acme Paye",
        }),
        null,
      ),
    ).toBe(false);
  });

  it("rejects negative amounts", () => {
    expect(
      isPayrollTransfer(
        tx({
          amount: -3200,
          description: "VIREMENT EN VOTRE FAVEUR VIR INST de Acme Paye",
        }),
        "ACME",
      ),
    ).toBe(false);
  });

  it("rejects unrelated transfers", () => {
    expect(
      isPayrollTransfer(
        tx({
          amount: 100,
          description: "VIREMENT EN VOTRE FAVEUR VIR INST de MARTIN CLAIRE",
        }),
        "ACME",
      ),
    ).toBe(false);
  });
});

describe("isTrackedPersonTransfer", () => {
  it("matches configured person keyword", () => {
    expect(
      isTrackedPersonTransfer(
        tx({
          amount: 200,
          description: "VIREMENT EN VOTRE FAVEUR VIR INST de MARTIN CLAIRE",
        }),
        "MARTIN CLAIRE",
      ),
    ).toBe(true);
  });
});

describe("isTrackedIncomeTransfer", () => {
  const claire = {
    id: "claire",
    keywords: ["MARTIN CLAIRE", "MME MARTIN CLAIRE"],
    excludeKeywords: ["BATICO"],
    requireRoundAmount: true,
  };

  it("matches round incoming transfers from mother labels", () => {
    expect(
      isTrackedIncomeTransfer(
        tx({
          amount: 500,
          description: "VIREMENT EN VOTRE FAVEUR DE MME MARTIN CLAIRE",
        }),
        claire,
      ),
    ).toBe(true);
    expect(
      isTrackedIncomeTransfer(
        tx({
          amount: 200,
          description:
            "VIREMENT EN VOTRE FAVEUR VIR INST de MARTIN CLAIRE de MARTIN CLAIRE",
        }),
        claire,
      ),
    ).toBe(true);
  });

  it("rejects BATICO earmarked transfers and cancellations", () => {
    expect(
      isTrackedIncomeTransfer(
        tx({
          amount: 5000,
          description:
            "VIREMENT EN VOTRE FAVEUR BATICO MME MARTIN CLAIRE BATICO",
        }),
        claire,
      ),
    ).toBe(false);
    expect(
      isTrackedIncomeTransfer(
        tx({
          amount: 5000,
          description: "ANNUL. OPE. DEBITRICES VIR INST vers Claire MARTIN",
        }),
        claire,
      ),
    ).toBe(false);
  });

  it("rejects non-round amounts when required", () => {
    expect(
      isTrackedIncomeTransfer(
        tx({
          amount: 123.45,
          description: "VIREMENT EN VOTRE FAVEUR DE MME MARTIN CLAIRE",
        }),
        claire,
      ),
    ).toBe(false);
  });

  it("recognises Revolut's wording for an incoming transfer", () => {
    // « VIREMENT EN VOTRE FAVEUR » est une formule de banque française ;
    // Revolut écrit autrement, et ses crédits étaient ignorés.
    const helene = {
      id: "helene",
      keywords: ["HELENE D"],
      excludeKeywords: [],
      requireRoundAmount: false,
    };

    expect(
      isTrackedIncomeTransfer(
        tx({ amount: 50, description: "From Hélène D" }),
        helene,
      ),
    ).toBe(true);
  });

  it("follows a manual attachment over the keywords", () => {
    const salaryLike = tx({
      amount: 1800,
      description: "VIREMENT EN VOTRE FAVEUR DE UN CLIENT INCONNU",
    });

    // Rattachée à la main au salaire : elle compte comme salaire…
    expect(
      isPayrollTransfer({ ...salaryLike, income_source: "payroll" }, "EMPLOYEUR"),
    ).toBe(true);
    // …et plus comme une rentrée suivie, même si le libellé s'y prêtait.
    expect(
      isTrackedIncomeTransfer(
        {
          amount: 500,
          description: "VIREMENT EN VOTRE FAVEUR DE MME MARTIN CLAIRE",
          income_source: "payroll",
        },
        claire,
      ),
    ).toBe(false);
    expect(
      isTrackedIncomeTransfer(
        { ...salaryLike, income_source: "claire" },
        claire,
      ),
    ).toBe(true);
    // Sans rattachement, le mot-clé reprend la main.
    expect(isPayrollTransfer(salaryLike, "EMPLOYEUR")).toBe(false);
  });

  it("does not treat mother transfers as payroll", () => {
    expect(
      isPayrollTransfer(
        tx({
          amount: 500,
          description: "VIREMENT EN VOTRE FAVEUR DE MME MARTIN CLAIRE",
        }),
        "ACME",
      ),
    ).toBe(false);
  });
});

describe("isTrackedOutgoingTransfer", () => {
  it("matches keyword on outgoing transfer debit", () => {
    expect(
      isTrackedOutgoingTransfer(
        tx({
          amount: -150,
          description: "VIREMENT EMIS VERS MARTIN ARTHUR",
        }),
        "MARTIN ARTHUR",
      ),
    ).toBe(true);
  });

  it("matches VIR EMIS shorthand", () => {
    expect(
      isTrackedOutgoingTransfer(
        tx({
          amount: -80,
          description: "VIR EMIS de COMPTE VERS MARTIN EMMA",
        }),
        "MARTIN EMMA",
      ),
    ).toBe(true);
  });

  it("rejects credit amounts", () => {
    expect(
      isTrackedOutgoingTransfer(
        tx({
          amount: 150,
          description: "VIREMENT EMIS VERS MARTIN ARTHUR",
        }),
        "MARTIN ARTHUR",
      ),
    ).toBe(false);
  });

  it("rejects incoming transfer wording", () => {
    expect(
      isTrackedOutgoingTransfer(
        tx({
          amount: -150,
          description: "VIREMENT EN VOTRE FAVEUR de MARTIN ARTHUR",
        }),
        "MARTIN ARTHUR",
      ),
    ).toBe(false);
  });
});
