import { useCallback, useState } from "react";
import { api, type Budget, type Order, type ShelfItem } from "./api.ts";
import { usePoll } from "./usePoll.ts";
import { NurseChat } from "./components/NurseChat.tsx";
import { CommandCenter } from "./components/AdminPanel.tsx";
import { CourierSim } from "./components/CourierSim.tsx";
import { Shelf, WATCH_DAYS } from "./components/Shelf.tsx";
import { Icons } from "./components/icons.tsx";

type Page = "procure" | "shelf" | "delivery" | "control";

const NAV: Array<{ id: Page; label: string; icon: keyof typeof Icons }> = [
  { id: "procure", label: "შესყიდვა", icon: "chat" },
  { id: "shelf", label: "თარო", icon: "shelf" },
  { id: "delivery", label: "მიწოდება", icon: "delivery" },
  { id: "control", label: "მართვა და აუდიტი", icon: "approve" },
];

export function App() {
  const [page, setPage] = useState<Page>("procure");
  const loadBudget = useCallback(() => api.budget(), []);
  const loadOrders = useCallback(() => api.orders(), []);
  const [budget] = usePoll<Budget>(loadBudget, 8000);
  const [orders] = usePoll<Order[]>(loadOrders, 5000);
  const loadShelf = useCallback(() => api.shelf(), []);
  const [shelf] = usePoll<ShelfItem[]>(loadShelf, 10000);
  const counts: Partial<Record<Page, number>> = {
    control: orders?.filter((o) => o.status === "awaiting_approval" || o.status === "disputed" || o.status === "awaiting_payment").length ?? 0,
    delivery: orders?.filter((o) => o.status === "escrow_locked").length ?? 0,
    shelf: shelf?.filter((i) => i.daysLeft < WATCH_DAYS).length ?? 0,
  };

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden />
          <span className="brand-name">MediSupply</span>
          <span className="brand-unit">ქირურგიული განყოფილება</span>
        </div>
        <nav className="nav" aria-label="ეკრანები">
          {NAV.map((n) => {
            const Icon = Icons[n.icon];
            return (
              <button key={n.id} className={page === n.id ? "nav-tab on" : "nav-tab"} aria-current={page === n.id ? "page" : undefined} aria-label={n.label} onClick={() => setPage(n.id)}>
                <Icon />
                <span>{n.label}</span>
                {!!counts[n.id] && <span className="nav-count mono">{counts[n.id]}</span>}
              </button>
            );
          })}
        </nav>
        <div className="topbar-meta">
          {budget && (
            <span className="meta-budget" title="დარჩენილი თვის ბიუჯეტი">
              <span className="meta-label">ბიუჯეტი</span>
              <span className="mono">
                {budget.remainingBudgetGel.toLocaleString("ka-GE")} / {budget.monthlyBudgetGel.toLocaleString("ka-GE")} ₾
              </span>
            </span>
          )}
          <span className="badge neutral mono">Solana Devnet</span>
        </div>
      </header>

      <main className="main">
        <div hidden={page !== "procure"} className="screen">
          <NurseChat />
        </div>
        {page === "control" && (
          <div className="screen">
            <CommandCenter budget={budget} />
          </div>
        )}
        {page === "shelf" && (
          <div className="screen">
            <Shelf />
          </div>
        )}
        {page === "delivery" && (
          <div className="screen">
            <div className="page">
              <div className="screen-head">
                <div>
                  <h1>მიწოდება</h1>
                  <p className="muted">ზედნადები, ყუთების სკანირება და ტემპერატურა გზაში. სისტემა თვითონ წყვეტს, გადაიხადოს თუ დააბრუნოს.</p>
                </div>
              </div>
              <CourierSim />
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
