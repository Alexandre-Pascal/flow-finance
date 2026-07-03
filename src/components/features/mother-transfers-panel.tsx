/**
 * @file mother-transfers-panel.tsx
 * @description Suivi mensuel des virements reçus de Claire Martin.
 */

"use client";

import { Gift } from "lucide-react";
import { TrackedTransfersPanel } from "@/components/features/tracked-transfers-panel";
import type { MonthlyPeriod } from "@/lib/finance/aggregates";
import {
  isMotherTransfer,
  type MonthlyTransferOverview,
} from "@/lib/finance/tracked-transfers";
import type { TransactionWithAccount } from "@/types/database";

interface MotherTransfersPanelProps {
  data: MonthlyTransferOverview[];
  transactions: TransactionWithAccount[];
  locale: string;
  period: MonthlyPeriod;
}

export function MotherTransfersPanel(props: MotherTransfersPanelProps) {
  return (
    <TrackedTransfersPanel
      {...props}
      predicate={isMotherTransfer}
      translationPrefix="motherTransfer"
      icon={Gift}
    />
  );
}
