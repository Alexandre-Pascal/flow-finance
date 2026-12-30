/**
 * @file sync.ts
 * @description Orchestration de la synchronisation Enable Banking → Supabase.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  fetchBalances,
  fetchTransactions,
  isSessionOverError,
} from "@/lib/enable-banking/client";
import {
  mapEnableBankingTransaction,
  mapEnableBankingTransactions,
  pickAccountBalance,
  type EnableBankingTransactionResource,
} from "@/lib/enable-banking/types";
import { computeTransactionDateFrom } from "@/lib/enable-banking/sync-date";
import { inferIndicatorsFromBalanceSequence } from "@/lib/enable-banking/transaction-sign";
import { rematchRecurringPaymentsForUser } from "@/lib/finance/rematch-recurring-payments";
import { rematchCategoriesForUser } from "@/lib/finance/rematch-categories";
import { normalizeProfileSettings } from "@/lib/profile-settings";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import { createClient } from "@/lib/supabase/server";

async function loadPayrollCreditKeywords(
  supabase: SupabaseClient,
  userId: string,
): Promise<string[] | undefined> {
  try {
    const { data, error } = await supabase
      .from("profiles")
      .select("settings")
      .eq("id", userId)
      .maybeSingle();

    if (error || !data) {
      return undefined;
    }

    const settings = normalizeProfileSettings(data.settings);
    return settings.payroll.keyword ? [settings.payroll.keyword] : undefined;
  } catch {
    return undefined;
  }
}

function sortStoredTransactions<
  T extends { booking_date: string; entry_reference: string },
>(rows: T[]): T[] {
  return [...rows].sort((a, b) => {
    const dateCompare = a.booking_date.localeCompare(b.booking_date);
    if (dateCompare !== 0) return dateCompare;
    return a.entry_reference.localeCompare(b.entry_reference);
  });
}

interface SyncableAccount {
  id: string;
  external_uid: string;
  connection_id: string | null;
  last_transactions_synced_at: string | null;
}

/**
 * Comptes interrogeables : ceux dont le consentement est terminé attendent une
 * reconnexion.
 */
async function loadSyncableAccounts(
  supabase: SupabaseClient,
  userId: string,
): Promise<SyncableAccount[]> {
  const [accounts, endedConnections] = await Promise.all([
    supabase
      .from("accounts")
      .select("id, external_uid, connection_id, last_transactions_synced_at")
      .eq("user_id", userId)
      .not("external_uid", "is", null),
    supabase
      .from("bank_connections")
      .select("id")
      .eq("user_id", userId)
      .in("status", ["expired", "revoked"]),
  ]);

  if (accounts.error) throw accounts.error;
  if (endedConnections.error) throw endedConnections.error;

  const endedIds = new Set(endedConnections.data.map((row) => row.id));
  return (accounts.data as SyncableAccount[]).filter(
    (account) => !endedIds.has(account.connection_id),
  );
}

/**
 * Consigne l'échec d'un compte sans interrompre les autres : une banque
 * indisponible ne doit pas figer celles qui répondent.
 */
async function handleAccountFailure(
  supabase: SupabaseClient,
  account: SyncableAccount,
  error: unknown,
): Promise<void> {
  console.error(`[bank/sync] account ${account.id} failed`, error);

  if (account.connection_id && isSessionOverError(error)) {
    const { error: statusError } = await supabase
      .from("bank_connections")
      .update({ status: "expired" })
      .eq("id", account.connection_id);
    if (statusError) throw statusError;
  }
}

/**
 * Met à jour les soldes de tous les comptes liés à Enable Banking.
 */
export async function refreshAccountBalances(
  userId: string,
  supabaseClient?: SupabaseClient,
): Promise<{ updated: number; failedIds: string[] }> {
  const supabase = supabaseClient ?? (await createClient());

  if (!supabase) {
    throw new Error("Supabase is not configured.");
  }

  const accounts = await loadSyncableAccounts(supabase, userId);
  const failedIds: string[] = [];
  let updated = 0;

  for (const account of accounts) {
    let balance: number;
    try {
      const { balances } = await fetchBalances(account.external_uid);
      balance = pickAccountBalance(balances);
    } catch (error) {
      await handleAccountFailure(supabase, account, error);
      failedIds.push(account.id);
      continue;
    }

    const { error } = await supabase
      .from("accounts")
      .update({ balance })
      .eq("id", account.id);

    if (error) throw error;
    updated += 1;
  }

  return { updated, failedIds };
}

/**
 * Recalcule le montant signé de toutes les transactions stockées (raw_json).
 */
export async function remapStoredTransactions(
  userId: string,
  supabaseClient?: SupabaseClient,
): Promise<{ remapped: number }> {
  const supabase = supabaseClient ?? (await createClient());

  if (!supabase) {
    throw new Error("Supabase is not configured.");
  }

  const { data: accounts, error: accountsError } = await supabase
    .from("accounts")
    .select("id")
    .eq("user_id", userId);

  if (accountsError) throw accountsError;
  if (!accounts?.length) return { remapped: 0 };

  const creditKeywords = await loadPayrollCreditKeywords(supabase, userId);
  let remapped = 0;

  for (const account of accounts) {
    const { data: rows, error } = await fetchAllRows((from, to) =>
      supabase
        .from("transactions")
        .select("id, booking_date, entry_reference, raw_json")
        .eq("account_id", account.id)
        .not("raw_json", "is", null)
        .order("id")
        .range(from, to),
    );

    if (error) throw error;
    if (!rows.length) continue;

    const sortedRows = sortStoredTransactions(rows);
    const rawTransactions = sortedRows.map(
      (row) => row.raw_json as EnableBankingTransactionResource,
    );
    const balanceIndicators = inferIndicatorsFromBalanceSequence(rawTransactions);

    for (let index = 0; index < sortedRows.length; index += 1) {
      const mapped = mapEnableBankingTransaction(
        rawTransactions[index],
        balanceIndicators[index],
        creditKeywords,
      );

      const { error: updateError } = await supabase
        .from("transactions")
        .update({ amount: mapped.amount })
        .eq("id", sortedRows[index].id);

      if (updateError) throw updateError;
      remapped += 1;
    }
  }

  return { remapped };
}

/**
 * Synchronise les transactions de tous les comptes liés à un utilisateur.
 */
export async function syncUserTransactions(
  userId: string,
  strategy: "default" | "longest" = "default",
  supabaseClient?: SupabaseClient,
): Promise<{ synced: number; failedIds: string[] }> {
  const supabase = supabaseClient ?? (await createClient());

  if (!supabase) {
    throw new Error("Supabase is not configured.");
  }

  const accounts = await loadSyncableAccounts(supabase, userId);
  const failedIds: string[] = [];
  if (!accounts.length) return { synced: 0, failedIds };

  const creditKeywords = await loadPayrollCreditKeywords(supabase, userId);
  let synced = 0;

  for (const account of accounts) {
    const dateFrom = computeTransactionDateFrom(
      account.last_transactions_synced_at,
      strategy,
    );

    const apiTransactions: EnableBankingTransactionResource[] = [];
    let continuationKey: string | undefined;
    let hasMore = true;

    try {
      while (hasMore) {
        const response = await fetchTransactions(account.external_uid, {
          dateFrom,
          strategy,
          continuationKey,
        });

        apiTransactions.push(...response.transactions);
        continuationKey = response.continuation_key ?? undefined;
        hasMore = Boolean(continuationKey);
      }
    } catch (error) {
      await handleAccountFailure(supabase, account, error);
      failedIds.push(account.id);
      continue;
    }

    const rows = mapEnableBankingTransactions(
      apiTransactions,
      creditKeywords,
    ).map((mapped) => ({
      account_id: account.id,
      ...mapped,
    }));

    if (rows.length > 0) {
      const { error } = await supabase.from("transactions").upsert(rows, {
        onConflict: "account_id,entry_reference",
      });
      if (error) throw error;
      synced += rows.length;
    }

    const { error: syncTimestampError } = await supabase
      .from("accounts")
      .update({ last_transactions_synced_at: new Date().toISOString() })
      .eq("id", account.id);

    if (syncTimestampError) throw syncTimestampError;
  }

  return { synced, failedIds };
}

/**
 * Sync complète : soldes + transactions + recalcul historique.
 */
export async function syncUserFinanceData(
  userId: string,
  strategy: "default" | "longest" = "default",
  supabaseClient?: SupabaseClient,
) {
  const balances = await refreshAccountBalances(userId, supabaseClient);
  const { synced, failedIds } = await syncUserTransactions(
    userId,
    strategy,
    supabaseClient,
  );
  const failed = new Set([...balances.failedIds, ...failedIds]).size;
  const { remapped } =
    strategy === "longest"
      ? await remapStoredTransactions(userId, supabaseClient)
      : { remapped: 0 };

  let matched = 0;
  if (synced > 0) {
    const rematchResult = await rematchRecurringPaymentsForUser(
      userId,
      supabaseClient,
    );
    matched = rematchResult.matched;
    await rematchCategoriesForUser(userId, supabaseClient);
  }

  return { synced, remapped, matched, failed };
}
