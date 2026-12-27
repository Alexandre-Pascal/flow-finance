/**
 * @file route.ts
 * @description Callback OAuth Enable Banking — crée session et enregistre les comptes.
 */

import { after, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { createSession, fetchBalances } from "@/lib/enable-banking/client";
import { isEnableBankingConfigured } from "@/lib/enable-banking/jwt";
import { syncUserFinanceData } from "@/lib/enable-banking/sync";
import {
  matchExistingAccounts,
  normalizeAccountCurrency,
} from "@/lib/enable-banking/reconnect";
import { pickAccountBalance } from "@/lib/enable-banking/types";
import { ensureDefaultSpaceId } from "@/lib/finance/spaces";
import { createClient } from "@/lib/supabase/server";

export const maxDuration = 300;

export async function GET(request: Request) {
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
  const { searchParams } = new URL(request.url);
  const code = searchParams.get("code");
  const state = searchParams.get("state");

  const cookieStore = await cookies();
  const savedState = cookieStore.get("eb_oauth_state")?.value;
  const savedAspspName = cookieStore.get("eb_oauth_aspsp")?.value;

  if (
    !isEnableBankingConfigured() ||
    !code ||
    !state ||
    state !== savedState
  ) {
    return NextResponse.redirect(`${appUrl}/fr/settings?error=auth`);
  }

  cookieStore.delete("eb_oauth_state");
  cookieStore.delete("eb_oauth_aspsp");

  const supabase = await createClient();
  if (!supabase) {
    return NextResponse.redirect(`${appUrl}/fr/login`);
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.redirect(`${appUrl}/fr/login`);
  }

  try {
    const session = await createSession(code);
    const aspspName =
      savedAspspName ?? process.env.ENABLE_BANKING_ASPSP_NAME ?? null;

    const validUntil = new Date();
    validUntil.setDate(validUntil.getDate() + 180);

    const { data: connection, error: connError } = await supabase
      .from("bank_connections")
      .insert({
        user_id: user.id,
        provider: "enable_banking",
        session_id: session.session_id,
        aspsp_name: aspspName,
        valid_until: validUntil.toISOString(),
        status: "active",
      })
      .select("id")
      .single();

    if (connError) throw connError;

    if (session.accounts.length === 0) {
      // Consentement accordé mais aucun compte partagé : garder la connexion
      // laisserait une banque « reliée » sans rien derrière, dans la liste des
      // Paramètres comme dans les relances de synchronisation.
      await supabase.from("bank_connections").delete().eq("id", connection.id);
      return NextResponse.redirect(`${appUrl}/fr/settings?error=no_accounts`);
    }

    // Un compte qui arriverait sans espace deviendrait invisible dès que le
    // filtrage par espace sera en place.
    const spaceId = await ensureDefaultSpaceId(supabase, user.id);

    const [{ data: knownAccounts, error: knownError }, { data: connections }] =
      await Promise.all([
        supabase
          .from("accounts")
          .select("id, connection_id, iban, name, currency")
          .eq("user_id", user.id)
          .not("external_uid", "is", null),
        supabase
          .from("bank_connections")
          .select("id, aspsp_name")
          .eq("user_id", user.id),
      ]);
    if (knownError) throw knownError;

    const aspspByConnection = new Map(
      connections?.map((row) => [row.id, row.aspsp_name]),
    );
    const matches = matchExistingAccounts(
      session.accounts,
      knownAccounts.map((account) => ({
        ...account,
        aspsp_name: aspspByConnection.get(account.connection_id) ?? null,
      })),
      aspspName,
    );

    const balances = await Promise.all(
      session.accounts.map(async (acc) => {
        try {
          return pickAccountBalance((await fetchBalances(acc.uid)).balances);
        } catch (error) {
          console.error("[bank/callback] balance failed", error);
          return null;
        }
      }),
    );

    // Compte déjà connu : on ne change que son rattachement, pour garder son
    // historique, son espace et son nom.
    for (const [index, match] of matches.entries()) {
      if (!match) continue;
      const balance = balances[index];
      const { error } = await supabase
        .from("accounts")
        .update({
          connection_id: connection.id,
          external_uid: session.accounts[index].uid,
          ...(balance === null ? {} : { balance }),
        })
        .eq("id", match.id);
      if (error) throw error;
    }

    const newRows = session.accounts.flatMap((acc, index) =>
      matches[index]
        ? []
        : [
            {
              user_id: user.id,
              connection_id: connection.id,
              space_id: spaceId,
              external_uid: acc.uid,
              name: acc.name ?? "Compte bancaire",
              iban: acc.account_id?.iban ?? null,
              type: "checking" as const,
              balance: balances[index] ?? 0,
              currency: normalizeAccountCurrency(acc.currency),
            },
          ],
    );

    if (newRows.length > 0) {
      const { error: accError } = await supabase.from("accounts").insert(newRows);
      if (accError && accError.code !== "23505") throw accError;
    }

    // Une connexion remplacée, vidée de ses comptes, n'a plus de raison d'être.
    const movedIds = new Set(matches.map((match) => match?.id));
    const keptConnectionIds = new Set(
      knownAccounts
        .filter((account) => !movedIds.has(account.id))
        .map((account) => account.connection_id),
    );
    const replacedIds = [
      ...new Set(matches.map((match) => match?.connection_id)),
    ].filter((id): id is string => Boolean(id) && !keptConnectionIds.has(id!));
    if (replacedIds.length > 0) {
      const { error } = await supabase
        .from("bank_connections")
        .delete()
        .in("id", replacedIds);
      if (error) throw error;
    }

    // Ne pas bloquer le redirect OAuth sur la sync complète (peut prendre des minutes).
    // L'historique complet ne sert qu'aux nouveaux comptes : une simple
    // reconnexion reprend à la dernière synchronisation.
    const userId = user.id;
    const strategy = newRows.length > 0 ? "longest" : "default";
    after(async () => {
      try {
        await syncUserFinanceData(userId, strategy);
      } catch (error) {
        console.error("[bank/callback] background sync failed", error);
      }
    });

    return NextResponse.redirect(`${appUrl}/fr/settings?connected=1`);
  } catch (error) {
    console.error("[bank/callback] connection failed", error);
    return NextResponse.redirect(`${appUrl}/fr/settings?error=sync`);
  }
}
