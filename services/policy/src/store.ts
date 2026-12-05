import fs from "node:fs";
import type { CartMandate, DespatchAdvice, OrderStatus, PaymentRail } from "@medisupply/shared";
import type { Evaluation } from "./rules.ts";
import { runtimeFile } from "./paths.ts";

export type PolicyOrder = {
  id: string;
  status: OrderStatus;
  cart: CartMandate;
  justification: string;
  /** Agent-built, human-readable order explanation (checked against the signed cart; informational only) */
  report?: unknown;
  evaluation: Evaluation;
  amountTetri: number;
  escrowAccount: string | null;
  supplierOrderId: string | null;
  refundedTetri: number;
  releasedTetri: number;
  txs: { lock: string | null; settle: string | null };
  /** Which rail holds the money. Older orders have none → Solana. */
  rail?: PaymentRail;
  /** Supplier-signed despatch advice (waybill + lot/expiry per pack), received before delivery */
  asn?: DespatchAdvice | null;
  /** TBC E-Commerce pre-authorization (rail = tbc_sandbox) */
  tbc?: { payId: string; approvalUrl: string | null; status: string; mode: "sandbox" | "mock" } | null;
  approvedBy: string | null;
  createdAt: string;
  updatedAt: string;
};

type State = { orders: PolicyOrder[]; quarantined: string[] };

const FILE = runtimeFile("state.json");

/** Small JSON-file store: enough for a demo, survives restarts. */
export class Store {
  private state: State = fs.existsSync(FILE)
    ? (JSON.parse(fs.readFileSync(FILE, "utf8")) as State)
    : { orders: [], quarantined: [] };

  private save() {
    fs.writeFileSync(FILE, JSON.stringify(this.state, null, 2));
  }

  orders() {
    return [...this.state.orders].reverse();
  }

  get(id: string) {
    return this.state.orders.find((o) => o.id === id);
  }

  insert(order: PolicyOrder) {
    this.state.orders.push(order);
    this.save();
    return order;
  }

  update(id: string, patch: Partial<PolicyOrder>) {
    const order = this.get(id);
    if (!order) throw new Error(`Unknown order ${id}`);
    Object.assign(order, patch, { updatedAt: new Date().toISOString() });
    this.save();
    return order;
  }

  quarantined() {
    return new Set(this.state.quarantined);
  }

  quarantine(supplierId: string) {
    if (!this.state.quarantined.includes(supplierId)) this.state.quarantined.push(supplierId);
    this.save();
  }

  /** Money committed this calendar month (locked or paid out, minus refunds). */
  spentThisMonthTetri(now = new Date()) {
    const month = now.toISOString().slice(0, 7);
    const committed: OrderStatus[] = ["awaiting_payment", "escrow_locked", "delivered", "released", "disputed", "refunded"];
    return this.state.orders
      .filter((o) => o.createdAt.startsWith(month) && committed.includes(o.status))
      .reduce((sum, o) => sum + o.amountTetri - o.refundedTetri, 0);
  }
}
