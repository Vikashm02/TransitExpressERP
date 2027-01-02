interface SectionCardProps {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}

export default function SectionCard({ title, subtitle, children }: SectionCardProps) {
  return (
    <section className="erp-panel overflow-hidden">
      <div className="border-b border-border/80 px-4 py-3.5 sm:px-6 sm:py-4">
        <h2 className="font-heading text-lg font-semibold tracking-tight text-foreground">
          {title}
        </h2>
        {subtitle && <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>}
      </div>
      <div className="p-4 sm:p-6">{children}</div>
    </section>
  );
}
