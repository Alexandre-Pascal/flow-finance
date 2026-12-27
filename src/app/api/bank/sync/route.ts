/**
 * @file route.ts
 * @description Déclenche une synchronisation manuelle ou via cron Vercel.
 */

import { NextResponse } from "next/server";
import { isEnableBankingConfigured } from "@/lib/enable-banking/jwt";
import { syncUserFinanceData } from "@/lib/enable-banking/sync";
import { createClient } from "@/lib/supabase/server";

function getRedirectBase(request: Request): { origin: string; locale: string } {
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? new URL(request.url).origin;
  const referer = request.headers.get("referer") ?? "";
  const locale = referer.includes("/en/") ? "en" : "fr";
  return { origin: appUrl, locale };
}

function isVercelCronRequest(request: Request): boolean {
  return (request.headers.get("user-agent") ?? "").includes("vercel-cron");
}

/** Vercel Cron invoque les routes en GET, pas en POST. */
export async function GET(request: Request) {
  return POST(request);
}

export async function POST(request: Request) {
  const cronSecret = process.env.CRON_SECRET;
  const authHeader = request.headers.get("authorization");
  const isCron = Boolean(cronSecret && authHeader === `Bearer ${cronSecret}`);

  if (isVercelCronRequest(request) && !isCron) {
    return NextResponse.json(
      { error: "Cron unauthorized — configure CRON_SECRET in Vercel." },
      { status: 401 },
    );
  }

  if (!isEnableBankingConfigured()) {
    if (isCron) {
      return NextResponse.json(
        { error: "Enable Banking is not configured." },
        { status: 503 },
      );
    }
    const { origin, locale } = getRedirectBase(request);
    return NextResponse.redirect(`${origin}/${locale}/settings?error=sync`);
  }

  const supabase = await createClient();
  if (!supabase) {
    if (isCron) {
      return NextResponse.json({ error: "Supabase not configured." }, { status: 503 });
    }
    const { origin, locale } = getRedirectBase(request);
    return NextResponse.redirect(`${origin}/${locale}/settings?error=sync`);
  }

  if (isCron) {
    const { createAdminClient } = await import("@/lib/supabase/admin");
    const admin = createAdminClient();

    const { data: connections } = await admin
      .from("bank_connections")
      .select("user_id")
      .eq("status", "active");

    const users = [...new Set(connections?.map((c) => c.user_id) ?? [])];
    let total = 0;
    let failedAccounts = 0;
    let failedUsers = 0;

    for (const uid of users) {
      try {
        const result = await syncUserFinanceData(uid, "default", admin);
        total += result.synced;
        failedAccounts += result.failed;
      } catch (error) {
        console.error(`[bank/sync] user ${uid} failed`, error);
        failedUsers += 1;
      }
    }

    return NextResponse.json(
      { synced: total, users: users.length, failedAccounts, failedUsers },
      { status: failedUsers > 0 ? 500 : 200 },
    );
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { origin, locale } = getRedirectBase(request);

  if (!user) {
    return NextResponse.redirect(`${origin}/${locale}/login`);
  }

  try {
    const url = new URL(request.url);
    const strategy = url.searchParams.get("full") === "1" ? "longest" : "default";
    const result = await syncUserFinanceData(user.id, strategy);
    const params = new URLSearchParams({ synced: String(result.synced) });
    if (result.remapped > 0) {
      params.set("remapped", String(result.remapped));
    }
    if (result.failed > 0) {
      params.set("failed", String(result.failed));
    }
    return NextResponse.redirect(`${origin}/${locale}/settings?${params.toString()}`);
  } catch (error) {
    console.error("[bank/sync] manual sync failed", error);
    return NextResponse.redirect(`${origin}/${locale}/settings?error=sync`);
  }
}
