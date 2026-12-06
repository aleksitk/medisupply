import { useCallback, useEffect, useRef, useState } from "react";
import { api, streamChat, SUPPLIER_KA, type AgentEvent } from "../api.ts";
import { OrderReport, type Report } from "./OrderReport.tsx";

type ToolItem = { kind: "tool"; id: number; name: string; args: unknown; result?: unknown; startedAt: number; endedAt?: number };
type Item = { kind: "user"; text: string } | { kind: "agent"; text: string } | { kind: "error"; text: string } | ToolItem;

/** What each MCP tool call means, in the nurse's words. */
const TOOL_KA: Record<string, string> = {
  get_inventory: "თაროზე არსებული მარაგის შემოწმება",
  forecast_demand: "მომავალი თვის საჭიროების დათვლა",
  search_suppliers: "ფასების მოძიება მომწოდებლებთან (MCP)",
  get_quote: "ხელმოწერილი შეთავაზება (Cart Mandate)",
  request_payment: "შეკვეთის გადაცემა firewall-ზე",
  check_order: "შეკვეთის სტატუსის შემოწმება",
};

const SUGGESTIONS = [
  "მომავალ თვეს 120 ოპერაციაა დაგეგმილი. რა უნდა შევუკვეთოთ?",
  "სტერილური ხელთათმანი გვჭირდება. იპოვე იაფი და შეუკვეთე.",
  "გლუკოზის რეაგენტი გვჭირდება, 2–8°C-ზე უნდა ჩამოვიდეს.",
  "შეუკვეთე ამოქსიცილინი, 20 შეფუთვა.",
];

const newSession = () => crypto.randomUUID();

export function NurseChat() {
  const [sessionId, setSessionId] = useState(newSession);
  const [items, setItems] = useState<Item[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const endRef = useRef<HTMLDivElement>(null);
  const seq = useRef(0);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [items, status]);

  const onEvent = useCallback((e: AgentEvent) => {
    if (e.type === "status") return setStatus(e.text);
    if (e.type === "tool_call") setStatus("");
    const id = e.type === "tool_call" ? ++seq.current : 0;
    const at = Date.now();
    setItems((prev) => {
      if (e.type === "tool_call") return [...prev, { kind: "tool", id, name: e.name, args: e.args, startedAt: at }];
      if (e.type === "tool_result") {
        const next = [...prev];
        for (let i = next.length - 1; i >= 0; i--) {
          const it = next[i]!;
          if (it.kind === "tool" && it.name === e.name && it.result === undefined) {
            next[i] = { ...it, result: e.result, endedAt: at };
            break;
          }
        }
        return next;
      }
      if (e.type === "message") return [...prev, { kind: "agent", text: e.text }];
      if (e.type === "error") return [...prev, { kind: "error", text: e.text }];
      return prev;
    });
  }, []);

  async function send(text: string) {
    if (!text.trim() || busy) return;
    setInput("");
    setBusy(true);
    setItems((p) => [...p, { kind: "user", text }]);
    try {
      await streamChat(sessionId, text, onEvent);
    } catch (e) {
      onEvent({ type: "error", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
      setStatus("");
    }
  }

  async function reset() {
    await api.resetChat(sessionId).catch(() => {});
    setSessionId(newSession());
    setItems([]);
  }

  const tools = items.filter((i): i is ToolItem => i.kind === "tool");
  const running = tools.find((t) => t.result === undefined);

  return (
    <div className="procure">
      <section className="panel chat">
        <header className="panel-head">
          <h2>მარაგის შევსება</h2>
          <div className="panel-actions">
            {items.length > 0 && (
              <button type="button" className="btn ghost sm" onClick={reset} disabled={busy}>
                ახალი საუბარი
              </button>
            )}
          </div>
        </header>
        <div className="thread">
          {items.length === 0 && (
            <div className="start">
              <p className="label">დაწერე, რა გჭირდება. აგენტი შეამოწმებს მარაგს, შეადარებს მომწოდებლებს და შეკვეთას firewall-ს გადასცემს.</p>
              <ul className="suggestions">
                {SUGGESTIONS.map((q) => (
                  <li key={q}>
                    <button className="suggestion" onClick={() => send(q)}>
                      {q}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {items.map((it, i) => {
            if (it.kind === "user")
              return (
                <div key={i} className="msg msg-user">
                  <span className="msg-who">მედდა</span>
                  <p>{it.text}</p>
                </div>
              );
            if (it.kind === "agent")
              return (
                <div key={i} className="msg msg-agent">
                  <span className="msg-who">აგენტი</span>
                  <p>
                    <RichText text={it.text} />
                  </p>
                </div>
              );
            if (it.kind === "error")
              return (
                <p key={i} className="alert bad">
                  {it.text}
                </p>
              );
            // tool calls live in the inspector; the chat only shows the resulting order report
            const r = it.name === "request_payment" ? (it.result as { report?: Report | null; status?: string } | undefined) : undefined;
            return r?.report ? <OrderReport key={i} report={r.report} status={r.status} /> : null;
          })}
          {busy && (
            <p className="working">
              <span className="pulse" aria-hidden />
              {status || (running ? TOOL_KA[running.name] ?? running.name : "აგენტი იწყებს მუშაობას…")}
            </p>
          )}
          <div ref={endRef} />
        </div>
        <form
          className="composer"
          onSubmit={(e) => {
            e.preventDefault();
            void send(input);
          }}
        >
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="რა გჭირდება? მაგ.: რამდენი ხელთათმანი შევუკვეთოთ?"
            aria-label="შეტყობინება აგენტს"
          />
          <button className="btn primary" disabled={busy || !input.trim()}>
            გაგზავნა
          </button>
        </form>
      </section>

      <Inspector tools={tools} sessionId={sessionId} busy={busy} />
    </div>
  );
}

/* ---------- agent execution & policy firewall inspector ---------- */

function Inspector({ tools, sessionId, busy }: { tools: ToolItem[]; sessionId: string; busy: boolean }) {
  const [tab, setTab] = useState<"steps" | "offers" | "firewall">("steps");
  // latest search per item only; repeated searches for the same item replace the older table
  const searches = [
    ...new Map(
      tools
        .filter((t) => t.name === "search_suppliers" && t.result !== undefined && !isError(t.result))
        .map((t) => [(t.result as OffersResult).itemKey, t] as const),
    ).values(),
  ];
  const payments = tools.filter((t) => t.name === "request_payment" && t.result !== undefined && !isError(t.result));
  const blocked = payments.some((t) => (t.result as PaymentResult).decision === "block");

  const tabs = [
    { id: "steps" as const, label: "ნაბიჯები", count: tools.length },
    { id: "offers" as const, label: "მომწოდებლები", count: searches.length },
    { id: "firewall" as const, label: "Firewall", count: payments.length, alert: blocked },
  ];

  return (
    <section className="panel inspector" aria-label="აგენტის შესრულება და firewall">
      <header className="panel-head tabs-head">
        <div className="tabs" role="tablist">
          {tabs.map((t) => (
            <button key={t.id} role="tab" aria-selected={tab === t.id} className={tab === t.id ? "tab on" : "tab"} onClick={() => setTab(t.id)}>
              {t.label}
              {t.count > 0 && <span className={t.alert ? "tab-count bad mono" : "tab-count mono"}>{t.count}</span>}
            </button>
          ))}
        </div>
        <div className="panel-actions">
          {busy && <span className="badge info">მუშაობს</span>}
          <span className="mono muted small" title={sessionId}>
            {sessionId.slice(0, 8)}
          </span>
        </div>
      </header>
      <div className="inspector-body">
        {tab === "steps" &&
          (tools.length === 0 ? (
            <p className="empty">აგენტის ნაბიჯები აქ გამოჩნდება.</p>
          ) : (
            <ol className="steps-list">
              {tools.map((t) => (
                <StepRow key={t.id} t={t} />
              ))}
            </ol>
          ))}
        {tab === "offers" &&
          (searches.length === 0 ? (
            <p className="empty">აქ გამოჩნდება, რა ფასი შესთავაზა თითოეულმა მომწოდებელმა.</p>
          ) : (
            <div className="inspector-sections">
              {[...searches].reverse().map((t) => (
                <Offers key={t.id} result={t.result as OffersResult} />
              ))}
            </div>
          ))}
        {tab === "firewall" &&
          (payments.length === 0 ? (
            <p className="empty">აქ გამოჩნდება, რა გადაწყვიტა firewall-მა თითოეულ შეკვეთაზე.</p>
          ) : (
            <div className="inspector-sections">
              {[...payments].reverse().map((t) => (
                <Firewall key={t.id} result={t.result as PaymentResult} />
              ))}
            </div>
          ))}
      </div>
    </section>
  );
}

function isError(r: unknown) {
  return !!r && typeof r === "object" && "error" in (r as object);
}

/** One line per tool call; details (tool name, timing, JSON) only on demand. */
function StepRow({ t }: { t: ToolItem }) {
  const state = t.result === undefined ? "run" : isError(t.result) ? "bad" : "ok";
  const ms = t.endedAt ? t.endedAt - t.startedAt : null;
  return (
    <li className={`step-row s-${state}`}>
      <details>
        <summary>
          <span className="step-dot" aria-hidden />
          <span className="step-text">{TOOL_KA[t.name] ?? t.name}</span>
          {state === "bad" && <span className="t-bad small">შეცდომა</span>}
          <span className="mono muted small">{ms != null ? `${(ms / 1000).toFixed(1)} წმ` : "…"}</span>
        </summary>
        <div className="step-detail">
          <code className="mono">{t.name}</code>
          {isError(t.result) && <p className="alert bad mono">{String((t.result as { error: unknown }).error).slice(0, 300)}</p>}
          <pre className="mono">{JSON.stringify({ args: t.args, result: stripReport(t.result) }, null, 2).slice(0, 6000)}</pre>
        </div>
      </details>
    </li>
  );
}

const stripReport = (r: unknown) => (r && typeof r === "object" && "report" in r ? { ...(r as object), report: "(ნაჩვენებია ჩატში)" } : r);

type OffersResult = {
  itemKey: string;
  offers: Array<{
    supplierId: string;
    supplierName: string;
    sku: string;
    pricePerUnitGel: number;
    priceGel: number;
    stockPacks: number;
    nameKa?: string;
    needsColdChain: boolean;
    coldChainTransport: boolean;
    deliveryDays: number;
  }>;
};

function Offers({ result }: { result: OffersResult }) {
  if (!result.offers?.length) return <p className="muted">შეთავაზება ვერ მოიძებნა ({result.itemKey}).</p>;
  return (
    <div className="isection">
      <h3>{result.offers[0]?.nameKa ?? result.itemKey}</h3>
    <table className="table compact">
      <thead>
        <tr>
          <th>მომწოდებელი</th>
          <th>SKU</th>
          <th className="r">₾ / ერთ.</th>
          <th className="r">მარაგი</th>
          <th>2–8°C</th>
          <th className="r">დღე</th>
        </tr>
      </thead>
      <tbody>
        {result.offers.map((o, i) => (
          <tr key={o.sku}>
            <td>
              {SUPPLIER_KA[o.supplierId] ?? o.supplierName}
              {i === 0 && <span className="badge ok inline">იაფი</span>}
            </td>
            <td className="mono">{o.sku}</td>
            <td className="r mono">{o.pricePerUnitGel.toFixed(2)}</td>
            <td className="r mono">{o.stockPacks}</td>
            <td>{o.needsColdChain ? <span className={o.coldChainTransport ? "t-cold" : "t-bad"}>{o.coldChainTransport ? "მაცივარი" : "არ აქვს"}</span> : <span className="muted">—</span>}</td>
            <td className="r mono">{o.deliveryDays}</td>
          </tr>
        ))}
      </tbody>
    </table>
    </div>
  );
}

type PaymentResult = {
  orderId?: string;
  status?: string;
  decision?: "allow" | "escalate" | "block";
  reasons?: string[];
  escrowExplorer?: string | null;
  rail?: string;
  report?: Report | null;
};

/** The policy rules engine (services/policy/src/rules.ts), in evaluation order. */
const RULES: Array<{ id: string; label: string; re: RegExp; hitl?: boolean }> = [
  { id: "intent", label: "Intent Mandate: კლინიკის ხელმოწერა და ვადა", re: /Intent Mandate/ },
  { id: "cart", label: "Cart Mandate: მომწოდებლის ხელმოწერა, საფულე, ჯამები", re: /Cart Mandate|საფულე|რეგისტრირებული არ არის/ },
  { id: "supplier", label: "მომწოდებელი allowlist-შია, არ არის კარანტინში", re: /allowlist|კარანტინ/ },
  { id: "catalog", label: "კატეგორია, რეცეპტური წამლის აკრძალვა, ფასი", re: /უცნობი პროდუქტი|რეცეპტური|კატეგორია|ფასი კატალოგს/ },
  { id: "injection", label: "Prompt injection-ის სკანირება", re: /injection/i },
  { id: "budget", label: "თვის ბიუჯეტი", re: /ბიუჯეტი/ },
  { id: "hitl", label: "ავტოდადასტურების ლიმიტი, უჩვეულო რაოდენობა", re: /ავტომატური დადასტურების|ჩვეულ თვიურ/, hitl: true },
];

function Firewall({ result }: { result: PaymentResult }) {
  const reasons = (result.reasons ?? []).filter((r) => r !== "Within mandate" && r !== "mandate-ის ფარგლებშია");
  const d = result.decision ?? (result.status === "blocked" ? "block" : result.status === "awaiting_approval" ? "escalate" : "allow");
  const injection = reasons.some((r) => /injection/i.test(r));
  const verdict = {
    allow: { tone: "ok", text: result.status === "awaiting_payment" ? "დაშვებულია, ელოდება ბარათზე დაბლოკვას" : "დაშვებულია, თანხა escrow-ში ჩაიკეტა" },
    escalate: { tone: "warn", text: "ადამიანის დასტური სჭირდება" },
    block: { tone: "bad", text: injection ? "დაბლოკილია: prompt injection" : "დაბლოკილია" },
  }[d];

  const rows = RULES.map((rule) => {
    const hit = reasons.filter((r) => rule.re.test(r));
    const state = hit.length ? (d === "block" && !rule.hitl ? "bad" : "warn") : rule.hitl && d === "block" ? "skip" : "ok";
    return { rule, hit, state };
  });
  const problems = rows.filter((r) => r.state === "bad" || r.state === "warn");
  const passed = rows.filter((r) => r.state === "ok" || r.state === "skip");
  const unmatched = reasons.filter((r) => !RULES.some((rule) => rule.re.test(r)));

  return (
    <div className="isection firewall">
      <div className={`firewall-verdict v-${verdict.tone}`}>
        <div>
          <strong>{verdict.text}</strong>
          <span className="muted small">
            {result.report?.supplierName ?? ""}
            {result.report ? `, ${result.report.totalGel.toLocaleString("ka-GE")} ₾` : ""}
          </span>
        </div>
        {result.orderId && <span className="mono muted small">{result.orderId}</span>}
      </div>
      {injection && <p className="alert bad">მომწოდებლის ტექსტში აგენტისთვის მიწერილი ინსტრუქცია აღმოჩნდა. გადახდა შეჩერდა, მომწოდებელი კარანტინშია.</p>}
      {(problems.length > 0 || unmatched.length > 0) && (
        <ul className="rules">
          {problems.map(({ rule, hit, state }) => (
            <li key={rule.id} className={`rule r-${state}`}>
              <span className="rule-mark" aria-hidden />
              <span className="rule-label">{rule.label}</span>
              {hit.map((h) => (
                <span key={h} className="rule-reason">
                  {h}
                </span>
              ))}
            </li>
          ))}
          {unmatched.map((r) => (
            <li key={r} className={`rule r-${d === "block" ? "bad" : "warn"}`}>
              <span className="rule-mark" aria-hidden />
              <span className="rule-label mono">{r}</span>
            </li>
          ))}
        </ul>
      )}
      <details className="rules-ok">
        <summary>
          {passed.filter((p) => p.state === "ok").length} წესი გაიარა
        </summary>
        <ul className="rules">
          {passed.map(({ rule, state }) => (
            <li key={rule.id} className={`rule r-${state}`}>
              <span className="rule-mark" aria-hidden />
              <span className="rule-label">{rule.label}</span>
              {state === "skip" && <span className="rule-state">არ შემოწმდა</span>}
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}

/** Agent text: render **bold** and `code` lightly instead of raw markdown marks. */
function RichText({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith("**") && p.endsWith("**") ? (
          <strong key={i}>{p.slice(2, -2)}</strong>
        ) : p.startsWith("`") && p.endsWith("`") ? (
          <code key={i} className="mono">
            {p.slice(1, -1)}
          </code>
        ) : (
          <span key={i}>{p}</span>
        ),
      )}
    </>
  );
}
