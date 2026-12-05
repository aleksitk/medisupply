import { useCallback, useState } from "react";
import { api, type Budget, type Order } from "./api.ts";
import { usePoll } from "./usePoll.ts";
import { NurseChat } from "./components/NurseChat.tsx";
import { Approvals, Orders, AuditLog } from "./components/AdminPanel.tsx";
import { CourierSim } from "./components/CourierSim.tsx";

type Page = "chat" | "approvals" | "orders" | "delivery" | "audit";

const NAV: Array<{ group: string; items: Array<{ id: Page; label: string }> }> = [
  { group: "მედდა", items: [{ id: "chat", label: "მარაგის შევსება" }] },
  {
    group: "ადმინისტრატორი",
    items: [
      { id: "approvals", label: "დასადასტურებელი" },
      { id: "orders", label: "შეკვეთები და გადახდები" },
      { id: "audit", label: "აუდიტის ჟურნალი" },
    ],
  },
  { group: "მიღება", items: [{ id: "delivery", label: "მიწოდების მიღება" }] },
];

const TITLES: Record<Page, { title: string; lead: string }> = {
  chat: { title: "მარაგის შევსება", lead: "უთხარი აგენტს, რა გჭირდება. ის დაითვლის რაოდენობას, შეადარებს მომწოდებლებს და შეუკვეთავს ბიუჯეტის ფარგლებში." },
  approvals: { title: "დასადასტურებელი შეკვეთები", lead: "ეს შეკვეთები ავტომატური ლიმიტს აჭარბებს ან უჩვეულოა. დადასტურების შემდეგ თანხა დაცულ ანგარიშზე (escrow) იკეტება." },
  orders: { title: "შეკვეთები და გადახდები", lead: "მომწოდებელი თანხას მხოლოდ შემოწმებული მიწოდების შემდეგ იღებს. სხვა შემთხვევაში თანხა კლინიკას უბრუნდება." },
  delivery: { title: "მიწოდების მიღება", lead: "აირჩიე შეკვეთა, დაურთე მიღების ფოტო და ტრანსპორტის ტემპერატურის ჩანაწერი. სისტემა თვითონ გადაწყვეტს, გადაიხადოს თუ დააბრუნოს." },
  audit: { title: "აუდიტის ჟურნალი", lead: "ყველა გადაწყვეტილება ჯაჭვურად არის ჩაწერილი. ერთი ჩანაწერის შეცვლაც კი შემოწმებისას გამოჩნდება." },
};

export function App() {
  const [page, setPage] = useState<Page>("chat");
  const loadBudget = useCallback(() => api.budget(), []);
  const loadOrders = useCallback(() => api.orders(), []);
  const [budget] = usePoll<Budget>(loadBudget, 8000);
  const [orders] = usePoll<Order[]>(loadOrders, 5000);
  const counts: Partial<Record<Page, number>> = {
    approvals: orders?.filter((o) => o.status === "awaiting_approval").length ?? 0,
    delivery: orders?.filter((o) => o.status === "escrow_locked").length ?? 0,
  };
  const t = TITLES[page];

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="mark" aria-hidden />
          <div>
            <strong>MediSupply</strong>
            <span>ქირურგიული განყოფილება</span>
          </div>
        </div>
        <nav>
          {NAV.map((g) => (
            <div key={g.group} className="nav-group">
              <p>{g.group}</p>
              {g.items.map((i) => (
                <button key={i.id} className={page === i.id ? "nav-item current" : "nav-item"} onClick={() => setPage(i.id)}>
                  {i.label}
                  {!!counts[i.id] && <span className="count">{counts[i.id]}</span>}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <div className="side-budget">
          <p>დარჩენილი ბიუჯეტი</p>
          <strong className="num">{budget ? `${budget.remainingBudgetGel.toLocaleString("ka-GE")} ₾` : "—"}</strong>
          {budget && (
            <>
              <div className="bar">
                <div style={{ width: `${Math.max(0, (budget.remainingBudgetGel / budget.monthlyBudgetGel) * 100)}%` }} />
              </div>
              <span>
                თვის ლიმიტი {budget.monthlyBudgetGel.toLocaleString("ka-GE")} ₾
              </span>
            </>
          )}
          <span className="network">Solana Devnet, სატესტო თანხა</span>
        </div>
      </aside>

      <main className="content">
        <header className="page-head">
          <h1>{t.title}</h1>
          <p>{t.lead}</p>
        </header>
        <div hidden={page !== "chat"}>
          <NurseChat />
        </div>
        {page === "approvals" && <Approvals />}
        {page === "orders" && <Orders budget={budget} />}
        {page === "audit" && <AuditLog />}
        {page === "delivery" && <CourierSim />}
      </main>
    </div>
  );
}
