import type { Order, OrderStatus } from "../api.ts";

type Tone = "neutral" | "info" | "good" | "warn" | "bad" | "cold";

const STATUS: Record<OrderStatus, { label: string; tone: Tone }> = {
  draft: { label: "მონახაზი", tone: "neutral" },
  blocked: { label: "დაბლოკილია", tone: "bad" },
  awaiting_approval: { label: "ელოდება დასტურს", tone: "warn" },
  approved: { label: "დადასტურებულია", tone: "info" },
  awaiting_payment: { label: "ელოდება ბარათს", tone: "warn" },
  escrow_locked: { label: "თანხა დაცულია", tone: "info" },
  delivered: { label: "მიწოდებულია", tone: "info" },
  released: { label: "გადახდილია", tone: "good" },
  disputed: { label: "შეჩერებულია", tone: "warn" },
  refunded: { label: "დაბრუნდა", tone: "bad" },
  cancelled: { label: "გაუქმდა", tone: "neutral" },
};

export function Status({ status }: { status: OrderStatus }) {
  const s = STATUS[status] ?? { label: status, tone: "neutral" as Tone };
  return <span className={`status tone-${s.tone}`}>{s.label}</span>;
}

export function Tag({ children, tone = "neutral" }: { children: React.ReactNode; tone?: Tone }) {
  return <span className={`tag tone-${tone}`}>{children}</span>;
}

/**
 * Where the money is: ordered → held in escrow → delivered → paid or refunded.
 * The one visual idea the whole product is about.
 */
export function PaymentTrack({ order, size = "sm" }: { order: Order; size?: "sm" | "lg" }) {
  const s = order.status;
  if (s === "blocked" || s === "cancelled")
    return <div className={`track track-${size} track-stopped`}>{s === "blocked" ? "firewall-მა შეაჩერა" : "ადმინისტრატორმა უარყო"}</div>;

  const locked = s !== "awaiting_approval" && s !== "approved" && s !== "awaiting_payment" ? !!order.explorer.lock || ["escrow_locked", "delivered", "released", "disputed", "refunded"].includes(s) : false;
  const delivered = ["delivered", "released", "disputed", "refunded"].includes(s);
  const partial = s === "refunded" && order.releasedTetri > 0;
  const final = s === "released" ? "good" : partial ? "warn" : s === "refunded" ? "bad" : s === "disputed" ? "warn" : null;

  const steps: Array<{ label: string; state: "done" | "now" | "todo" | "good" | "bad" | "warn" }> = [
    { label: "შეკვეთა", state: "done" },
    {
      label: s === "awaiting_approval" ? "ელოდება დასტურს" : s === "awaiting_payment" ? "ელოდება ბარათს" : "თანხა დაცულია",
      state: locked ? "done" : s === "awaiting_approval" || s === "awaiting_payment" ? "now" : "todo",
    },
    { label: "მიწოდება", state: delivered ? "done" : locked ? "now" : "todo" },
    {
      label: final === "good" ? "გადახდილია" : final === "bad" ? "დაბრუნდა" : partial ? "ნაწილობრივ" : final === "warn" ? "განხილვაზე" : "ანგარიშსწორება",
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
