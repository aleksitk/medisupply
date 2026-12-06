import type { Order, OrderStatus } from "../api.ts";

export type Tone = "neutral" | "info" | "ok" | "warn" | "bad" | "cold";

const STATUS: Record<OrderStatus, { label: string; tone: Tone }> = {
  draft: { label: "მონახაზი", tone: "neutral" },
  blocked: { label: "დაბლოკილია", tone: "bad" },
  awaiting_approval: { label: "ელოდება დასტურს", tone: "warn" },
  approved: { label: "დადასტურებულია", tone: "info" },
  awaiting_payment: { label: "ელოდება ბარათს", tone: "warn" },
  escrow_locked: { label: "თანხა დაცულია", tone: "info" },
  delivered: { label: "მიწოდებულია", tone: "info" },
  released: { label: "გადახდილია", tone: "ok" },
  disputed: { label: "შეჩერებულია", tone: "warn" },
  refunded: { label: "დაბრუნდა", tone: "bad" },
  cancelled: { label: "გაუქმდა", tone: "neutral" },
};

export function Status({ status }: { status: OrderStatus }) {
  const s = STATUS[status] ?? { label: status, tone: "neutral" as Tone };
  return <span className={`badge ${s.tone}`}>{s.label}</span>;
}

export function Tag({ children, tone = "neutral", mono }: { children: React.ReactNode; tone?: Tone; mono?: boolean }) {
  return <span className={`badge ${tone}${mono ? " mono" : ""}`}>{children}</span>;
}

/** Shorten a hash or signature in the middle; the full value stays in the title attribute. */
export const short = (v: string, head = 6, tail = 4) => (v.length > head + tail + 1 ? `${v.slice(0, head)}…${v.slice(-tail)}` : v);

/** Pull the transaction signature out of a Solana Explorer URL. */
export const txFromUrl = (url: string) => url.match(/\/tx\/([^?]+)/)?.[1] ?? url;

export function TxLink({ url, sig, label }: { url?: string | null; sig?: string | null; label?: string }) {
  const s = sig ?? (url ? txFromUrl(url) : null);
  if (!s) return <span className="muted">—</span>;
  const href = url ?? `https://explorer.solana.com/tx/${s}?cluster=devnet`;
  return (
    <a className="mono tx" href={href} target="_blank" rel="noreferrer" title={s}>
      {label ? `${label} ` : ""}
      {short(s, 8, 6)}
    </a>
  );
}

export function Panel({
  title,
  actions,
  children,
  className = "",
  flush,
}: {
  title?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  flush?: boolean;
}) {
  return (
    <section className={`panel ${className}`}>
      {(title || actions) && (
        <header className="panel-head">
          {title && <h2>{title}</h2>}
          {actions && <div className="panel-actions">{actions}</div>}
        </header>
      )}
      <div className={flush ? "panel-body flush" : "panel-body"}>{children}</div>
    </section>
  );
}

/**
 * Where the money is: ordered → held in escrow → delivered → paid or refunded.
 */
export function PaymentTrack({ order, size = "sm" }: { order: Order; size?: "sm" | "lg" }) {
  const s = order.status;
  if (s === "blocked" || s === "cancelled")
    return <span className={`badge ${s === "blocked" ? "bad" : "neutral"}`}>{s === "blocked" ? "firewall-მა შეაჩერა" : "ადმინისტრატორმა უარყო"}</span>;

  const locked = s !== "awaiting_approval" && s !== "approved" && s !== "awaiting_payment" ? !!order.explorer.lock || ["escrow_locked", "delivered", "released", "disputed", "refunded"].includes(s) : false;
  const delivered = ["delivered", "released", "disputed", "refunded"].includes(s);
  const partial = s === "refunded" && order.releasedTetri > 0;
  const final = s === "released" ? "ok" : partial ? "warn" : s === "refunded" ? "bad" : s === "disputed" ? "warn" : null;

  const steps: Array<{ label: string; state: "done" | "now" | "todo" | "ok" | "bad" | "warn" }> = [
    { label: "შეკვეთა", state: "done" },
    {
      label: s === "awaiting_approval" ? "ელოდება დასტურს" : s === "awaiting_payment" ? "ელოდება ბარათს" : "დაცულია",
      state: locked ? "done" : s === "awaiting_approval" || s === "awaiting_payment" ? "now" : "todo",
    },
    { label: "მიწოდება", state: delivered ? "done" : locked ? "now" : "todo" },
    {
      label: final === "ok" ? "გადახდილია" : final === "bad" ? "დაბრუნდა" : partial ? "ნაწილობრივ" : final === "warn" ? "განხილვაზე" : "ანგარიშსწორება",
      state: final ?? "todo",
    },
  ];
  return (
    <ol className={`track track-${size}`} aria-label="გადახდის მდგომარეობა">
      {steps.map((st) => (
        <li key={st.label} className={`step step-${st.state}`}>
          <span className="dot" />
          <span className="step-label">{st.label}</span>
        </li>
      ))}
    </ol>
  );
}
