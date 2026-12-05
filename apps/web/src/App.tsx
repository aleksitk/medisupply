import { useCallback, useState } from "react";
import { api, type Budget, type Order } from "./api.ts";
import { usePoll } from "./usePoll.ts";
import { NurseChat } from "./components/NurseChat.tsx";
import { Approvals, Orders, AuditLog } from "./components/AdminPanel.tsx";
import { CourierSim } from "./components/CourierSim.tsx";
import { Icons } from "./components/icons.tsx";

type Page = "chat" | "approvals" | "orders" | "delivery" | "audit";

const NAV: Array<{ id: Page; label: string; icon: keyof typeof Icons }> = [
  { id: "chat", label: "მარაგის შევსება", icon: "chat" },
  { id: "approvals", label: "დასადასტურებელი", icon: "approve" },
  { id: "orders", label: "შეკვეთები", icon: "orders" },
  { id: "delivery", label: "მიწოდების მიღება", icon: "delivery" },
  { id: "audit", label: "აუდიტი", icon: "audit" },
];

const TITLES: Record<Page, { title: string; lead: string }> = {
  chat: { title: "მარაგის შევსება", lead: "დაწერე, რა გჭირდება. დანარჩენს აგენტი გააკეთებს." },
  approvals: { title: "დასადასტურებელი", lead: "ლიმიტზე დიდი ან უჩვეულო შეკვეთები, და მიწოდებები, რომლებზეც ადამიანმა უნდა გადაწყვიტოს." },
  orders: { title: "შეკვეთები", lead: "მომწოდებელი თანხას შემოწმებული მიწოდების შემდეგ იღებს." },
  delivery: { title: "მიწოდების მიღება", lead: "დაადასტურე მიღება. სისტემა თვითონ გადაწყვეტს, გადაიხადოს თუ დააბრუნოს." },
  audit: { title: "აუდიტი", lead: "ყველა გადაწყვეტილება, შეუცვლელად ჩაწერილი." },
};

export function App() {
  const [page, setPage] = useState<Page>("chat");
  const [collapsed, setCollapsed] = useState(false);
  const loadBudget = useCallback(() => api.budget(), []);
  const loadOrders = useCallback(() => api.orders(), []);
  const [budget] = usePoll<Budget>(loadBudget, 8000);
  const [orders] = usePoll<Order[]>(loadOrders, 5000);
  const counts: Partial<Record<Page, number>> = {
    approvals: orders?.filter((o) => o.status === "awaiting_approval" || o.status === "disputed").length ?? 0,
    orders: orders?.filter((o) => o.status === "awaiting_payment").length ?? 0,
    delivery: orders?.filter((o) => o.status === "escrow_locked").length ?? 0,
  };
  const t = TITLES[page];

  return (
    <div className={collapsed ? "shell collapsed" : "shell"}>
      <aside className="sidebar">
        <div className="brand">
          <span className="mark" aria-hidden />
          <div className="hide-collapsed">
            <strong>MediSupply</strong>
            <span>ქირურგიული განყოფილება</span>
          </div>
        </div>
        <nav>
          {NAV.map((i) => {
            const Icon = Icons[i.icon];
            return (
              <button
                key={i.id}
                className={page === i.id ? "nav-item current" : "nav-item"}
                onClick={() => setPage(i.id)}
                title={collapsed ? i.label : undefined}
                aria-label={i.label}
              >
                <Icon />
                <span className="hide-collapsed">{i.label}</span>
                {!!counts[i.id] && <span className="count">{counts[i.id]}</span>}
              </button>
            );
          })}
        </nav>
        {budget && (
          <div className="side-budget hide-collapsed">
            <p>დარჩენილი ბიუჯეტი</p>
            <strong className="num">{budget.remainingBudgetGel.toLocaleString("ka-GE")} ₾</strong>
            <div className="bar">
              <div style={{ width: `${Math.max(0, (budget.remainingBudgetGel / budget.monthlyBudgetGel) * 100)}%` }} />
            </div>
            <span>{budget.monthlyBudgetGel.toLocaleString("ka-GE")} ₾-დან, Devnet</span>
          </div>
        )}
        <button className="collapse-btn" onClick={() => setCollapsed(!collapsed)} aria-label={collapsed ? "მენიუს გაშლა" : "მენიუს ჩაკეცვა"}>
          {collapsed ? <Icons.expand /> : <Icons.collapse />}
          <span className="hide-collapsed">ჩაკეცვა</span>
        </button>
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
