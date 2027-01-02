import { Plus, type LucideIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface PageHeaderStat {
  label: string;
  value: string | number;
  /** Shown on hover, e.g. the exact amount behind a short one. */
  title?: string;
}

interface PageHeaderProps {
  title: string;
  buttonText?: string;
  /** Icon on the main button; a plus unless the button does something else. */
  buttonIcon?: LucideIcon;
  onAdd?: () => void;
  disabled?: boolean;
  subtitle?: string;
  /** Set to `false` to hide the action button entirely — used by pages
   * to enforce "create_view"/"edit" permission (Staff / Sub-User Access
   * Control) by hiding the button rather than merely disabling it,
   * matching the Sidebar's hide-not-disable convention. Defaults to
   * `true` so every existing call site keeps rendering the button. */
  showAddButton?: boolean;
  /** Extra buttons shown just before the main button (e.g. LR "Reserve LR number"). */
  extraActions?: React.ReactNode;
  /** More buttons shown before `extraActions`. */
  secondaryActions?: React.ReactNode;
  /** Drawn large and faint behind the banner. */
  icon?: LucideIcon;
  /** One big figure, e.g. the total billed. */
  total?: PageHeaderStat;
  /** Small figures in one line. */
  stats?: PageHeaderStat[];
  /** Figures are still being read: placeholders are shown, never a false 0. */
  loading?: boolean;
  /** Right side of the banner on desktop, below the figures on a phone. */
  children?: React.ReactNode;
  className?: string;
}

/** Blue banner at the top of every module: name, main figures and main buttons. */
export default function PageHeader({
  title,
  buttonText,
  buttonIcon: ButtonIcon = Plus,
  onAdd,
  disabled,
  subtitle,
  showAddButton = true,
  extraActions,
  secondaryActions,
  icon: Icon,
  total,
  stats = [],
  loading = false,
  children,
  className,
}: PageHeaderProps) {
  const show = (value: string | number) =>
    loading ? <span className="inline-block h-[1em] w-14 animate-pulse rounded bg-white/20 align-middle" /> : value;
  const hasExtras = Boolean(extraActions || secondaryActions);
  const hasFigures = Boolean(total) || stats.length > 0;

  return (
    <section className={cn("erp-hero relative overflow-hidden rounded-2xl p-4 text-white shadow-md sm:p-6 print:hidden", className)}>
      {Icon && (
        <Icon
          aria-hidden
          className={cn("absolute -bottom-8 hidden size-44 text-white/[0.07] sm:block", children ? "left-[38%]" : "right-4")}
        />
      )}

      <div className="relative flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 basis-24">
          <h1 className="font-heading text-xl font-semibold tracking-tight break-words sm:text-2xl">{title}</h1>
          {subtitle && <p className="mt-1 max-w-2xl text-sm text-white/80">{subtitle}</p>}
        </div>

        {hasExtras && (
          <div
            className={cn(
              "order-last grid w-full auto-cols-fr grid-flow-col gap-2 sm:order-none sm:flex sm:w-auto sm:flex-wrap",
              // The pages pass ordinary outline buttons; on the banner they are glass.
              "[&_button]:border-white/30 [&_button]:bg-white/15 [&_button]:px-2.5 [&_button]:text-white [&_button]:hover:border-white/50 [&_button]:hover:bg-white/25 [&_button]:hover:text-white sm:[&_button]:px-4"
            )}
          >
            {secondaryActions}
            {extraActions}
          </div>
        )}

        {showAddButton && buttonText && (
          <Button
            onClick={onAdd}
            disabled={disabled}
            size="lg"
            className="bg-white text-[color:var(--hero-from)] shadow-md shadow-black/20 hover:bg-white/90 hover:shadow-lg"
          >
            <ButtonIcon />
            {buttonText}
          </Button>
        )}
      </div>

      {(hasFigures || children) && (
        <div className={cn("relative mt-5", children && "grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)] lg:items-end")}>
          {hasFigures && (
            <div>
              {total && (
                <>
                  <p className="text-xs font-semibold tracking-[0.1em] text-white/80 uppercase">{total.label}</p>
                  <p className="mt-1 text-3xl font-bold tabular-nums sm:text-4xl" title={loading ? undefined : total.title}>
                    {show(total.value)}
                  </p>
                </>
              )}
              {stats.length > 0 && (
                <dl className={cn("flex flex-wrap gap-x-6 gap-y-3 border-t border-white/20 pt-3 sm:gap-x-10", total && "mt-4")}>
                  {stats.map((stat) => (
                    <div key={stat.label} className="min-w-0">
                      <dt className="text-xs text-white/80">{stat.label}</dt>
                      <dd className="mt-0.5 text-base font-semibold tabular-nums sm:text-lg" title={loading ? undefined : stat.title}>
                        {show(typeof stat.value === "number" ? stat.value.toLocaleString("en-IN") : stat.value)}
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
            </div>
          )}
          {children}
        </div>
      )}
    </section>
  );
}
