"use client";

import { ReceiptIndianRupee } from "lucide-react";

import MonthBars from "@/components/common/MonthBars";
import PageHeader from "@/components/ui/PageHeader";
import type { BillingMonth } from "@/lib/billingOverview";
import { fullMoney, shortMoney } from "@/lib/shortMoney";

interface BillingOverviewProps {
  loading: boolean;
  totalBilled: number;
  billCount: number;
  lrCount: number;
  /** Oldest first; the last one is this month. */
  months: BillingMonth[];
  /** Month the list is showing, or "" for all. */
  month: string;
  onMonthChange: (month: string) => void;
  showCreate: boolean;
  onCreate: () => void;
}

/** Top of the Billing page: totals, the last months as bars, and Create Bill. */
export default function BillingOverview({
  loading,
  totalBilled,
  billCount,
  lrCount,
  months,
  month,
  onMonthChange,
  showCreate,
  onCreate,
}: BillingOverviewProps) {
  const thisMonth = months[months.length - 1];

  return (
    <PageHeader
      title="Billing"
      buttonText="Create Bill"
      onAdd={onCreate}
      showAddButton={showCreate}
      icon={ReceiptIndianRupee}
      loading={loading}
      total={{ label: "Total billed", value: shortMoney(totalBilled), title: fullMoney(totalBilled) }}
      stats={[
        { label: "Bills", value: billCount },
        { label: "LRs billed", value: lrCount },
        { label: "This month", value: shortMoney(thisMonth.total), title: fullMoney(thisMonth.total) },
      ]}
    >
      <MonthBars noun="bills" months={months} month={month} onMonthChange={onMonthChange} loading={loading} />
    </PageHeader>
  );
}
