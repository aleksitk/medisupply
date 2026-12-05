import { useCallback, useEffect, useRef, useState } from "react";
import { api, streamChat, type AgentEvent, type ShelfItem } from "../api.ts";
import { usePoll } from "../usePoll.ts";
import { OrderReport, type Report } from "./OrderReport.tsx";

type Item =
  | { kind: "user"; text: string }
  | { kind: "agent"; text: string }
  | { kind: "error"; text: string }
  | { kind: "tool"; name: string; args: unknown; result?: unknown };

/** What each tool call means, in the nurse's words */
const TOOL_KA: Record<string, string> = {
  get_inventory: "შეამოწმა თაროზე არსებული მარაგი",
  forecast_demand: "დაითვალა მომავალი თვის საჭიროება",
  search_suppliers: "მოიძია ფასები მომწოდებლებთან",
  get_quote: "მიიღო მომწოდებლის ხელმოწერილი შეთავაზება",
  request_payment: "გადაუგზავნა შეკვეთა firewall-ს",
  check_order: "შეამოწმა შეკვეთის სტატუსი",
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

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [items]);

  const onEvent = useCallback((e: AgentEvent) => {
    if (e.type === "status") return setStatus(e.text);
    if (e.type === "tool_call") setStatus("");
    setItems((prev) => {
      if (e.type === "tool_call") return [...prev, { kind: "tool", name: e.name, args: e.args }];
      if (e.type === "tool_result") {
        const next = [...prev];
        for (let i = next.length - 1; i >= 0; i--) {
          const it = next[i]!;
          if (it.kind === "tool" && it.name === e.name && it.result === undefined) {
            next[i] = { ...it, result: e.result };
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

  return (
    <div className="chat-layout">
      <section className="chat">
        <div className="thread">
          {items.length === 0 && (
            <div className="start">
              <p>მაგალითად:</p>
              <ul>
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
          {groupSteps(items).map((g, i) =>
            g.kind === "steps" ? (
              <Steps key={i} steps={g.steps} running={busy && i === groupSteps(items).length - 1} />
            ) : g.item.kind === "user" ? (
              <p key={i} className="msg-user">
                {g.item.text}
              </p>
            ) : g.item.kind === "error" ? (
              <p key={i} className="notice bad">
                {g.item.text}
              </p>
            ) : (
              <div key={i} className="msg-agent">
                {g.item.kind === "agent" && <RichText text={g.item.text} />}
              </div>
            ),
          )}
          {busy && (status || items[items.length - 1]?.kind === "user") && <p className="thinking">{status || "აგენტი იწყებს მუშაობას…"}</p>}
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
          {items.length > 0 && (
            <button type="button" className="btn ghost" onClick={reset} disabled={busy}>
              ახალი საუბარი
            </button>
          )}
        </form>
      </section>
      <Shelf />
    </div>
  );
}

type ToolItem = Extract<Item, { kind: "tool" }>;
type Group = { kind: "steps"; steps: ToolItem[] } | { kind: "item"; item: Item };

/** Consecutive tool calls are shown as one activity list. */
function groupSteps(items: Item[]): Group[] {
  const out: Group[] = [];
  for (const it of items) {
    const last = out[out.length - 1];
    if (it.kind === "tool") {
      if (last?.kind === "steps") last.steps.push(it);
      else out.push({ kind: "steps", steps: [it] });
    } else out.push({ kind: "item", item: it });
  }
  return out;
}

function Steps({ steps, running }: { steps: ToolItem[]; running: boolean }) {
  const reports = steps
    .filter((s) => s.name === "request_payment")
    .map((s) => s.result as { report?: Report | null; status?: string } | undefined)
    .filter((r): r is { report: Report; status?: string } => !!r?.report);
  return (
    <div className="activity">
      <ol>
        {steps.map((s, i) => {
          const r = s.result as Record<string, unknown> | undefined;
          const failed = !!r && typeof r === "object" && "error" in r;
          const state = r === undefined ? "run" : failed ? "fail" : "ok";
          return (
            <li key={i} className={`act act-${state}`}>
              <details>
                <summary>
                  {TOOL_KA[s.name] ?? s.name}
                  {stepNote(s)}
                </summary>
                <pre>{JSON.stringify({ args: s.args, result: s.result }, null, 2).slice(0, 5000)}</pre>
              </details>
            </li>
          );
        })}
        {running && <li className="act act-run">მუშაობს…</li>}
      </ol>
      {reports.map((r, i) => (
        <OrderReport key={i} report={r.report} status={r.status} />
      ))}
    </div>
  );
}

/** A few words after the step title, so the list reads without opening anything. */
function stepNote(s: ToolItem) {
  const a = s.args as Record<string, unknown>;
  const r = s.result as Record<string, unknown> | undefined;
  if (r && "error" in r) return <span className="note bad"> შეცდომა: {String(r.error).slice(0, 120)}</span>;
  if (s.name === "search_suppliers" && a?.itemKey) return <span className="note"> ({String(a.itemKey)})</span>;
  if (s.name === "request_payment" && r?.status) {
    const map: Record<string, string> = {
      escrow_locked: r.rail === "tbc_sandbox" ? "თანხა დაბლოკილია TBC ბარათზე" : "თანხა დაცულია Solana-ზე",
      awaiting_payment: "ადმინისტრატორმა ბარათით უნდა დაადასტუროს (TBC)",
      awaiting_approval: "ადმინისტრატორის დასტური სჭირდება",
      blocked: "დაიბლოკა",
    };
    const tone = r.status === "blocked" ? "bad" : r.status === "awaiting_approval" || r.status === "awaiting_payment" ? "warn" : "good";
    return (
      <span className={`note ${tone}`}>
        {" "}
        {map[String(r.status)] ?? String(r.status)}
        {r.status === "blocked" && Array.isArray(r.reasons) && `: ${String(r.reasons[0] ?? "")}`}
      </span>
    );
  }
  return null;
}

/** Smart-shelf simulation: taking items lowers the stock the agent sees. */
function Shelf() {
  const load = useCallback(() => api.shelf(), []);
  const [items, error, reload] = usePoll<ShelfItem[]>(load, 5000);
  const [showAll, setShowAll] = useState(false);

  async function take(itemKey: string, qty: number) {
    await api.take(itemKey, qty);
    reload();
  }

  const sorted = [...(items ?? [])].sort((a, b) => a.daysLeft - b.daysLeft);
  const lowCount = sorted.filter((i) => i.daysLeft < 15).length;
  const visible = showAll ? sorted : sorted.filter((i) => i.daysLeft < 15);

  return (
    <aside className="shelf">
      <h2>თაროზე</h2>
      <p className="muted">{lowCount > 0 ? `${lowCount} მასალა მალე გათავდება` : "მარაგი საკმარისია"}</p>
      {error && <p className="notice bad">მარაგი ვერ ჩაიტვირთა.</p>}
      <ul>
        {visible.map((it) => {
          const low = it.daysLeft < 10;
          return (
            <li key={it.itemKey} className={low ? "low" : it.daysLeft < 15 ? "mid" : ""}>
              <div className="shelf-row">
                <span className="name">{it.nameKa}</span>
                <span className="days num">{it.daysLeft} დღე</span>
              </div>
              <div className="meter" aria-hidden>
                <div style={{ width: `${Math.min(100, (it.daysLeft / 30) * 100)}%` }} />
              </div>
              <div className="shelf-row">
                <span className="muted num">
                  {it.onHand} {UNIT[it.unit] ?? it.unit}
                </span>
                <span className="take">
                  <button onClick={() => take(it.itemKey, 1)} disabled={it.onHand === 0} aria-label={`აიღე 1 ${it.nameKa}`}>
                    −1
                  </button>
                  <button onClick={() => take(it.itemKey, 10)} disabled={it.onHand === 0} aria-label={`აიღე 10 ${it.nameKa}`}>
                    −10
                  </button>
                </span>
              </div>
            </li>
          );
        })}
      </ul>
      {sorted.length > lowCount && (
        <button className="link-btn" onClick={() => setShowAll(!showAll)}>
          {showAll ? "მხოლოდ მთავრდება" : `ყველას ნახვა (${sorted.length})`}
        </button>
      )}
    </aside>
  );
}

/** Agent text: render **bold** and `code` lightly instead of showing raw markdown marks. */
function RichText({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith("**") && p.endsWith("**") ? (
          <strong key={i}>{p.slice(2, -2)}</strong>
        ) : p.startsWith("`") && p.endsWith("`") ? (
          <span key={i}>{p.slice(1, -1)}</span>
        ) : (
          <span key={i}>{p}</span>
        ),
      )}
    </>
  );
}

const UNIT: Record<string, string> = { pair: "წყვილი", piece: "ცალი", pack: "შეფუთვა", liter: "ლიტრი", kit: "ნაკრები" };
