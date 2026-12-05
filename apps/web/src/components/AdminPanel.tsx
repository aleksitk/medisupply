import { useCallback, useState } from "react";
import { api, gel, STATUS_KA, SUPPLIER_KA, type AuditEntry, type Budget, type Evidence, type Order } from "../api.ts";
import { usePoll } from "../usePoll.ts";
import { TempChart } from "./TempChart.tsx";

export function AdminPanel() {
  const loadBudget = useCallback(() => api.budget(), []);
  const loadOrders = useCallback(() => api.orders(), []);
  const [budget, budgetErr] = usePoll<Budget>(loadBudget, 6000);
  const [orders, ordersErr, reloadOrders] = usePoll<Order[]>(loadOrders, 4000);
  const [open, setOpen] = useState<string | null>(null);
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
      reloadOrders();
    }
  }

  return (
    <div className="admin">
      {(budgetErr || ordersErr) && <p className="error">Policy სერვისი არ პასუხობს: {budgetErr ?? ordersErr}</p>}
      <section className="stats">
        <Stat label="თვის ბიუჯეტი (მანდატი)" value={budget ? `${budget.monthlyBudgetGel} ₾` : "…"} />
        <Stat label="დახარჯული ამ თვეში" value={budget ? `${budget.spentThisMonthGel} ₾` : "…"} />
        <Stat label="დარჩენილი" value={budget ? `${budget.remainingBudgetGel} ₾` : "…"} accent />
        <Stat label="On-chain ლიმიტი (SPL delegate)" value={budget ? `${budget.onChainAllowanceGel} tGEL` : "…"} />
      </section>

      <section className="card">
        <div className="card-head">
          <h2>დასადასტურებელი (HITL)</h2>
          <span className="badge">{pending.length}</span>
        </div>
        {actionErr && <p className="error">{actionErr}</p>}
        {pending.length === 0 && <p className="muted">ახლა არაფერი ელოდება დადასტურებას.</p>}
        {pending.map((o) => (
          <div key={o.id} className="approval">
            <div>
              <strong>
                {o.id} · {SUPPLIER_KA[o.cart.body.supplierId] ?? o.cart.body.supplierId} · {gel(o.amountTetri)}
              </strong>
              <ul className="reasons">
                {o.evaluation.reasons.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
              <p className="muted">აგენტის დასაბუთება: {o.justification}</p>
            </div>
            <div className="approval-actions">
              <button className="primary" disabled={busyId === o.id} onClick={() => decide(o.id, true)}>
                {busyId === o.id ? "იკეტება…" : "დადასტურება → escrow"}
              </button>
              <button className="danger" disabled={busyId === o.id} onClick={() => decide(o.id, false)}>
                უარყოფა
              </button>
            </div>
          </div>
        ))}
      </section>

      <section className="card">
        <div className="card-head">
          <h2>შეკვეთები</h2>
        </div>
        <table className="orders">
          <thead>
            <tr>
              <th>ID</th>
              <th>მომწოდებელი</th>
              <th>თანხა</th>
              <th>სტატუსი</th>
              <th>Firewall</th>
              <th>Solana</th>
            </tr>
          </thead>
          <tbody>
            {orders?.map((o) => (
              <OrderRow key={o.id} order={o} open={open === o.id} onToggle={() => setOpen(open === o.id ? null : o.id)} />
            ))}
          </tbody>
        </table>
        {orders?.length === 0 && <p className="muted">შეკვეთები ჯერ არ არის — დაიწყე მედდის ჩატიდან.</p>}
      </section>

      <AuditLog />
    </div>
  );
}

function Stat({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className={`card stat ${accent ? "accent" : ""}`}>
      <small>{label}</small>
      <strong>{value}</strong>
    </div>
  );
}

function OrderRow({ order: o, open, onToggle }: { order: Order; open: boolean; onToggle: () => void }) {
  return (
    <>
      <tr className="clickable" onClick={onToggle}>
        <td>
          <code>{o.id}</code>
          {o.cart.body.requiresColdChain && <span title="ცივი ჯაჭვი"> ❄️</span>}
        </td>
        <td>{SUPPLIER_KA[o.cart.body.supplierId] ?? o.cart.body.supplierId}</td>
        <td>
          {gel(o.amountTetri)}
          {o.refundedTetri > 0 && <small className="refund"> ↩ {gel(o.refundedTetri)}</small>}
        </td>
        <td>
          <span className={`badge s-${o.status}`}>{STATUS_KA[o.status]}</span>
        </td>
        <td>
          <span className={`badge d-${o.evaluation.decision}`}>{o.evaluation.decision}</span>
        </td>
        <td onClick={(e) => e.stopPropagation()}>
          {o.explorer.lock && (
            <a href={o.explorer.lock} target="_blank" rel="noreferrer">
              lock ↗
            </a>
          )}{" "}
          {o.explorer.settle && (
            <a href={o.explorer.settle} target="_blank" rel="noreferrer">
              settle ↗
            </a>
          )}
        </td>
      </tr>
      {open && (
        <tr className="detail">
          <td colSpan={6}>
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
  if (!order) return <p className="muted">იტვირთება…</p>;
  return (
    <div className="order-detail">
      <div>
        <h3>კალათა (მომწოდებლის ხელმოწერით)</h3>
        <ul>
          {order.cart.body.lines.map((l) => (
            <li key={l.sku}>
              <code>{l.sku}</code> × {l.quantityPacks} შეფ. — {gel(l.lineTotalTetri)}
            </li>
          ))}
        </ul>
        <h3>Firewall-ის მიზეზები</h3>
        <ul className="reasons">
          {order.evaluation.reasons.length ? order.evaluation.reasons.map((r) => <li key={r}>{r}</li>) : <li>ყველა წესი გავლილია</li>}
        </ul>
        {evidence && (
          <>
            <h3>მიწოდების მტკიცებულება</h3>
            {evidence.sensorLog && evidence.coldChain && <TempChart readings={evidence.sensorLog.readings} range={evidence.coldChain.range} />}
            <ul className="reasons">
              {evidence.settlement.reasons.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
            <small className="muted mono">evidence hash: {evidence.evidenceHash}</small>
          </>
        )}
      </div>
      <div>
        <h3>აუდიტი ამ შეკვეთაზე</h3>
        <AuditList entries={order.audit} />
      </div>
    </div>
  );
}

function AuditLog() {
  const load = useCallback(() => api.audit(), []);
  const [entries] = usePoll<AuditEntry[]>(load, 5000);
  const [verify, setVerify] = useState<{ valid: boolean; brokenAt: number | null } | null>(null);
  return (
    <section className="card">
      <div className="card-head">
        <h2>აუდიტის ჟურნალი (hash chain)</h2>
        <div className="row">
          {verify && (
            <span className={`badge ${verify.valid ? "d-allow" : "d-block"}`}>
              {verify.valid ? "ჯაჭვი მთელია ✓" : `გაყალბებულია ჩანაწერი #${verify.brokenAt}`}
            </span>
          )}
          <button onClick={() => api.verifyAudit().then(setVerify)}>შემოწმება</button>
        </div>
      </div>
      <AuditList entries={entries?.slice(0, 60) ?? []} />
    </section>
  );
}

function AuditList({ entries }: { entries: AuditEntry[] }) {
  return (
    <ol className="audit">
      {entries.map((e) => (
        <li key={e.seq} className={`d-${e.decision}`}>
          <span className="seq">#{e.seq}</span>
          <span className="time">{new Date(e.timestamp).toLocaleTimeString("ka-GE")}</span>
          <span className="actor">{e.actor}</span>
          <span className="action">{e.action}</span>
          <span className="reason">{e.reason}</span>
          {e.solanaTx && (
            <a href={`https://explorer.solana.com/tx/${e.solanaTx}?cluster=devnet`} target="_blank" rel="noreferrer">
              tx ↗
            </a>
          )}
        </li>
      ))}
    </ol>
  );
}
