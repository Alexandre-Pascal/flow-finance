import { describe, expect, it } from "vitest";
import { matchExistingAccounts, type ExistingBankAccount } from "./reconnect";

function existing(overrides: Partial<ExistingBankAccount>): ExistingBankAccount {
  return {
    id: "old",
    connection_id: "conn-old",
    iban: null,
    name: "Compte",
    currency: "EUR",
    aspsp_name: "Revolut",
    ...overrides,
  };
}

describe("matchExistingAccounts", () => {
  it("retrouve un compte par IBAN même si la banque a changé son nom", () => {
    const old = existing({ iban: "FR7612345", name: "Ancien nom" });
    const [match] = matchExistingAccounts(
      [{ uid: "new", name: "Nouveau nom", account_id: { iban: "FR76 12345" } }],
      [old],
      "Revolut",
    );
    expect(match).toBe(old);
  });

  it("ne confond pas deux IBAN différents portant le même nom", () => {
    const [match] = matchExistingAccounts(
      [{ uid: "new", name: "Compte", account_id: { iban: "FR2" } }],
      [existing({ iban: "FR1" }), existing({ id: "sans-iban" })],
      "Revolut",
    );
    expect(match).toBeNull();
  });

  it("retrouve un compte sans IBAN par nom et devise dans la même banque", () => {
    const old = existing({});
    const incoming = [{ uid: "new", name: "Compte", currency: "EUR" }];
    expect(matchExistingAccounts(incoming, [old], "Revolut")).toEqual([old]);
    expect(matchExistingAccounts(incoming, [old], "Autre banque")).toEqual([null]);
  });

  it("ne devine pas quand plusieurs comptes sans IBAN conviennent", () => {
    const [match] = matchExistingAccounts(
      [{ uid: "new", name: "Compte", currency: "EUR" }],
      [existing({ id: "a" }), existing({ id: "b" })],
      "Revolut",
    );
    expect(match).toBeNull();
  });

  it("n'attribue jamais le même compte deux fois", () => {
    const old = existing({});
    const incoming = { name: "Compte", currency: "EUR" };
    expect(
      matchExistingAccounts(
        [{ uid: "1", ...incoming }, { uid: "2", ...incoming }],
        [old],
        "Revolut",
      ),
    ).toEqual([old, null]);
  });
});
