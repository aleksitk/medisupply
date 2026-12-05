import { useCallback, useRef, useState, useEffect } from "react";
import { api, streamChat, type AgentEvent, type ShelfItem } from "../api.ts";
import { usePoll } from "../usePoll.ts";

type Item =
  | { kind: "user"; text: string }
  | { kind: "agent"; text: string }
  | { kind: "error"; text: string }
  | { kind: "tool"; name: string; args: unknown; result?: unknown };

const TOOL_KA: Record<string, string> = {
  get_inventory: "თაროს მარაგის შემოწმება",
  forecast_demand: "საჭიროების პროგნოზი",
  search_suppliers: "მომწოდებლების ძებნა (MCP)",
  get_quote: "ხელმოწერილი კალათის მოთხოვნა",
  request_payment: "გადახდის მოთხოვნა → firewall",
  check_order: "შეკვეთის სტატუსი",
};

const QUICK = [
  "მომავალ თვეს 120 ოპერაციაა დაგეგმილი. რა უნდა შევუკვეთოთ?",
  "სტერილური ხელთათმანი გვჭირდება — იპოვე იაფი და შეუკვეთე.",
  "გლუკოზის რეაგენტი დაგვჭირდება, 2–8°C-ზე უნდა მოვიდეს.",
  "შეუკვეთე ამოქსიცილინი 20 შეფუთვა.",
];

const newSession = () => crypto.randomUUID();

export function NurseChat() {
  const [sessionId, setSessionId] = useState(newSession);
  const [items, setItems] = useState<Item[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [items]);

  const onEvent = useCallback((e: AgentEvent) => {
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
    }
  }

  async function reset() {
    await api.resetChat(sessionId).catch(() => {});
    setSessionId(newSession());
    setItems([]);
  }

  return (
    <div className="nurse-layout">
      <section className="card chat">
        <div className="card-head">
          <h2>შესყიდვების აგენტი</h2>
          <button className="ghost" onClick={reset} disabled={busy}>
            ახალი საუბარი
          </button>
        </div>
        <div className="messages">
          {items.length === 0 && (
            <div className="empty">
              <p>დაწერე, რა გჭირდება — აგენტი შეამოწმებს მარაგს, შეადარებს მომწოდებლებს და მანდატის ფარგლებში შეუკვეთავს.</p>
              <div className="chips">
                {QUICK.map((q) => (
                  <button key={q} className="chip" onClick={() => send(q)}>
                    {q}
                  </button>
                ))}
              </div>
            </div>
          )}
          {items.map((it, i) =>
            it.kind === "tool" ? (
              <ToolStep key={i} item={it} />
            ) : (
              <div key={i} className={`bubble ${it.kind}`}>
                {it.text}
              </div>
            ),
          )}
          {busy && <div className="typing">აგენტი მუშაობს…</div>}
          <div ref={endRef} />
        </div>
        <form
          className="composer"
          onSubmit={(e) => {
            e.preventDefault();
            void send(input);
          }}
        >
          <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="მაგ.: რამდენი ხელთათმანი გვჭირდება?" />
          <button className="primary" disabled={busy || !input.trim()}>
            გაგზავნა
          </button>
        </form>
      </section>
      <Shelf />
    </div>
  );
}

function ToolStep({ item }: { item: Extract<Item, { kind: "tool" }> }) {
  const result = item.result as Record<string, unknown> | undefined;
  const status = result && typeof result === "object" ? (result.status as string | undefined) : undefined;
  const failed = result && typeof result === "object" && "error" in result;
  return (
    <details className={`tool ${failed ? "fail" : ""}`}>
      <summary>
        <span className="tool-icon">{result === undefined ? "⏳" : failed ? "⚠️" : "✓"}</span>
        {TOOL_KA[item.name] ?? item.name}
        <code>{item.name}</code>
        {status && <span className={`badge s-${status}`}>{status}</span>}
        {typeof result?.escrowExplorer === "string" && (
          <a href={result.escrowExplorer} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
            Explorer ↗
          </a>
        )}
      </summary>
      <div className="tool-body">
        <div>
          <b>args</b>
          <pre>{JSON.stringify(item.args, null, 2)}</pre>
        </div>
        {result !== undefined && (
          <div>
            <b>result</b>
            <pre>{JSON.stringify(result, null, 2).slice(0, 4000)}</pre>
          </div>
        )}
      </div>
    </details>
  );
}

/** Smart-shelf simulation: taking items lowers the stock the agent sees. */
function Shelf() {
  const load = useCallback(() => api.shelf(), []);
  const [items, error, reload] = usePoll<ShelfItem[]>(load, 5000);

  async function take(itemKey: string, qty: number) {
    await api.take(itemKey, qty);
    reload();
  }

  return (
    <aside className="card shelf">
      <div className="card-head">
        <h2>ჭკვიანი თარო</h2>
        <span className="muted">სიმულაცია</span>
      </div>
      {error && <p className="error">{error}</p>}
      <ul>
        {items?.map((it) => (
          <li key={it.itemKey} className={it.daysLeft < 10 ? "low" : ""}>
            <div className="shelf-name">
              <span>{it.nameKa}</span>
              <small>
                {it.onHand} {it.unit} · ~{it.daysLeft} დღე
              </small>
            </div>
            <div className="meter">
              <div style={{ width: `${Math.min(100, (it.daysLeft / 30) * 100)}%` }} />
            </div>
            <div className="shelf-actions">
              <button onClick={() => take(it.itemKey, 1)} disabled={it.onHand === 0}>
                −1
              </button>
              <button onClick={() => take(it.itemKey, 10)} disabled={it.onHand === 0}>
                −10
              </button>
            </div>
          </li>
        ))}
      </ul>
    </aside>
  );
}
