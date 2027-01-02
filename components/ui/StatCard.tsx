import { ArrowDownRight, ArrowUpRight, Minus, type LucideIcon } from "lucide-react";

import { Card, CardContent } from "@/components/ui/card";
import { partyColor } from "@/lib/partyAvatar";
import { cn } from "@/lib/utils";

export interface StatCardTrend {
  /** Pre-formatted display value, e.g. "+12.5%" or "-4 this week" */
  value: string;
  direction?: "up" | "down" | "neutral";
}

interface StatCardProps {
  icon?: LucideIcon;
  title: string;
  value: string | number;
  /** Shown on hover, e.g. the exact amount behind a short one. */
  valueTitle?: string;
  subtitle?: string;
  trend?: StatCardTrend;
  className?: string;
  /**
   * Value typography. Default preserves existing ERP dashboards.
   * - number: compact metric size (Supply Intelligence KPIs)
   * - text: smaller wrapping size for long names / period labels
   */
  valuePresentation?: "default" | "number" | "text";
}

/** Cards side by side get different colours; the same card keeps its own. */
function statTone(title: string): string {
  return partyColor([...title].reduce((sum, letter) => sum + letter.charCodeAt(0), 0));
}

const TREND_STYLES: Record<
  NonNullable<StatCardTrend["direction"]>,
  { text: string; Icon: LucideIcon }
> = {
  up: { text: "text-success", Icon: ArrowUpRight },
  down: { text: "text-destructive", Icon: ArrowDownRight },
  neutral: { text: "text-muted-foreground", Icon: Minus },
};

const VALUE_PRESENTATION_CLASS: Record<
  NonNullable<StatCardProps["valuePresentation"]>,
  string
> = {
  default:
    "font-heading text-2xl font-semibold tabular-nums tracking-tight text-foreground sm:text-[1.65rem]",
  number:
    "font-heading text-xl font-semibold tabular-nums tracking-tight text-foreground sm:text-2xl",
  text:
    "font-heading text-base font-semibold leading-snug tracking-tight text-foreground sm:text-lg break-words [overflow-wrap:anywhere]",
};

export default function StatCard({
  icon: Icon,
  title,
  value,
  valueTitle,
  subtitle,
  trend,
  className,
  valuePresentation = "default",
}: StatCardProps) {
  const trendStyle = TREND_STYLES[trend?.direction ?? "up"];
  const TrendIcon = trendStyle.Icon;

  return (
    <Card
      className={cn(
        "transition-shadow duration-200 hover:shadow-md",
        className
      )}
    >
      <CardContent className="flex items-start gap-3.5">
        {Icon && (
          <div aria-hidden className={cn("flex size-11 shrink-0 items-center justify-center rounded-xl", statTone(title))}>
            <Icon className="size-5" />
          </div>
        )}

        <div className="min-w-0 flex-1 space-y-1">
          <p className="text-sm font-medium break-words text-muted-foreground">
            {title}
          </p>

          <p className={VALUE_PRESENTATION_CLASS[valuePresentation]} title={valueTitle}>{value}</p>

          {subtitle && <p className="text-xs text-muted-foreground">{subtitle}</p>}

          {trend && (
            <p className={cn("flex items-center gap-1 text-xs font-medium", trendStyle.text)}>
              <TrendIcon className="h-3 w-3" />
              {trend.value}
            </p>
          )}
        </div>

      </CardContent>
    </Card>
  );
}
