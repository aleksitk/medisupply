/**
 * TBC E-Commerce (tpay) as a fiat escrow rail.
 *
 *   lock    = create payment with preAuth: true → the amount is BLOCKED on the clinic's card, not captured
 *   release = POST /payments/{payId}/completion with the amount to capture (the rest returns to the card automatically)
 *   refund  = POST /payments/{payId}/cancel (full return of the block)
 *   status  = GET /payments/{payId}; the bank also POSTs { PaymentId } to our callbackUrl on final statuses
 *
 * Docs: https://developers.tbcbank.ge/docs/checkout-overview
 *
 * Real sandbox is used when TBC_SANDBOX_API_KEY, TBC_CLIENT_ID and TBC_CLIENT_SECRET are set.
 * Otherwise a MOCK with the same interface is used — it serves its own checkout page and fires the same callback.
 */
import fs from "node:fs";
import { randomUUID } from "node:crypto";
import { runtimeFile } from "./paths.ts";

/** TBC statuses we care about (subset of the bank's classification). */
export type TbcStatus =
  | "Created" // payment page created, card holder has not paid yet
  | "WaitingConfirm" // pre-authorized: amount blocked on the card
  | "Succeeded" // captured
  | "PartialReturned" // completed with a smaller amount; difference returned
  | "Returned" // cancelled / refunded in full
  | "Failed"
  | "Expired";

export type TbcPayment = { payId: string; status: TbcStatus; approvalUrl: string | null; amountGel: number };

export interface TbcClient {
  readonly mode: "sandbox" | "mock";
  createPreAuth(input: { orderId: string; amountGel: number; description: string; callbackUrl: string; returnUrl: string }): Promise<TbcPayment>;
  getPayment(payId: string): Promise<TbcPayment>;
  /** Capture `amountGel` of the block; the remainder goes back to the card. */
  complete(payId: string, amountGel: number): Promise<TbcPayment>;
  /** Release the whole block back to the card. */
  cancel(payId: string): Promise<TbcPayment>;
}

/* ---------------------------------------------------------------- real sandbox */

class SandboxTbc implements TbcClient {
  readonly mode = "sandbox" as const;
  private token: { value: string; expiresAt: number } | null = null;

  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string,
    private readonly clientId: string,
    private readonly clientSecret: string,
  ) {}

  private async accessToken() {
    if (this.token && this.token.expiresAt > Date.now() + 60_000) return this.token.value;
    const res = await fetch(`${this.baseUrl}/v1/tpay/access-token`, {
      method: "POST",
      headers: { apikey: this.apiKey, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: this.clientId, client_secret: this.clientSecret }),
    });
    const body = (await res.json()) as { access_token?: string; expires_in?: number; detail?: string };
    if (!res.ok || !body.access_token) throw new Error(`TBC access-token failed: ${body.detail ?? res.status}`);
    this.token = { value: body.access_token, expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000 };
    return this.token.value;
  }

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${this.baseUrl}/v1/tpay${path}`, {
      method,
      headers: { apikey: this.apiKey, Authorization: `Bearer ${await this.accessToken()}`, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = (await res.json().catch(() => ({}))) as T & { detail?: string; developerMessage?: string };
    if (!res.ok) throw new Error(`TBC ${method} ${path} → ${res.status}: ${json.detail ?? json.developerMessage ?? "error"}`);
    return json;
  }

  private static toPayment(p: { payId: string; status: string; amount?: number; links?: Array<{ rel: string; uri: string }> | null }): TbcPayment {
    return {
      payId: p.payId,
      status: p.status as TbcStatus,
      amountGel: p.amount ?? 0,
      approvalUrl: p.links?.find((l) => l.rel === "approval_url")?.uri ?? null,
    };
  }

  async createPreAuth(i: { orderId: string; amountGel: number; description: string; callbackUrl: string; returnUrl: string }) {
    const p = await this.call<Parameters<typeof SandboxTbc.toPayment>[0]>("POST", "/payments", {
      amount: { currency: "GEL", total: i.amountGel },
      returnurl: i.returnUrl,
      callbackUrl: i.callbackUrl,
      preAuth: true,
      language: "KA",
      merchantPaymentId: i.orderId,
      description: i.description.slice(0, 30),
      expirationMinutes: 12,
    });
    return SandboxTbc.toPayment(p);
  }

  async getPayment(payId: string) {
    return SandboxTbc.toPayment(await this.call("GET", `/payments/${payId}`));
  }

  async complete(payId: string, amountGel: number) {
    await this.call("POST", `/payments/${payId}/completion`, { amount: amountGel });
    return this.getPayment(payId);
  }

  async cancel(payId: string) {
    await this.call("POST", `/payments/${payId}/cancel`, {});
    return this.getPayment(payId);
  }
}

/* ---------------------------------------------------------------- mock (same contract) */

type MockRecord = TbcPayment & { orderId: string; description: string; callbackUrl: string; returnUrl: string; capturedGel: number };

/** Behaves like the bank: Created → (card holder approves on the checkout page) → WaitingConfirm → Succeeded / PartialReturned / Returned. */
export class MockTbc implements TbcClient {
  readonly mode = "mock" as const;
  private readonly file = runtimeFile("tbc-mock.json");
  private payments: Record<string, MockRecord> = fs.existsSync(this.file) ? JSON.parse(fs.readFileSync(this.file, "utf8")) : {};

  constructor(private readonly publicBaseUrl: string) {}

  private save() {
    fs.writeFileSync(this.file, JSON.stringify(this.payments, null, 2));
  }

  private get(payId: string) {
    const p = this.payments[payId];
    if (!p) throw new Error(`TBC mock: unknown payment ${payId}`);
    return p;
  }

  record(payId: string) {
    return this.payments[payId];
  }

  async createPreAuth(i: { orderId: string; amountGel: number; description: string; callbackUrl: string; returnUrl: string }) {
    const payId = `tpay-mock-${randomUUID().slice(0, 10)}`;
    this.payments[payId] = {
      payId,
      status: "Created",
      amountGel: i.amountGel,
      approvalUrl: `${this.publicBaseUrl}/tbc-mock/checkout/${payId}`,
      orderId: i.orderId,
      description: i.description,
      callbackUrl: i.callbackUrl,
      returnUrl: i.returnUrl,
      capturedGel: 0,
    };
    this.save();
    return this.strip(this.payments[payId]!);
  }

  /** Called by the mock checkout page when the card holder confirms. */
  async authorize(payId: string, approve: boolean) {
    const p = this.get(payId);
    if (p.status !== "Created") return this.strip(p);
    p.status = approve ? "WaitingConfirm" : "Failed";
    this.save();
    // like the bank: notify the merchant, who then re-reads the status
    await fetch(p.callbackUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ PaymentId: payId }) }).catch(
      () => undefined,
    );
    return this.strip(p);
  }

  async getPayment(payId: string) {
    return this.strip(this.get(payId));
  }

  async complete(payId: string, amountGel: number) {
    const p = this.get(payId);
    if (p.status !== "WaitingConfirm") throw new Error(`TBC mock: cannot complete payment in status ${p.status}`);
    if (amountGel > p.amountGel) throw new Error("TBC mock: completion amount exceeds the blocked amount");
    p.capturedGel = amountGel;
    p.status = amountGel < p.amountGel ? "PartialReturned" : "Succeeded";
    this.save();
    return this.strip(p);
  }

  async cancel(payId: string) {
    const p = this.get(payId);
    if (p.status !== "WaitingConfirm" && p.status !== "Created") throw new Error(`TBC mock: cannot cancel payment in status ${p.status}`);
    p.status = "Returned";
    this.save();
    return this.strip(p);
  }

  private strip(p: MockRecord): TbcPayment {
    return { payId: p.payId, status: p.status, amountGel: p.amountGel, approvalUrl: p.approvalUrl };
  }
}

export function createTbcClient(publicBaseUrl: string): TbcClient {
  const { TBC_SANDBOX_BASE_URL, TBC_SANDBOX_API_KEY, TBC_CLIENT_ID, TBC_CLIENT_SECRET } = process.env;
  if (TBC_SANDBOX_API_KEY && TBC_CLIENT_ID && TBC_CLIENT_SECRET) {
    return new SandboxTbc(TBC_SANDBOX_BASE_URL ?? "https://test-api.tbcbank.ge", TBC_SANDBOX_API_KEY, TBC_CLIENT_ID, TBC_CLIENT_SECRET);
  }
  return new MockTbc(publicBaseUrl);
}

/** HTML of the mock checkout page (only used in mock mode). */
export function mockCheckoutPage(p: { payId: string; amountGel: number; description: string; status: string }) {
  const done = p.status !== "Created";
  return `<!doctype html><html lang="ka"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>სატესტო გადახდის გვერდი (mock)</title>
<style>
body{margin:0;font-family:system-ui,"Noto Sans Georgian",sans-serif;background:#f3f5f7;color:#1b2430;display:grid;place-items:center;min-height:100vh}
.card{background:#fff;border:1px solid #dde3e8;border-radius:12px;padding:28px 32px;width:min(420px,92vw)}
.bank{display:flex;align-items:center;gap:10px;font-weight:700;color:#3d4b59;margin-bottom:18px}
.bank span{background:#8a5a00;color:#fff;border-radius:6px;padding:2px 8px;font-size:.8rem}
.amount{font-size:2rem;font-weight:700;margin:4px 0 2px}.muted{color:#5b6672;font-size:.9rem}
.note{background:#fff7e0;border-radius:8px;padding:10px 12px;font-size:.85rem;margin:16px 0}
button{width:100%;padding:12px;border-radius:8px;border:none;font:inherit;font-weight:600;cursor:pointer;margin-top:8px}
.pay{background:#3d4b59;color:#fff}.decline{background:#eef1f4}
</style></head><body><form class="card" method="post">
<div class="bank">სატესტო გადახდის გვერდი <span>MOCK</span></div>
<div class="muted">TBC E-Commerce pre-authorization-ის იმიტაცია — არა ბანკის გვერდი</div>
<div class="muted">${p.description}</div>
<div class="amount">${p.amountGel.toFixed(2)} ₾</div>
<div class="muted">გადახდის ID: ${p.payId}</div>
<div class="note">თანხა ბარათზე <b>დაიბლოკება</b> (pre-authorization) და ჩამოიჭრება მხოლოდ მიწოდების შემოწმების შემდეგ. ეს სატესტო გვერდია — ნამდვილი ბარათი არ გამოიყენება.</div>
${
  done
    ? `<p><b>სტატუსი: ${p.status}</b></p>`
    : `<button class="pay" name="approve" value="1">თანხის დაბლოკვა</button><button class="decline" name="approve" value="0">უარი</button>`
}
</form></body></html>`;
}
