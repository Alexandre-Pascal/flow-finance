/**
 * @file outlook.ts
 * @description Ce qui reste à dépenser d'ici la prochaine paie.
 *
 * Tout se déduit de l'historique : la paie de son mot-clé, les charges des
 * règles d'abonnement, l'épargne programmée des virements identiques qui
 * reviennent chaque mois. Rien n'est écrit en base et rien n'est à saisir.
 */

import {
  inferCadenceFromPaymentDates,
  parseRecurringCadence,
  resolveCanonicalRules,
} from "@/lib/finance/recurring-payments";
import { isPayrollTransfer } from "@/lib/finance/tracked-transfers";
import type {
  Account,
  RecurringPayment,
  TransactionWithAccount,
} from "@/types/database";

/** Au-delà, une échéance qui n'est pas tombée est tenue pour arrêtée. */
const GRACE_DAYS = 7;
/** Une épargne « programmée » : même montant, ce nombre de mois au moins. */
const MIN_SAVINGS_MONTHS = 3;
/** Durée affichée quand aucune paie n'est prévisible (compte joint). */
const DEFAULT_HORIZON_DAYS = 30;
/** Après la paie, on montre encore ce qui part dans la foulée. */
const DAYS_SHOWN_AFTER_PAYDAY = 7;

export interface OutlookEvent {
  key: string;
  kind: "payroll" | "charge" | "savings";
  label: string;
  /** Date attendue (YYYY-MM-DD), jamais dans le passé. */
  date: string;
  /** La date prévue est dépassée : l'opération peut tomber d'un jour à l'autre. */
  late: boolean;
  /** Montant signé. */
  amount: number;
  accountId: string;
}

export interface OutlookShortfall {
  accountId: string;
  date: string;
  balance: number;
}

export interface Outlook {
  payday: string | null;
  /** Le jour habituel est passé : la paie peut tomber d'un jour à l'autre. */
  paydayLate: boolean;
  /** Dernier jour couvert par `available`, non compris. */
  until: string;
  days: number;
  balance: number;
  /** Total des sorties attendues avant `until` (positif). */
  committed: number;
  available: number;
  perDay: number;
  /** Échéances à venir, dans l'ordre. */
  events: OutlookEvent[];
  /** Premier compte qui passerait sous zéro si rien d'autre ne bougeait. */
  shortfall: OutlookShortfall | null;
}

const round = (value: number) => Math.round(value * 100) / 100;

export function addDays(date: string, days: number): string {
  const next = new Date(`${date}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + days);
  return next.toISOString().slice(0, 10);
}

/** Ajoute des mois en restant dans le mois visé : 31 janvier + 1 = 28 février. */
export function addMonths(date: string, months: number): string {
  const [year, month, day] = date.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, month + months, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 + months, Math.min(day, lastDay)))
    .toISOString()
    .slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
}

/** Jour courant à Paris : le serveur, lui, vit en UTC. */
export function todayInParis(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(now);
}

function schedule(
  expected: string,
  today: string,
): Pick<OutlookEvent, "date" | "late"> | null {
  if (expected >= today) {
    return { date: expected, late: false };
  }
  return daysBetween(expected, today) <= GRACE_DAYS
    ? { date: today, late: true }
    : null;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function findPayroll(
  transactions: TransactionWithAccount[],
  keyword: string | null | undefined,
  today: string,
): OutlookEvent | null {
  const since = addMonths(today, -6);
  const credits = transactions.filter(
    (tx) => tx.booking_date >= since && isPayrollTransfer(tx, keyword),
  );
  if (credits.length === 0) {
    return null;
  }

  // Un rappel ou un solde de quelques dizaines d'euros n'est pas la paie.
  const largest = Math.max(...credits.map((tx) => tx.amount));
  const salaries = credits
    .filter((tx) => tx.amount >= largest / 2)
    .sort((a, b) => b.booking_date.localeCompare(a.booking_date));
  const last = salaries[0];

  // Jour habituel de versement, reporté au mois qui suit la dernière paie. Un
  // 1er ou un 2 est une fin de mois versée en retard, pas un début de mois.
  const usualDay = median(
    salaries.map((tx) => {
      const day = Number(tx.booking_date.slice(8, 10));
      return day <= 5 ? day + 30 : day;
    }),
  );
  const paidLate = Number(last.booking_date.slice(8, 10)) <= 5;
  const paidMonth = `${addMonths(last.booking_date, paidLate ? -1 : 0).slice(0, 7)}-01`;
  const targetMonth = addMonths(paidMonth, 1);
  const lastDay = daysBetween(targetMonth, addMonths(targetMonth, 1));
  const slot = schedule(
    addDays(targetMonth, Math.min(usualDay, lastDay) - 1),
    today,
  );

  return slot
    ? {
        key: "payroll",
        kind: "payroll",
        label: "",
        ...slot,
        amount: last.amount,
        accountId: last.account_id,
      }
    : null;
}

const CADENCE_MONTHS = { monthly: 1, semiannual: 6, yearly: 12 } as const;

function findCharges(
  transactions: TransactionWithAccount[],
  rules: RecurringPayment[],
  today: string,
): OutlookEvent[] {
  const canonicalById = resolveCanonicalRules(rules);
  const payments = new Map<string, TransactionWithAccount[]>();

  for (const tx of transactions) {
    const rule = tx.recurring_payment_id
      ? canonicalById.get(tx.recurring_payment_id)
      : undefined;
    if (!rule || tx.amount >= 0) {
      continue;
    }
    payments.set(rule.id, [...(payments.get(rule.id) ?? []), tx]);
  }

  return [...payments].flatMap(([ruleId, group]) => {
    const rule = canonicalById.get(ruleId)!;
    const last = group.reduce((a, b) => (b.booking_date > a.booking_date ? b : a));
    const declared = parseRecurringCadence(rule.cadence);
    const cadence =
      declared === "monthly"
        ? (inferCadenceFromPaymentDates(group.map((tx) => tx.booking_date)) ??
          declared)
        : declared;
    const slot = schedule(
      addMonths(last.booking_date, CADENCE_MONTHS[cadence]),
      today,
    );

    return slot
      ? [
          {
            key: `charge-${ruleId}`,
            kind: "charge" as const,
            label: rule.name,
            ...slot,
            amount: last.amount,
            accountId: last.account_id,
          },
        ]
      : [];
  });
}

function findScheduledSavings(
  transactions: TransactionWithAccount[],
  today: string,
): OutlookEvent[] {
  const groups = new Map<string, TransactionWithAccount[]>();
  for (const tx of transactions) {
    const target =
      tx.savings_transfer?.account_id ?? tx.pea_transfer?.plan_id ?? null;
    if (!target || tx.amount >= 0) {
      continue;
    }
    const key = `savings-${target}-${tx.amount}`;
    groups.set(key, [...(groups.get(key) ?? []), tx]);
  }

  return [...groups].flatMap(([key, group]) => {
    const last = group.reduce((a, b) => (b.booking_date > a.booking_date ? b : a));
    // Les mois précédant le dernier versement doivent se suivre : des virements
    // ponctuels du même montant ne font pas une habitude.
    const paidOn = group.map((tx) => tx.booking_date);
    const regular = Array.from({ length: MIN_SAVINGS_MONTHS - 1 }, (_, index) =>
      addMonths(last.booking_date, -(index + 1)),
    ).every((expected) =>
      paidOn.some((date) => Math.abs(daysBetween(expected, date)) <= GRACE_DAYS),
    );
    const slot = regular
      ? schedule(addMonths(last.booking_date, 1), today)
      : null;

    return slot
      ? [
          {
            key,
            kind: "savings" as const,
            label:
              last.savings_transfer?.account_name ??
              last.pea_transfer?.plan_label ??
              "",
            ...slot,
            amount: last.amount,
            accountId: last.account_id,
          },
        ]
      : [];
  });
}

export function buildOutlook({
  transactions,
  accounts,
  rules,
  payrollKeyword,
  today,
}: {
  transactions: TransactionWithAccount[];
  /** Comptes dépensables uniquement : les mises de côté n'en font pas partie. */
  accounts: Account[];
  rules: RecurringPayment[];
  payrollKeyword?: string | null;
  today: string;
}): Outlook {
  const accountIds = new Set(accounts.map((account) => account.id));
  const own = transactions.filter((tx) => accountIds.has(tx.account_id));

  const payroll = findPayroll(own, payrollKeyword, today);
  const outgoing = [
    ...findCharges(own, rules, today),
    ...findScheduledSavings(own, today),
  ];

  // Une paie attendue aujourd'hui n'est pas encore là : on compte la journée.
  const until = payroll
    ? payroll.date > today
      ? payroll.date
      : addDays(today, 1)
    : addDays(today, DEFAULT_HORIZON_DAYS);
  const shownUntil = payroll ? addDays(until, DAYS_SHOWN_AFTER_PAYDAY) : until;

  const balance = round(
    accounts.reduce((sum, account) => sum + account.balance, 0),
  );
  const committed = round(
    outgoing
      .filter((event) => event.date < until)
      .reduce((sum, event) => sum - event.amount, 0),
  );
  const available = round(balance - committed);
  const days = Math.max(1, daysBetween(today, until));

  // À date égale, les sorties passent avant la paie : mieux vaut prévenir d'un
  // découvert évité de justesse que le taire.
  const events = [...outgoing, ...(payroll ? [payroll] : [])]
    .filter((event) => event.date <= shownUntil)
    .sort((a, b) => a.date.localeCompare(b.date) || a.amount - b.amount);

  const running = new Map(
    accounts.map((account) => [account.id, account.balance]),
  );
  let shortfall: OutlookShortfall | null = null;
  for (const event of events) {
    const next = round((running.get(event.accountId) ?? 0) + event.amount);
    running.set(event.accountId, next);
    if (next < 0 && event.amount < 0 && !shortfall) {
      shortfall = { accountId: event.accountId, date: event.date, balance: next };
    }
  }

  return {
    payday: payroll?.date ?? null,
    paydayLate: payroll?.late ?? false,
    until,
    days,
    balance,
    committed,
    available,
    perDay: round(Math.max(0, available) / days),
    events,
    shortfall,
  };
}
