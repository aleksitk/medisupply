import { useCallback, useState } from "react";
import { api, gel, orderTitle, SUPPLIER_KA, withNames, type AuditEntry, type Budget, type Evidence, type Order, type RailMode, type Settings } from "../api.ts";
import { usePoll } from "../usePoll.ts";
import { TempChart } from "./TempChart.tsx";
import { OrderReport } from "./OrderReport.tsx";
import { Panel, PaymentTrack, short, Status, Tag, TxLink } from "./ui.tsx";

const supplier = (o: Order) => SUPPLIER_KA[o.cart.body.supplierId] ?? o.cart.body.supplierId;
const num = (v: number, d = 0) => v.toLocaleString("ka-GE", { minimumFractionDigits: d, maximumFractionDigits: d });
const HELD: Order["status"][] = ["escrow_locked", "delivered", "disputed"];
const SETTLED: Order["status"][] = ["released", "refunded", "disputed"];

/* ================= command center ================= */

export function CommandCenter({ budget }: { budget: Budget | null }) {
  const load = useCallback(() => api.orders(), []);
  const [orders, error, reload] = usePoll<Order[]>(load, 4000);
  const [tab, setTab] = useState<"orders" | "audit">("orders");

  return (
    <div className="command">
      <div className="screen-head">
        <div>
          <h1>მართვა და აუდიტი</h1>
          <p className="muted">ბიუჯეტი, დაცული თანხა, ადამიანის გადაწყვეტილებები და შეუცვლელი ჟურნალი.</p>
        </div>
        <ChainBadge />
      </div>

      {error && <p className="alert bad">პოლიტიკის სერვისი (4001) არ პასუხობს. შეამოწმე, რომ `npm run dev` გაშვებულია.</p>}

      <Kpis budget={budget} orders={orders ?? []} />

      <HitlQueue orders={orders ?? []} onDone={reload} />

      <section className="panel">
        <header className="panel-head tabs-head">
          <div className="tabs" role="tablist">
            <button role="tab" aria-selected={tab === "orders"} className={tab === "orders" ? "tab on" : "tab"} onClick={() => setTab("orders")}>
              შეკვეთები <span className="mono muted">{orders?.length ?? 0}</span>
            </button>
            <button role="tab" aria-selected={tab === "audit"} className={tab === "audit" ? "tab on" : "tab"} onClick={() => setTab("audit")}>
              აუდიტის ჟურნალი
            </button>
          </div>
          {tab === "orders" && <RailSwitch />}
        </header>
        {tab === "orders" ? <OrdersTable orders={orders ?? []} /> : <AuditLog />}
      </section>
    </div>
  );
}

/* ---------- KPI strip ---------- */

function Kpis({ budget, orders }: { budget: Budget | null; orders: Order[] }) {
  const held = orders.filter((o) => HELD.includes(o.status));
  const solanaHeld = held.filter((o) => o.rail !== "tbc_sandbox").reduce((s, o) => s + o.amountTetri, 0);
  const tbcHeld = held.filter((o) => o.rail === "tbc_sandbox").reduce((s, o) => s + o.amountTetri, 0);

  const coldSettled = orders.filter((o) => o.cart.body.requiresColdChain && SETTLED.includes(o.status));
  const key = coldSettled.map((o) => o.id).join(",");
  const loadZones = useCallback(
    () => Promise.all(coldSettled.map((o) => api.evidence(o.id).then((e) => e.coldChain?.zone ?? null).catch(() => null))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key],
  );
  const [zones] = usePoll<Array<string | null>>(loadZones, 15000);
  const checked = (zones ?? []).filter((z) => z != null);
  const ok = checked.filter((z) => z === "ok").length;
  const pct = checked.length ? Math.round((ok / checked.length) * 100) : null;

  const spentPct = budget ? Math.round((budget.spentThisMonthGel / budget.monthlyBudgetGel) * 100) : 0;

  return (
    <dl className="kpis">
      <div className="kpi">
        <dt>თვის ბიუჯეტი</dt>
        <dd className="mono">{budget ? `${num(budget.remainingBudgetGel)} ₾` : "—"}</dd>
        <span className="kpi-sub">{budget ? <>დარჩა <span className="mono">{num(budget.monthlyBudgetGel)} ₾</span>-დან</> : ""}</span>
        {budget && (
          <span className="kpi-bar" aria-hidden>
            <span style={{ width: `${Math.min(100, spentPct)}%` }} />
          </span>
        )}
      </div>
      <div className="kpi">
        <dt>აქტიური escrow</dt>
        <dd className="mono">{num(solanaHeld / 100, 2)} tGEL</dd>
        <span className="kpi-sub">
          <span className="mono">{held.length}</span> შეკვეთა
          {tbcHeld ? (
            <>
              , TBC ბლოკი <span className="mono">{gel(tbcHeld)}</span>
            </>
          ) : null}
        </span>
      </div>
      <div className="kpi">
        <dt>ბლოკჩეინზე დაშვებული ლიმიტი</dt>
        <dd className="mono">{budget ? `${num(budget.onChainAllowanceGel)} tGEL` : "—"}</dd>
        <span className="kpi-sub">SPL delegate, policy-ს გასაღები</span>
      </div>
      <div className="kpi">
        <dt>ცივი ჯაჭვის შესაბამისობა</dt>
        <dd className={`mono ${pct == null ? "" : pct >= 90 ? "t-ok" : pct >= 70 ? "t-warn" : "t-bad"}`}>{pct == null ? "—" : `${pct}%`}</dd>
        <span className="kpi-sub">{checked.length ? <><span className="mono">{ok} / {checked.length}</span> მიწოდება 2–8°C-ში</> : "ცივი მიწოდება ჯერ არ ყოფილა"}</span>
      </div>
    </dl>
  );
}

/* ---------- human in the loop ---------- */

function HitlQueue({ orders, onDone }: { orders: Order[]; onDone: () => void }) {
  const approvals = orders.filter((o) => o.status === "awaiting_approval");
  const reviews = orders.filter((o) => o.status === "disputed");
  const cards = orders.filter((o) => o.status === "awaiting_payment");
  const total = approvals.length + reviews.length + cards.length;

  return (
    <Panel title="ადამიანის გადაწყვეტილება" actions={<span className={total ? "badge warn" : "badge ok"}>{total ? `${total} ელოდება` : "რიგი ცარიელია"}</span>} className="hitl">
      {total === 0 && <p className="empty">ახლა არაფერია გადასაწყვეტი. ლიმიტზე დიდი შეკვეთა ან სადავო მიწოდება აქ გამოჩნდება.</p>}
      <div className="hitl-grid">
        {approvals.map((o) => (
          <ApprovalCard key={o.id} order={o} onDone={onDone} />
        ))}
        {reviews.map((o) => (
          <DeliveryReview key={o.id} order={o} onDone={onDone} />
        ))}
        {cards.map((o) => (
          <article key={o.id} className="hitl-card">
            <CardHead order={o} kind="TBC ბარათი" />
            <p className="hitl-text">თანხა უნდა დაიბლოკოს კლინიკის ბარათზე (TBC preAuth). ჩამოიჭრება მხოლოდ შემოწმებული მიწოდების შემდეგ.</p>
            {o.tbc?.approvalUrl && (
              <div className="hitl-actions">
                <a className="btn primary" href={o.tbc.approvalUrl} target="_blank" rel="noreferrer">
                  ბარათით დადასტურება
                </a>
              </div>
            )}
          </article>
        ))}
      </div>
    </Panel>
  );
}

function CardHead({ order: o, kind }: { order: Order; kind: string }) {
  return (
    <header className="hitl-head">
      <div>
        <span className="hitl-kind">{kind}</span>
        <h3>{supplier(o)}</h3>
        <span className="muted">{orderTitle(o)}</span>
      </div>
      <div className="hitl-amount">
        <span className="mono">{gel(o.amountTetri)}</span>
        <span className="hitl-tags">
          <Tag tone={o.rail === "tbc_sandbox" ? "neutral" : "info"}>{o.rail === "tbc_sandbox" ? "TBC" : "Solana"}</Tag>
          {o.cart.body.requiresColdChain && <Tag tone="cold">2–8°C</Tag>}
        </span>
      </div>
    </header>
  );
}

function ApprovalCard({ order: o, onDone }: { order: Order; onDone: () => void }) {
  const [busy, setBusy] = useState<"" | "yes" | "no">("");
  const [err, setErr] = useState<string | null>(null);
  async function decide(approve: boolean) {
    setBusy(approve ? "yes" : "no");
    setErr(null);
    try {
      await api.decide(o.id, approve);
      onDone();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy("");
    }
  }
  return (
    <article className="hitl-card">
      <CardHead order={o} kind="შეკვეთის დასტური" />
      <ul className="alerts">
        {o.evaluation.reasons.map((r) => (
          <li key={r} className="alert warn">
            {r}
          </li>
        ))}
      </ul>
      <p className="hitl-text">
        <span className="label">აგენტის დასაბუთება</span>
        {o.justification}
      </p>
      {o.report && (
        <details className="hitl-report">
          <summary>შეკვეთის ხაზები და დათვლა</summary>
          <OrderReport report={o.report} />
        </details>
      )}
      {err && <p className="alert bad">{err}</p>}
      <div className="hitl-actions">
        <button className="btn danger" disabled={!!busy} onClick={() => decide(false)}>
          {busy === "no" ? "უარყოფა…" : "უარყოფა"}
        </button>
        <button className="btn primary" disabled={!!busy} onClick={() => decide(true)}>
          {busy === "yes" ? "თანხა იკეტება…" : "დადასტურება და თანხის დაცვა"}
        </button>
      </div>
    </article>
  );
}

/** Deliveries the rules could not decide (moderate excursion, missing or forged evidence): a person decides. */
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
      const reason = note.trim() || (pay ? "განხილვის შემდეგ პროდუქტი ვარგისად ჩაითვალა" : "განხილვის შემდეგ პროდუქტი უვარგისად ჩაითვალა");
      await api.settle(o.id, pay ? o.amountTetri : 0, pay ? 0 : o.amountTetri, reason);
      onDone();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const cc = evidence?.coldChain;
  return (
    <article className="hitl-card review">
      <CardHead order={o} kind="მიწოდების განხილვა" />
      <p className="hitl-text">თანხა ჯერ ისევ დაცულია და არავის გადასცემია. ექიმმა ან ფარმაცევტმა უნდა გადაწყვიტოს, ვარგისია თუ არა პროდუქტი.</p>
      {evidence && (
        <ul className="alerts">
          {evidence.settlement.reasons.map((r) => (
            <li key={r} className={`alert ${/ზღვარი .*°C-ია|გამოუსადეგარ|ხელმოწერილი არ არის|ჩანაწერი არ აქვს/.test(r) ? "bad" : "warn"}`}>
              {withNames(o, r)}
            </li>
          ))}
        </ul>
      )}
      {evidence?.sensorLog && cc && (
        <div className="telemetry">
          <TempChart readings={evidence.sensorLog.readings} range={cc.range} />
          <dl className="facts">
            <div>
              <dt>გარეთ</dt>
              <dd className={cc.breachMinutes > cc.range.okMinutes ? "t-warn" : ""}>{cc.breachMinutes} წთ</dd>
            </div>
            <div>
              <dt>მაქს.</dt>
              <dd>{cc.maxTemperatureC ?? "—"}°C</dd>
            </div>
            <div>
              <dt>ხელმოწერები</dt>
              <dd className={cc.signaturesValid ? "t-ok text" : "t-bad text"}>{cc.signaturesValid ? `${cc.readings} ნამდვილი` : "ყალბი"}</dd>
            </div>
          </dl>
        </div>
      )}
      <label className="field">
        <span className="label">გადაწყვეტილების მიზეზი (ჩაიწერება აუდიტში)</span>
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="მაგ.: მწარმოებლის მონაცემით 40 წთ 11°C-ზე დასაშვებია" />
      </label>
      {err && <p className="alert bad">{err}</p>}
      <div className="hitl-actions">
        <button className="btn danger" disabled={busy} onClick={() => decide(false)}>
          დაბრუნება კლინიკას
        </button>
        <button className="btn primary" disabled={busy} onClick={() => decide(true)}>
          გადახდა მომწოდებელს
        </button>
      </div>
    </article>
  );
}

/* ---------- orders ---------- */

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
    { id: "solana_escrow", label: "ყველა Solana" },
    { id: "tbc_sandbox", label: `ყველა TBC${settings.tbcMode === "mock" ? " (mock)" : ""}` },
  ];
  return (
    <div className="rail-switch">
      <span className="label">ახალი შეკვეთების გადახდა</span>
      <div className="seg" role="radiogroup" aria-label="გადახდის არხი">
        {options.map((o) => (
          <button
            key={o.id}
            role="radio"
            aria-checked={settings.railMode === o.id}
            className={settings.railMode === o.id ? "on" : ""}
            onClick={() => choose(o.id)}
            title={
              o.id === "auto"
                ? Object.entries(settings.payouts)
                    .map(([id, p]) => `${SUPPLIER_KA[id] ?? id}: ${p.method === "solana" ? `Solana (${p.provider})` : `ბანკი (${p.provider})`}`)
                    .join("\n")
                : undefined
            }
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function OrdersTable({ orders }: { orders: Order[] }) {
  const [open, setOpen] = useState<string | null>(null);
  if (orders.length === 0) return <p className="empty">შეკვეთები ჯერ არ არის. დაიწყე „შესყიდვის“ ეკრანიდან.</p>;
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th>რა შევუკვეთეთ</th>
            <th>მომწოდებელი</th>
            <th>არხი</th>
            <th className="r">თანხა</th>
            <th className="r">დაბრუნდა</th>
            <th>სად არის თანხა</th>
            <th>Escrow tx</th>
            <th>ანგარიშსწორება tx</th>
          </tr>
        </thead>
        <tbody>
          {orders.map((o) => (
            <OrderRow key={o.id} order={o} open={open === o.id} onToggle={() => setOpen(open === o.id ? null : o.id)} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function OrderRow({ order: o, open, onToggle }: { order: Order; open: boolean; onToggle: () => void }) {
  return (
    <>
      <tr className={open ? "row open" : "row"} onClick={onToggle} tabIndex={0} onKeyDown={(e) => e.key === "Enter" && onToggle()} aria-expanded={open}>
        <td>
          <span className="cell-title">{orderTitle(o)}</span>
          <span className="cell-id mono">{o.id}</span>
        </td>
        <td>
          {supplier(o)}
          {o.cart.body.requiresColdChain && <span className="badge cold inline">2–8°C</span>}
        </td>
        <td>
          <span className="mono">{o.rail === "tbc_sandbox" ? "TBC" : "Solana"}</span>
        </td>
        <td className="r mono">{gel(o.amountTetri)}</td>
        <td className={`r mono ${o.refundedTetri > 0 ? "t-bad" : "muted"}`}>{o.refundedTetri > 0 ? gel(o.refundedTetri) : "—"}</td>
        <td>
          <PaymentTrack order={o} />
        </td>
        <td onClick={(e) => e.stopPropagation()}>
          {o.rail === "tbc_sandbox" ? <span className="mono muted">{o.tbc ? short(o.tbc.payId, 10, 4) : "—"}</span> : <TxLink url={o.explorer.lock} />}
        </td>
        <td onClick={(e) => e.stopPropagation()}>
          {o.status === "awaiting_payment" && o.tbc?.approvalUrl ? (
            <a className="btn primary xs" href={o.tbc.approvalUrl} target="_blank" rel="noreferrer">
              ბარათით დადასტურება
            </a>
          ) : (
            <TxLink url={o.explorer.settle} />
          )}
        </td>
      </tr>
      {open && (
        <tr className="detail">
          <td colSpan={8}>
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
    ...(evidence ? [{ id: "delivery" as const, label: "მიწოდების მტკიცებულება" }] : []),
    { id: "history" as const, label: `ისტორია (${order.audit.length})` },
  ];

  return (
    <div className="order-detail">
      <div className="tabs sub" role="tablist">
        {tabs.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} className={tab === t.id ? "tab on" : "tab"} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
        <span className="detail-status">
          <Status status={order.status} />
        </span>
      </div>

      {tab === "summary" && (
        <div className="stack">
          {order.payout && (
            <p className="route">
              <span className="label">თანხის გზა</span>
              {order.rail === "tbc_sandbox"
                ? `TBC-ის ბლოკი კლინიკის ბარათზე, ჩამოჭრა მიწოდების შემდეგ, შემდეგ ${order.payout.method === "bank" ? order.payout.settlesTo : "მომწოდებლის ანგარიში"}`
                : `Solana escrow (${order.payout.asset}), შემდეგ ${order.payout.provider}, ბოლოს ${order.payout.settlesTo}`}
            </p>
          )}
          {order.report ? (
            <OrderReport report={order.report} />
          ) : (
            <table className="table compact">
              <tbody>
                {order.cart.body.lines.map((l) => (
                  <tr key={l.sku}>
                    <td className="mono">{l.sku}</td>
                    <td className="r mono">{l.quantityPacks} შეფ.</td>
                    <td className="r mono">{gel(l.lineTotalTetri)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {order.evaluation.reasons.length > 0 && (
            <div>
              <p className="label">firewall-ის შენიშვნები</p>
              <ul className="alerts">
                {order.evaluation.reasons.map((r) => (
                  <li key={r} className={`alert ${order.evaluation.decision === "block" ? "bad" : order.evaluation.decision === "escalate" ? "warn" : "ok"}`}>
                    {r}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {tab === "delivery" && evidence && (
        <div className="stack">
          {evidence.sensorLog && evidence.coldChain && <TempChart readings={evidence.sensorLog.readings} range={evidence.coldChain.range} />}
          <ul className="alerts">
            {evidence.settlement.reasons.map((r) => (
              <li key={r} className="alert neutral">
                {withNames(order, r)}
              </li>
            ))}
          </ul>
          <p className="mono muted" title={evidence.evidenceHash}>
            მტკიცებულების hash {short(evidence.evidenceHash, 12, 8)}
          </p>
        </div>
      )}

      {tab === "history" && <AuditTable entries={order.audit} />}
    </div>
  );
}

/* ---------- audit ---------- */

type Verify = { valid: boolean; brokenAt: number | null; at: number; head: string | null };

/** Hash-chain badge: shows the chain head; click to recompute every link on the server. */
function ChainBadge() {
  const load = useCallback(() => api.audit(), []);
  const [entries] = usePoll<AuditEntry[]>(load, 8000);
  const [v, setV] = useState<Verify | null>(null);
  const [busy, setBusy] = useState(false);
  const head = entries?.length ? [...entries].sort((a, b) => b.seq - a.seq)[0]! : null;

  async function run() {
    setBusy(true);
    try {
      const r = await api.verifyAudit();
      setV({ ...r, at: Date.now(), head: head?.hash ?? null });
    } finally {
      setBusy(false);
    }
  }
  const stale = v && head && v.head !== head.hash;
  const tone = !v || stale ? "neutral" : v.valid ? "ok" : "bad";
  return (
    <button className={`chain-badge c-${tone}`} onClick={run} disabled={busy} title="ხელახლა გადათვლის ყოველი ჩანაწერის hash-ს და შეადარებს წინას">
      <span className="chain-label">{busy ? "მოწმდება…" : !v || stale ? "ჟურნალის ჯაჭვი: შეამოწმე" : v.valid ? "ჯაჭვი ხელუხლებელია" : `ჯაჭვი გაწყვეტილია #${v.brokenAt}-ზე`}</span>
      <span className="mono chain-hash">
        {head ? `#${head.seq} ${short(head.hash, 8, 6)}` : "—"}
      </span>
    </button>
  );
}

function AuditLog() {
  const load = useCallback(() => api.audit(), []);
  const [entries] = usePoll<AuditEntry[]>(load, 5000);
  return <AuditTable entries={entries?.slice(0, 120) ?? []} />;
}

const ACTOR_KA: Record<string, string> = {
  agent: "აგენტი",
  policy: "firewall",
  guardian: "ადმინისტრატორი",
  "clinic-admin": "ადმინისტრატორი",
  nurse: "მედდა",
  supplier: "მომწოდებელი",
  courier: "კურიერი",
  sensor: "სენსორი",
};
const DECISION: Record<AuditEntry["decision"], { tone: string; label: string }> = {
  allow: { tone: "ok", label: "allow" },
  block: { tone: "bad", label: "block" },
  escalate: { tone: "warn", label: "escalate" },
  info: { tone: "neutral", label: "info" },
};

function AuditTable({ entries }: { entries: AuditEntry[] }) {
  if (!entries.length) return <p className="empty">ჩანაწერები ჯერ არ არის.</p>;
  return (
    <div className="table-wrap">
      <table className="table audit">
        <thead>
          <tr>
            <th className="r">#</th>
            <th>დრო</th>
            <th>ვინ</th>
            <th>მოქმედება</th>
            <th>შედეგი</th>
            <th>მიზეზი</th>
            <th>Hash</th>
            <th>Solana tx</th>
          </tr>
        </thead>
        <tbody>
          {entries.map((e) => (
            <tr key={e.seq}>
              <td className="r mono muted">{e.seq}</td>
              <td className="mono">{new Date(e.timestamp).toLocaleTimeString("ka-GE", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false })}</td>
              <td>{ACTOR_KA[e.actor] ?? e.actor}</td>
              <td>
                <code className="mono">{e.action}</code>
              </td>
              <td>
                <span className={`badge ${DECISION[e.decision].tone} mono`}>{DECISION[e.decision].label}</span>
              </td>
              <td className="reason">{e.reason}</td>
              <td className="mono muted" title={e.hash}>
                {short(e.hash, 6, 4)}
              </td>
              <td>{e.solanaTx ? <TxLink sig={e.solanaTx} /> : <span className="muted">—</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
