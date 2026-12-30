/**
 * @file outlook-panel.tsx
 * @description Tableau de bord : ce qui reste d'ici la paie et ce qui arrive.
 */

import { AlertTriangle } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { Card, CardContent } from "@/components/ui/card";
import { Link } from "@/i18n/navigation";
import type { BankAlert } from "@/lib/enable-banking/health";
import type { Outlook } from "@/lib/finance/outlook";
import { formatCurrency, formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";

interface OutlookPanelProps {
  outlook: Outlook;
  alerts: BankAlert[];
  /** Nom affiché de chaque compte, par identifiant. */
  accountLabels: Map<string, string>;
  locale: string;
}

function formatDay(date: string, locale: string): string {
  return new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-US", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00Z`));
}

export async function OutlookPanel({
  outlook,
  alerts,
  accountLabels,
  locale,
}: OutlookPanelProps) {
  const t = await getTranslations("outlook");
  const { shortfall } = outlook;
  const warning =
    "flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive";

  return (
    <section className="space-y-4" aria-label={t("title")}>
      {alerts.map((alert) => (
        <p key={alert.connectionId} className={warning} role="status">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            {t(`alert.${alert.kind}`, {
              bank: alert.bankName ?? t("alert.unknownBank"),
              date: alert.date ? formatDate(alert.date, locale) : "—",
            })}{" "}
            <Link href="/settings" className="font-medium underline underline-offset-2">
              {t("alert.fix")}
            </Link>
          </span>
        </p>
      ))}

      <Card>
        <CardContent className="grid gap-6 md:grid-cols-2">
          <div className="min-w-0 space-y-1">
            <h2 className="text-sm font-medium text-muted-foreground">
              {outlook.payday ? t("untilPayday") : t("untilDays", { days: outlook.days })}
            </h2>
            <p
              className={cn(
                "text-4xl font-semibold tracking-tight",
                outlook.available < 0 && "text-destructive",
              )}
            >
              {formatCurrency(outlook.available, locale)}
            </p>
            <p className="text-sm text-muted-foreground">
              {t(outlook.committed > 0 ? "detail" : "detailNone", {
                balance: formatCurrency(outlook.balance, locale),
                committed: formatCurrency(outlook.committed, locale),
              })}
            </p>
            <p className="text-sm">
              {[
                // Sur une seule journée, le budget par jour répète le total.
                outlook.days > 1
                  ? t("perDay", {
                      amount: formatCurrency(outlook.perDay, locale),
                      days: outlook.days,
                    })
                  : null,
                outlook.paydayLate
                  ? t("paydayLate")
                  : outlook.payday
                    ? t("payday", { date: formatDay(outlook.payday, locale) })
                    : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
            {shortfall ? (
              <p className={cn(warning, "mt-3")}>
                <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
                <span>
                  {t("shortfall", {
                    account: accountLabels.get(shortfall.accountId) ?? "",
                    balance: formatCurrency(shortfall.balance, locale),
                    date: formatDay(shortfall.date, locale),
                  })}
                </span>
              </p>
            ) : null}
          </div>

          <div className="min-w-0">
            <h2 className="text-sm font-medium text-muted-foreground">
              {t("upcoming")}
            </h2>
            {outlook.events.length > 0 ? (
              <ul className="mt-2 divide-y divide-border">
                {outlook.events.map((event) => (
                  <li
                    key={event.key}
                    className="flex items-baseline gap-3 py-2 text-sm"
                  >
                    <span className="w-20 shrink-0 text-muted-foreground">
                      {event.late ? t("late") : formatDay(event.date, locale)}
                    </span>
                    <span className="min-w-0 flex-1 truncate">
                      {event.kind === "payroll" ? t("payroll") : event.label}
                    </span>
                    <span
                      className={cn(
                        "shrink-0 font-medium tabular-nums",
                        event.amount > 0 && "text-emerald-600",
                      )}
                    >
                      {event.amount > 0 ? "+" : ""}
                      {formatCurrency(event.amount, locale)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-sm text-muted-foreground">{t("empty")}</p>
            )}
          </div>
        </CardContent>
      </Card>
    </section>
  );
}
