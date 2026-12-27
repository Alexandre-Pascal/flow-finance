/**
 * @file reconnect.ts
 * @description Rapproche les comptes d'une nouvelle session de ceux déjà connus.
 *
 * Enable Banking attribue un nouvel `uid` à chaque consentement : sans ce
 * rapprochement, reconnecter une banque dupliquerait ses comptes.
 */

import type { EnableBankingAccountResource } from "@/lib/enable-banking/types";

export interface ExistingBankAccount {
  id: string;
  connection_id: string | null;
  iban: string | null;
  name: string;
  currency: string;
  aspsp_name: string | null;
}

/** « XXX » : la banque ne déclare pas de devise (vu sur le Crédit Agricole). */
export function normalizeAccountCurrency(currency: string | undefined): string {
  return currency && currency !== "XXX" ? currency : "EUR";
}

function normalizeIban(iban: string | null | undefined): string | null {
  return iban?.replace(/\s/g, "").toUpperCase() || null;
}

/**
 * Pour chaque compte reçu, renvoie le compte existant correspondant ou `null`.
 * L'IBAN fait foi ; à défaut, nom et devise dans la même banque. Un cas ambigu
 * reste sans correspondance plutôt que de mélanger deux historiques.
 */
export function matchExistingAccounts(
  incoming: EnableBankingAccountResource[],
  existing: ExistingBankAccount[],
  aspspName: string | null,
): (ExistingBankAccount | null)[] {
  const claimed = new Set<string>();

  return incoming.map((account) => {
    const iban = normalizeIban(account.account_id?.iban);
    const candidates = existing.filter((candidate) => {
      if (claimed.has(candidate.id)) return false;
      const candidateIban = normalizeIban(candidate.iban);
      if (iban || candidateIban) return iban === candidateIban;
      return (
        candidate.aspsp_name === aspspName &&
        candidate.name === (account.name ?? "Compte bancaire") &&
        normalizeAccountCurrency(candidate.currency) ===
          normalizeAccountCurrency(account.currency)
      );
    });

    if (candidates.length !== 1) return null;
    claimed.add(candidates[0].id);
    return candidates[0];
  });
}
