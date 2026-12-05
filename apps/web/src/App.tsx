import { useState } from "react";
import { NurseChat } from "./components/NurseChat.tsx";
import { AdminPanel } from "./components/AdminPanel.tsx";
import { CourierSim } from "./components/CourierSim.tsx";

const TABS = [
  { id: "nurse", label: "მედდა", hint: "ჩატი + თარო" },
  { id: "admin", label: "ადმინისტრატორი", hint: "ბიუჯეტი, დადასტურება, აუდიტი" },
  { id: "courier", label: "კურიერი", hint: "მიწოდება + სენსორი" },
] as const;
type Tab = (typeof TABS)[number]["id"];

export function App() {
  const [tab, setTab] = useState<Tab>("nurse");
  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="logo">✚</span>
          <div>
            <strong>MediSupply</strong>
            <small>ColdChain · Solana Devnet escrow</small>
          </div>
        </div>
        <nav className="tabs">
          {TABS.map((t) => (
            <button key={t.id} className={tab === t.id ? "tab active" : "tab"} onClick={() => setTab(t.id)}>
              {t.label}
              <small>{t.hint}</small>
            </button>
          ))}
        </nav>
        <span className="pill devnet">Devnet · sandbox</span>
      </header>
      <main>
        {/* keep chat mounted so the conversation survives tab switches */}
        <div hidden={tab !== "nurse"}>
          <NurseChat />
        </div>
        {tab === "admin" && <AdminPanel />}
        {tab === "courier" && <CourierSim />}
      </main>
    </div>
  );
}
