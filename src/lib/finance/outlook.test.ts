import { describe, expect, it } from "vitest";
import { addMonths, buildOutlook } from "./outlook";
import type { Account, RecurringPayment, TransactionWithAccount } from "@/types/database";

const account = (id: string, balance: number) => ({ id, balance }) as Account;

function tx(booking_date: string, amount: number, extra: Partial<TransactionWithAccount> = {}) {
  return {
    id: `${booking_date}${amount}`,
    account_id: "ca",
    booking_date,
    amount,
    description: "Mouvement",
    recurring_payment_id: null,
    ...extra,
  } as TransactionWithAccount;
}

const pay = (date: string, amount = 2400) =>
  tx(date, amount, { description: "VIREMENT EN VOTRE FAVEUR VIR INST de ACME Paye" });
const rent = (date: string) => tx(date, -300, { recurring_payment_id: "rent" });
const rentRule = { id: "rent", name: "Loyer", cadence: "monthly" } as RecurringPayment;

const outlook = (
  today: string,
  transactions: TransactionWithAccount[],
  accounts = [account("ca", 1000)],
) =>
  buildOutlook({ transactions, accounts, rules: [rentRule], payrollKeyword: "ACME", today });

const salaries = [pay("2026-09-29"), pay("2026-10-29"), pay("2026-11-26")];

describe("buildOutlook", () => {
  it("retire du solde ce qui part avant la paie, pas après", () => {
    const early = outlook("2026-12-10", [...salaries, rent("2026-11-20")]);
    expect(early).toMatchObject({ payday: "2026-12-29", committed: 300, available: 700, days: 19 });

    const late = outlook("2026-12-10", [...salaries, rent("2026-12-01")]);
    expect(late).toMatchObject({ committed: 0, available: 1000 });
    // Montrée quand même : elle part dans la semaine qui suit la paie.
    expect(late.events.map((event) => event.key)).toEqual(["payroll", "charge-rent"]);
  });

  it("vise le mois suivant une fois la paie reçue", () => {
    expect(outlook("2026-11-27", salaries).payday).toBe("2026-12-29");
    expect(outlook("2026-12-30", [...salaries, pay("2026-12-29")]).payday).toBe("2027-01-29");
  });

  it("prend une paie du 2 pour une fin de mois en retard", () => {
    const paid = [pay("2026-09-30"), pay("2026-10-30"), pay("2026-12-02")];
    expect(outlook("2026-12-05", paid).payday).toBe("2026-12-30");
  });

  it("signale une paie qui se fait attendre", () => {
    expect(outlook("2026-12-28", salaries).paydayLate).toBe(false);
    expect(outlook("2026-12-31", salaries)).toMatchObject({ paydayLate: true, days: 1 });
  });

  it("ignore un petit complément versé par l'employeur", () => {
    const withBonus = [...salaries, pay("2026-12-02", 128)];
    expect(outlook("2026-12-10", withBonus)).toMatchObject({ payday: "2026-12-29" });
  });

  it("garde une échéance en retard, puis la considère arrêtée", () => {
    const history = [...salaries, rent("2026-11-05")];
    expect(outlook("2026-12-08", history).events[0]).toMatchObject({ late: true, date: "2026-12-08" });
    expect(outlook("2026-12-20", history).committed).toBe(0);
  });

  it("reconnaît une épargne programmée, pas des virements épars", () => {
    const save = (date: string) =>
      tx(date, -45, {
        savings_transfer: { account_id: "pel", account_name: "PEL", direction: "deposit" },
      });
    const regular = [save("2026-10-11"), save("2026-11-11"), save("2026-12-11")];
    expect(outlook("2026-12-15", [pay("2026-12-14"), ...regular]).committed).toBe(45);
    expect(outlook("2026-12-15", [pay("2026-12-14"), regular[0], regular[2]]).committed).toBe(0);
  });

  it("prévient quand un compte précis passerait sous zéro", () => {
    const accounts = [account("ca", 100), account("revolut", 900)];
    const result = outlook("2026-12-10", [...salaries, rent("2026-11-20")], accounts);
    expect(result.available).toBe(700);
    expect(result.shortfall).toEqual({ accountId: "ca", date: "2026-12-20", balance: -200 });
  });

  it("couvre trente jours quand aucune paie n'est connue", () => {
    expect(outlook("2026-12-10", [rent("2026-11-20")])).toMatchObject({
      payday: null,
      days: 30,
      committed: 300,
    });
  });
});

describe("addMonths", () => {
  it("reste dans le mois visé", () => {
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonths("2026-12-31", 1)).toBe("2027-01-31");
  });
});
