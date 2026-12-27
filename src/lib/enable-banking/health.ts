/**
 * @file health.ts
 * @description Signale une banque muette ou un consentement qui se termine.
 */

import type { Account, BankConnection } from "@/types/database";

/** Le cron passe chaque matin : au-delà, au moins un passage a échoué. */
const STALE_AFTER_HOURS = 36;
const CONSENT_WARNING_DAYS = 14;
const HOUR_MS = 3_600_000;

export interface BankAlert {
  connectionId: string;
  kind: "expired" | "stale" | "expiring";
  bankName: string | null;
  /** Fin du consentement, ou dernière synchronisation réussie. */
  date: string | null;
}

export function isConsentOver(
  connection: BankConnection,
  now: Date = new Date(),
): boolean {
  return (
    connection.status === "expired" ||
    connection.status === "revoked" ||
    (connection.valid_until !== null && new Date(connection.valid_until) < now)
  );
}

export function listBankAlerts(
  connections: BankConnection[],
  accounts: Account[],
  now: Date = new Date(),
): BankAlert[] {
  return connections.flatMap((connection): BankAlert[] => {
    const syncDates = accounts
      .filter((account) => account.connection_id === connection.id)
      .map((account) => account.last_transactions_synced_at);
    // Une connexion sans compte ne prive de rien.
    if (syncDates.length === 0) {
      return [];
    }

    const base = { connectionId: connection.id, bankName: connection.aspsp_name };
    if (isConsentOver(connection, now)) {
      return [{ ...base, kind: "expired", date: connection.valid_until }];
    }

    // Le compte le plus en retard décide : un seul muet fausse déjà le solde.
    const oldest = syncDates.some((date) => date === null)
      ? null
      : (syncDates as string[]).sort()[0];
    if (
      oldest === null ||
      now.getTime() - Date.parse(oldest) > STALE_AFTER_HOURS * HOUR_MS
    ) {
      return [{ ...base, kind: "stale", date: oldest }];
    }

    return connection.valid_until !== null &&
      Date.parse(connection.valid_until) - now.getTime() <
        CONSENT_WARNING_DAYS * 24 * HOUR_MS
      ? [{ ...base, kind: "expiring", date: connection.valid_until }]
      : [];
  });
}
