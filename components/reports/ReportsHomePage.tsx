"use client";

import Link from "next/link";
import PageHeader from "@/components/ui/PageHeader";
import { partyColor } from "@/lib/partyAvatar";
import { cn } from "@/lib/utils";
import {
  Activity,
  BarChart3,
  ChevronRight,
  FileText,
  IndianRupee,
  type LucideIcon,
  Package,
  Users,
} from "lucide-react";

interface ReportLink {
  title: string;
  description: string;
  href: string;
  icon: LucideIcon;
}

const OPERATIONAL_REPORTS: ReportLink[] = [
  {
    title: "Vehicle Dispatch Report",
    description: "Vehicle loads/trips, unique vehicles, and loading weight by Consignor, Consignee, and LR date.",
    href: "/reports/vehicle-dispatch",
    icon: Package,
  },
  {
    title: "LR Summary by Billing Party",
    description: "Total, Billed, and Unbilled LRs for every Billing Party.",
    href: "/reports/lr-summary",
    icon: FileText,
  },
  {
    title: "Outstanding Payment by Billing Party",
    description:
      "Aging (0-30 / 31-60 / 60+ days) outstanding balance and overdue amount per Billing Party.",
    href: "/reports/outstanding-payment",
    icon: IndianRupee,
  },
  {
    title: "Billing Summary",
    description:
      "Number of Bills, Total Billing Amount, Amount Received, and Outstanding for every Billing Party.",
    href: "/reports/billing-summary",
    icon: IndianRupee,
  },
  {
    title: "Staff Operations Activity",
    description:
      "Counts of LR, POD, Delivery Challan, and ASN records created or edited by a staff member.",
    href: "/reports/staff-activity",
    icon: Activity,
  },
];

const SUPPLY_INTELLIGENCE_REPORTS: ReportLink[] = [
  {
    title: "Consignee Supply",
    description:
      "Who receives material, weight share, material mix, and preference trends by consignee.",
    href: "/reports/supply-intelligence/consignee",
    icon: Users,
  },
  {
    title: "Material Supply",
    description:
      "Which materials move most, consignee distribution, concentration, and monthly growth.",
    href: "/reports/supply-intelligence/material",
    icon: Package,
  },
];

/** `first` keeps the card colours running on from the section above. */
function ReportCardGrid({ reports, first = 0 }: { reports: ReportLink[]; first?: number }) {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      {reports.map((report, index) => {
        const Icon = report.icon;
        return (
          <Link
            key={report.href}
            href={report.href}
            className="group flex items-center gap-4 rounded-xl border bg-card p-4 shadow-sm outline-none transition hover:border-primary/40 hover:shadow-md focus-visible:ring-2 focus-visible:ring-ring sm:p-5"
          >
            <div className={cn("flex size-12 shrink-0 items-center justify-center rounded-xl", partyColor(first + index))}>
              <Icon className="size-5" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="font-semibold text-foreground group-hover:text-primary">{report.title}</p>
              <p className="mt-1 text-sm text-muted-foreground">
                {report.description}
              </p>
            </div>
            <ChevronRight aria-hidden className="size-5 shrink-0 text-muted-foreground transition group-hover:translate-x-0.5 group-hover:text-primary" />
          </Link>
        );
      })}
    </div>
  );
}

/**
 * Deliberately a simple report-selection screen, not a dashboard —
 * per the approved scope, Reports is "professional but simple", read
 * only, and only ever navigates into one of the report pages below.
 */
export default function ReportsHomePage() {
  return (
    <div className="space-y-8">
      <PageHeader
        title="Reports"
        subtitle="View on screen, or download and share as PDF or Excel. Reports never change any data."
        icon={BarChart3}
      />

      <section className="space-y-3">
        <div>
          <h2 className="font-heading text-lg font-semibold tracking-tight">
            Supply Intelligence
          </h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Material supply analytics from LR history — weight, mix, consignees,
            and trends for planning.
          </p>
        </div>
        <ReportCardGrid reports={SUPPLY_INTELLIGENCE_REPORTS} />
      </section>

      <section className="space-y-3">
        <div>
          <h2 className="font-heading text-lg font-semibold tracking-tight">
            Operational reports
          </h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Billing, outstanding, LR summary, and staff activity.
          </p>
        </div>
        <ReportCardGrid reports={OPERATIONAL_REPORTS} first={2} />
      </section>
    </div>
  );
}
