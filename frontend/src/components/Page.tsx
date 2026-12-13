import type { ReactNode } from "react";

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow: string;
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <header className="page-header">
      <div>
        <span className="eyebrow">{eyebrow}</span>
        <h1>{title}</h1>
        {description ? <p>{description}</p> : null}
      </div>
      {actions ? <div className="page-actions">{actions}</div> : null}
    </header>
  );
}

export function Card({
  children,
  className = "",
  as: Tag = "section",
}: {
  children: ReactNode;
  className?: string;
  as?: "section" | "article" | "div";
}) {
  return <Tag className={`card ${className}`.trim()}>{children}</Tag>;
}

export function CardHeader({
  title,
  meta,
  action,
}: {
  title: string;
  meta?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="card-header">
      <div>
        <h2>{title}</h2>
        {meta ? <div className="card-meta">{meta}</div> : null}
      </div>
      {action}
    </div>
  );
}

export function DataList({
  items,
}: {
  items: Array<{ label: string; value: ReactNode; hint?: string }>;
}) {
  return (
    <dl className="data-list">
      {items.map((item) => (
        <div key={item.label}>
          <dt>{item.label}</dt>
          <dd>
            {item.value}
            {item.hint ? <small>{item.hint}</small> : null}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function Money({
  amount,
  asset = "tADA",
  size = "md",
}: {
  amount: string;
  asset?: string;
  size?: "sm" | "md" | "lg";
}) {
  return (
    <span className={`money money-${size}`}>
      <strong>{formatAmount(amount)}</strong>
      <span>{asset}</span>
    </span>
  );
}

export function Digest({ value }: { value: string }) {
  return (
    <span className="digest" title={value}>
      {value.slice(0, 14)}…{value.slice(-8)}
    </span>
  );
}

export function formatAmount(value: string) {
  return Number(value).toLocaleString("es-AR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 6,
  });
}

const tripDate = new Intl.DateTimeFormat("es-AR", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "America/Argentina/Buenos_Aires",
});

export function formatDate(value: string) {
  const parts = Object.fromEntries(
    tripDate.formatToParts(new Date(value)).map(({ type, value }) => [type, value]),
  );
  return `${parts.day} ${parts.month} · ${parts.hour}:${parts.minute}`;
}

export function formatDateLong(value: string) {
  return new Intl.DateTimeFormat("es-AR", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "America/Argentina/Buenos_Aires",
  }).format(new Date(value));
}
