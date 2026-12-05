import { useCallback, useState } from "react";
import { api, gel, SUPPLIER_KA, type AuditEntry, type Budget, type Evidence, type Order, type RailMode, type Settings } from "../api.ts";
import { usePoll } from "../usePoll.ts";
import { TempChart } from "./TempChart.tsx";
import { OrderReport } from "./OrderReport.tsx";
import { PaymentTrack, Tag } from "./ui.tsx";

const supplier = (o: Order) => SUPPLIER_KA[o.cart.body.supplierId] ?? o.cart.body.supplierId;

/* ---------- approvals (human in the loop) ---------- */

export function Approvals() {
  const load = useCallback(() => api.orders(), []);
  const [orders, error, reload] = usePoll<Order[]>(load, 4000);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState<string | null>(null);
  const pending = orders?.filter((o) => o.status === "awaiting_approval") ?? [];

  async function decide(id: string, approve: boolean) {
    setBusyId(id);
    setActionErr(null);
    try {
      await api.decide(id, approve);
    } catch (e) {
      setActionErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
      reload();
    }
  }

  if (error) return <p className="notice bad">შეკვეთების სერვისი არ პასუხობს. შეამოწმე, რომ `npm run dev` გაშვებულია.</p>;
  return (
    <div className="stack">
      {actionErr && <p className="notice bad">{actionErr}</p>}
      {pending.length === 0 && <p className="empty-state">დასადასტურებელი შეკვეთა არ არის.</p>}
      {pending.map((o) => (
        <section key={o.id} className="approval">
          <header>
            <div>
              <h2>
                {supplier(o)}, {gel(o.amountTetri)}
              </h2>
              <span className="muted">შეკვეთა {o.id}</span>
            </div>
            <div className="actions">
              <button className="btn secondary" disabled={busyId === o.id} onClick={() => decide(o.id, false)}>
                უარყოფა
              </button>
              <button className="btn primary" disabled={busyId === o.id} onClick={() => decide(o.id, true)}>
                {busyId === o.id ? "თანხა იკეტება…" : "დადასტურება და თანხის დაცვა"}
              </button>
            </div>
          </header>
          <div className="why">
            <p className="label">რატომ სჭირდება დასტური</p>
            <ul>
              {o.evaluation.reasons.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
            <p className="label">აგენტის დასაბუთება</p>
            <p>{o.justification}</p>
          </div>
          {o.report && <OrderReport report={o.report} />}
        </section>
      ))}
      <DeliveryReviews orders={orders?.filter((o) => o.status === "disputed") ?? []} onDone={reload} />
    </div>
  );
}

/** Deliveries the rules could not decide (moderate excursion, missing/forged evidence): a person decides. */
function DeliveryReviews({ orders, onDone }: { orders: Order[]; onDone: () => void }) {
  if (!orders.length) return null;
  return (
    <>
      <h2 className="section-title">განსახილველი მიწოდებები</h2>
      {orders.map((o) => (
        <DeliveryReview key={o.id} order={o} onDone={onDone} />
      ))}
    </>
  );
}

function DeliveryReview({ order: o, onDone }: { order: Order; onDone: () => void }) {
  const loadEvidence = useCallback(() => api.evidence(o.id).catch(() => null), [o.id]);
  const [evidence] = usePoll<Evidence | null>(loadEvidence, 10000);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState("");

  async function decide(pay: boolean) {
    setBusy(true);
    setErr(null);
    try {
      const reason = note.trim() || (pay ? "Product judged usable after review" : "Product judged unusable after review");
      await api.settle(o.id, pay ? o.amountTetri : 0, pay ? 0 : o.amountTetri, reason);
      onDone();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="approval review">
      <header>
        <div>
          <h2>
            {supplier(o)}, {gel(o.amountTetri)}
          </h2>
          <span className="muted">შეკვეთა {o.id}. თანხა ჯერ ისევ დაცულია, არავის გადასცემია.</span>
        </div>
      </header>
      {evidence && (
        <div className="why">
          <p className="label">რატომ ვერ გადაწყვიტა სისტემამ</p>
          <ul>
            {evidence.settlement.reasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
          {evidence.sensorLog && evidence.coldChain && <TempChart readings={evidence.sensorLog.readings} range={evidence.coldChain.range} />}
        </div>
      )}
      <label className="note-field">
        <span className="label">გადაწყვეტილების მიზეზი (ჩაიწერება აუდიტში)</span>
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="მაგ.: მწარმოებლის მონაცემით 40 წთ 11°C-ზე დასაშვებია" />
      </label>
      {err && <p className="notice bad">{err}</p>}
      <div className="actions">
        <button className="btn secondary" disabled={busy} onClick={() => decide(false)}>
          დაბრუნება კლინიკას
        </button>
        <button className="btn primary" disabled={busy} onClick={() => decide(true)}>
          გადახდა მომწოდებელს
        </button>
      </div>
    </section>
  );
}

/* ---------- orders ---------- */

export function Orders({ budget }: { budget: Budget | null }) {
  const load = useCallback(() => api.orders(), []);
  const [orders, error] = usePoll<Order[]>(load, 4000);
  const [open, setOpen] = useState<string | null>(null);

  if (error) return <p className="notice bad">შეკვეთების სერვისი არ პასუხობს. შეამოწმე, რომ `npm run dev` გაშვებულია.</p>;
  return (
    <div className="stack">
      <RailSwitch />
      {budget && (
        <dl className="figures">
          <div>
            <dt>თვის ბიუჯეტი</dt>
            <dd className="num">{budget.monthlyBudgetGel.toLocaleString("ka-GE")} ₾</dd>
          </div>
          <div>
            <dt>დახარჯული</dt>
            <dd className="num">{budget.spentThisMonthGel.toLocaleString("ka-GE")} ₾</dd>
          </div>
          <div>
            <dt>დარჩენილი</dt>
            <dd className="num">{budget.remainingBudgetGel.toLocaleString("ka-GE")} ₾</dd>
          </div>
          <div>
            <dt>ბლოკჩეინზე დაშვებული ლიმიტი</dt>
            <dd className="num">{budget.onChainAllowanceGel.toLocaleString("ka-GE")} tGEL</dd>
          </div>
        </dl>
      )}
      {orders?.length === 0 && <p className="empty-state">შეკვეთები ჯერ არ არის. დაიწყე „მარაგის შევსებიდან“.</p>}
      {!!orders?.length && (
        <table className="table">
          <thead>
            <tr>
              <th>მომწოდებელი</th>
              <th className="r">თანხა</th>
              <th>სად არის თანხა</th>
            </tr>
          </thead>
          <tbody>
            {orders.map((o) => (
              <OrderRow key={o.id} order={o} open={open === o.id} onToggle={() => setOpen(open === o.id ? null : o.id)} />
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

/** Which rail holds the money for NEW orders. Default: each supplier's own payout choice. */
function RailSwitch() {
  const load = useCallback(() => api.settings(), []);
  const [settings, , reload] = usePoll<Settings>(load, 15000);
  if (!settings) return null;
  const choose = async (mode: RailMode) => {
    await api.setRailMode(mode);
    reload();
  };
  const options: Array<{ id: RailMode; label: string }> = [
    { id: "auto", label: "მომწოდებლის არჩევით" },
    { id: "solana_escrow", label: "ყველა Solana-ზე" },
    { id: "tbc_sandbox", label: `ყველა TBC-ზე${settings.tbcMode === "mock" ? " (mock)" : ""}` },
  ];
  return (
    <div className="rail-switch">
      <span className="label">ახალი შეკვეთების გადახდა</span>
      <div className="seg" role="radiogroup" aria-label="გადახდის არხი">
        {options.map((o) => (
          <button key={o.id} role="radio" aria-checked={settings.railMode === o.id} className={settings.railMode === o.id ? "on" : ""} onClick={() => choose(o.id)}>
            {o.label}
          </button>
        ))}
      </div>
      {settings.railMode === "auto" && (
        <span className="muted rail-hint">
          {Object.entries(settings.payouts)
            .map(([id, p]) => `${SUPPLIER_KA[id] ?? id}: ${p.method === "solana" ? `Solana (${p.provider})` : `ბანკი (${p.provider})`}`)
            .join("; ")}
        </span>
      )}
    </div>
  );
}

function OrderRow({ order: o, open, onToggle }: { order: Order; open: boolean; onToggle: () => void }) {
  return (
    <>
      <tr className={open ? "row open" : "row"} onClick={onToggle} tabIndex={0} onKeyDown={(e) => e.key === "Enter" && onToggle()}>
        <td>
          <strong>{supplier(o)}</strong>
          <span className="sub">
            {o.id}
            <Tag tone={o.rail === "tbc_sandbox" ? "warn" : "info"}>{o.rail === "tbc_sandbox" ? "TBC" : "Solana"}</Tag>
            {o.cart.body.requiresColdChain && <Tag tone="cold">2–8°C</Tag>}
          </span>
        </td>
        <td className="r num">
          {gel(o.amountTetri)}
          {o.refundedTetri > 0 && <span className="sub refund">დაბრუნდა {gel(o.refundedTetri)}</span>}
        </td>
        <td>
          <PaymentTrack order={o} />
          {o.status === "awaiting_payment" && o.tbc?.approvalUrl && (
            <a className="btn primary small" href={o.tbc.approvalUrl} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
              ბარათით დადასტურება
            </a>
          )}
        </td>
      </tr>
      {open && (
        <tr className="detail">
          <td colSpan={3}>
            <OrderDetail id={o.id} />
          </td>
        </tr>
      )}
    </>
  );
}

function OrderDetail({ id }: { id: string }) {
  const loadOrder = useCallback(() => api.order(id), [id]);
  const loadEvidence = useCallback(() => api.evidence(id).catch(() => null), [id]);
  const [order] = usePoll(loadOrder, 5000);
  const [evidence] = usePoll<Evidence | null>(loadEvidence, 8000);
  const [tab, setTab] = useState<"summary" | "delivery" | "history">("summary");
  if (!order) return <p className="muted">იტვირთება…</p>;

  const tabs = [
    { id: "summary" as const, label: "შეკვეთა" },
    ...(evidence ? [{ id: "delivery" as const, label: "მიწოდების შემოწმება" }] : []),
    { id: "history" as const, label: `ისტორია (${order.audit.length})` },
  ];

  return (
    <div className="order-detail">
      <div className="tabs" role="tablist">
        {tabs.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} className={tab === t.id ? "tab on" : "tab"} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
        <span className="links">
          {order.tbc && <span className="muted">TBC {order.tbc.mode}: {order.tbc.payId} ({order.tbc.status})</span>}
          {order.explorer.lock && (
            <a href={order.explorer.lock} target="_blank" rel="noreferrer">
              დაცვის ტრანზაქცია
            </a>
          )}
          {order.explorer.settle && (
            <a href={order.explorer.settle} target="_blank" rel="noreferrer">
              ანგარიშსწორება
            </a>
          )}
        </span>
      </div>

      {tab === "summary" && (
        <div className="stack">
          {order.payout && (
            <p className="payout-route">
              <span className="label">თანხის გზა</span>
              {order.rail === "tbc_sandbox"
                ? `TBC-ის ბლოკი კლინიკის ბარათზე → ჩამოჭრა მიწოდების შემდეგ → ${order.payout.method === "bank" ? order.payout.settlesTo : "მომწოდებლის ანგარიში"}`
                : `Solana escrow (${order.payout.asset}) → ${order.payout.provider} → ${order.payout.settlesTo}`}
            </p>
          )}
          {order.report ? (
            <OrderReport report={order.report} />
          ) : (
            <ul className="plain">
              {order.cart.body.lines.map((l) => (
                <li key={l.sku}>
                  {l.sku}, {l.quantityPacks} შეფუთვა, {gel(l.lineTotalTetri)}
                </li>
              ))}
            </ul>
          )}
          {order.evaluation.reasons.length > 0 && (
            <div>
              <p className="label">firewall-ის შენიშვნები</p>
              <ul className="plain">
                {order.evaluation.reasons.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {tab === "delivery" && evidence && (
        <div className="stack">
          {evidence.sensorLog && evidence.coldChain && <TempChart readings={evidence.sensorLog.readings} range={evidence.coldChain.range} />}
          <ul className="plain">
            {evidence.settlement.reasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </div>
      )}

      {tab === "history" && <AuditList entries={order.audit} compact />}
    </div>
  );
}

/* ---------- audit ---------- */

export function AuditLog() {
  const load = useCallback(() => api.audit(), []);
  const [entries] = usePoll<AuditEntry[]>(load, 5000);
  const [verify, setVerify] = useState<{ valid: boolean; brokenAt: number | null } | null>(null);
  return (
    <div className="stack">
      <div className="verify">
        <button className="btn secondary" onClick={() => api.verifyAudit().then(setVerify)}>
          ჟურნალის მთლიანობის შემოწმება
        </button>
        {verify && (
          <p className={verify.valid ? "notice good" : "notice bad"}>
            {verify.valid ? "ჟურნალი ხელუხლებელია. არცერთი ჩანაწერი არ შეცვლილა." : `ჩანაწერი #${verify.brokenAt} შეცვლილია. ამ ადგილიდან ჯაჭვი გაწყვეტილია.`}
          </p>
        )}
      </div>
      <AuditList entries={entries?.slice(0, 80) ?? []} />
    </div>
  );
}

const ACTOR_KA: Record<string, string> = {
  agent: "აგენტი",
  policy: "firewall",
  guardian: "ადმინისტრატორი",
  nurse: "მედდა",
  supplier: "მომწოდებელი",
  courier: "კურიერი",
  sensor: "სენსორი",
};

function AuditList({ entries, compact }: { entries: AuditEntry[]; compact?: boolean }) {
  return (
    <ol className={compact ? "audit compact" : "audit"}>
      {entries.map((e) => (
        <li key={e.seq} className={`dec-${e.decision}`}>
          <span className="when num">
            #{e.seq}, {new Date(e.timestamp).toLocaleTimeString("ka-GE", { hour: "2-digit", minute: "2-digit", hour12: false })}
          </span>
          <span className="who">{ACTOR_KA[e.actor] ?? e.actor}</span>
          <span className="what">
            <code>{e.action}</code>
            {e.reason && <span className="reason">{e.reason}</span>}
          </span>
          {e.solanaTx ? (
            <a href={`https://explorer.solana.com/tx/${e.solanaTx}?cluster=devnet`} target="_blank" rel="noreferrer">
              ტრანზაქცია
            </a>
          ) : (
            <span />
          )}
        </li>
      ))}
    </ol>
  );
}
