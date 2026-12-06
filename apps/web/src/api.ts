export type OrderStatus =
  | "draft" | "blocked" | "awaiting_approval" | "approved" | "awaiting_payment" | "escrow_locked"
  | "delivered" | "released" | "disputed" | "refunded" | "cancelled";

export type Order = {
  id: string;
  status: OrderStatus;
  amountTetri: number;
  releasedTetri: number;
  refundedTetri: number;
  justification: string;
  report?: import("./components/OrderReport.tsx").Report | null;
  approvedBy: string | null;
  createdAt: string;
  cart: {
    body: {
      supplierId: string;
      requiresColdChain: boolean;
      lines: Array<{ sku: string; quantityPacks: number; unitPriceTetri: number; lineTotalTetri: number }>;
    };
  };
  evaluation: { decision: "allow" | "escalate" | "block"; reasons: string[] };
  explorer: { lock: string | null; settle: string | null };
  rail: Rail;
  payout?: Payout | null;
  asn?: Asn | null;
  tbc?: { payId: string; approvalUrl: string | null; status: string; mode: "sandbox" | "mock" } | null;
};

export type ShippedPack = { sku: string; gtin: string; lot: string; expiry: string; serial: string };
export type Asn = { body: { id: string; waybillNumber: string; shippedAt: string; packs: ShippedPack[] } };
export type Receiving = {
  waybillNumber: string | null;
  lines: Array<{ sku: string; expectedPacks: number; declaredPacks: number | null; scannedPacks: number; acceptedPacks: number; shortExpiryPacks: number; notOnWaybillPacks: number }>;
  unexpected: Array<{ gtin: string; code: string }>;
  problems: string[];
  notes: string[];
};
export type Scenario = "complete" | "missing" | "short_expiry" | "wrong_item";

export type Rail = "solana_escrow" | "tbc_sandbox";
export type RailMode = "auto" | Rail;
export type Payout = { method: "solana" | "bank"; provider: string; asset: string; settlesTo: string };
export type Settings = { railMode: RailMode; tbcMode: "sandbox" | "mock"; payouts: Record<string, Payout> };

export type AuditEntry = {
  seq: number;
  timestamp: string;
  actor: string;
  action: string;
  orderId: string | null;
  decision: "allow" | "block" | "escalate" | "info";
  reason: string;
  solanaTx: string | null;
  hash: string;
};

export type Budget = {
  monthlyBudgetGel: number;
  spentThisMonthGel: number;
  remainingBudgetGel: number;
  onChainAllowanceGel: number;
};

export type ShelfItem = { itemKey: string; nameKa: string; unit: string; onHand: number; perMonthAverage: number; daysLeft: number };

export type AgentEvent =
  | { type: "tool_call"; name: string; args: unknown }
  | { type: "tool_result"; name: string; result: unknown }
  | { type: "message"; text: string }
  | { type: "status"; text: string }
  | { type: "error"; text: string }
  | { type: "done" };

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((body as { error?: string }).error ?? `${res.status} ${res.statusText}`);
  return body as T;
}

const post = <T,>(url: string, data: unknown) =>
  request<T>(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data) });

export const api = {
  budget: () => request<Budget>("/api/policy/budget"),
  orders: () => request<Order[]>("/api/policy/orders"),
  order: (id: string) => request<Order & { audit: AuditEntry[] }>(`/api/policy/orders/${id}`),
  evidence: (id: string) => request<Evidence>(`/api/policy/orders/${id}/evidence`),
  settle: (id: string, releaseTetri: number, refundTetri: number, reason: string) =>
    post<Order>(`/api/policy/orders/${id}/settle`, { releaseTetri, refundTetri, reason, approver: "clinic-admin" }),
  decide: (id: string, approve: boolean) => post<Order>(`/api/policy/approvals/${id}`, { approve, approver: "clinic-admin" }),
  audit: () => request<AuditEntry[]>("/api/policy/audit"),
  verifyAudit: () => request<{ valid: boolean; brokenAt: number | null }>("/api/policy/audit/verify"),
  settings: () => request<Settings>("/api/policy/settings"),
  setRailMode: (railMode: RailMode) => post<Settings>("/api/policy/settings", { railMode }),
  shelf: () => request<ShelfItem[]>("/api/agent/inventory"),
  take: (itemKey: string, qty: number) => post<{ onHand: number }>(`/api/agent/inventory/${itemKey}/take`, { qty }),
  resetChat: (sessionId: string) => post("/api/agent/chat/reset", { sessionId }),
  dispatch: (orderId: string, scenario: Scenario) => post<{ advice: Asn; physical: string[] }>("/api/courier/dispatch", { orderId, scenario }),
  deliver: (orderId: string, sensorProfile: string, photo: { base64: string; mimeType: string } | null, scans: string[]) =>
    post<DeliveryResult>("/api/courier/deliveries", { orderId, sensorProfile, photo, scans }),
};

export type Evidence = {
  sensorLog: { readings: Array<{ body: { timestamp: string; temperatureC: number } }> } | null;
  coldChain: ColdChain | null;
  vision: unknown;
  settlement: Settlement;
  evidenceHash: string;
};
export type ColdChain = {
  readings: number;
  signaturesValid: boolean;
  breachMinutes: number;
  maxTemperatureC: number | null;
  minTemperatureC: number | null;
  range: { minC: number; maxC: number; okMinutes: number; reviewMinutes: number; hardMinC: number; hardMaxC: number };
  zone: "ok" | "review" | "reject" | "invalid";
  problems: string[];
  notes: string[];
};
export type Settlement = { hold: boolean; releaseTetri: number; refundTetri: number; reasons: string[] };
export type DeliveryResult = Order & { settlement: Settlement; coldChain: ColdChain | null; vision: unknown; receiving: Receiving | null };

/** Display-only GS1 helpers (the policy service does the authoritative parsing). */
export function gs1Gtin(code: string): string | null {
  const c = code.trim().replace(/^\]d2/, "");
  return c.match(/\(01\)(\d{14})/)?.[1] ?? c.match(/^01(\d{14})/)?.[1] ?? null;
}
export function gs1Serial(code: string): string | null {
  return code.match(/\(21\)([^(]+)/)?.[1] ?? null;
}
export const encodePack = (p: ShippedPack) =>
  `(01)${p.gtin}(17)${p.expiry.slice(2, 4)}${p.expiry.slice(5, 7)}${p.expiry.slice(8, 10)}(10)${p.lot}(21)${p.serial}`;

/** POST /chat answers with Server-Sent Events; read them as they arrive. */
export async function streamChat(sessionId: string, message: string, onEvent: (e: AgentEvent) => void) {
  const res = await fetch("/api/agent/chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ sessionId, message }),
  });
  if (!res.ok || !res.body) throw new Error(`აგენტის სერვერი არ პასუხობს (${res.status})`);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buffer.indexOf("\n\n")) >= 0) {
      const chunk = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      if (chunk.startsWith("data: ")) onEvent(JSON.parse(chunk.slice(6)) as AgentEvent);
    }
  }
}

export const gel = (tetri: number) => `${(tetri / 100).toLocaleString("ka-GE", { maximumFractionDigits: 2 })} ₾`;

export const STATUS_KA: Record<OrderStatus, string> = {
  draft: "მონახაზი",
  blocked: "დაბლოკილი",
  awaiting_approval: "ელოდება დადასტურებას",
  approved: "დადასტურებული",
  awaiting_payment: "ელოდება ბარათით დადასტურებას",
  escrow_locked: "ესქროუში ჩაკეტილი",
  delivered: "მიწოდებული",
  released: "გადახდილი მომწოდებელზე",
  disputed: "შეჩერებული (დავა)",
  refunded: "დაბრუნებული",
  cancelled: "გაუქმებული",
};

export const SUPPLIER_KA: Record<string, string> = {
  "supplier-a": "MedLine Georgia",
  "supplier-b": "BioLab Supply",
  "supplier-c": "QuickMed",
};

/** Product name for a SKU, from the order's deterministic report (falls back to the SKU itself). */
export function productName(order: Pick<Order, "report"> | null | undefined, sku: string): string {
  return order?.report?.lines.find((l) => l.sku === sku)?.nameKa ?? sku;
}

/** Short human title for an order: its products, not its id. */
export function orderTitle(order: Order): string {
  const names = order.cart.body.lines.map((l) => productName(order, l.sku));
  return names.length > 2 ? `${names.slice(0, 2).join(", ")} და კიდევ ${names.length - 2}` : names.join(", ");
}

/** Replace SKUs inside server reason texts with product names. */
export function withNames(order: Pick<Order, "report"> | null | undefined, text: string): string {
  let out = text;
  for (const l of order?.report?.lines ?? []) out = out.split(l.sku).join(l.nameKa);
  return out;
}
