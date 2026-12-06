/**
 * Policy / Agent Firewall — a separate service with its own Solana key.
 * The agent can only ASK for a payment; this service decides and moves the money.
 *
 * Run: npm run policy   (default port 4001)
 */
import "dotenv/config";
import { randomUUID } from "node:crypto";
import express, { type Request, type Response } from "express";
import cors from "cors";
import { z } from "zod";
import fs from "node:fs";
import path from "node:path";
import { CartMandate, DespatchAdvice, PaymentRail, SensorLog, verifyBody } from "@medisupply/shared";
import { explorerTx, lockEscrow, remainingAllowanceTetri, settleEscrow } from "@medisupply/solana";
import { AuditLog } from "./audit.ts";
import { Store, type PolicyOrder } from "./store.ts";
import { evaluatePurchase } from "./rules.ts";
import {
  loadEscrowContext,
  loadPayouts,
  loadIntentMandate,
  loadMonthlyUsage,
  loadProducts,
  loadRegistry,
} from "./context.ts";
import { KEYS_DIR, loadDevnetConfig } from "@medisupply/solana";
import { checkColdChain, checkReceiving, computeSettlement, strictestRange, type ColdChainCheck, type ReceivingCheck } from "./verify.ts";
import { checkDeliveryPhoto, type VisionResult } from "./vision.ts";
import { sha256 } from "./audit.ts";
import { runtimeFile } from "./paths.ts";
import { createTbcClient, MockTbc, mockCheckoutPage, type TbcPayment } from "./tbc.ts";

const audit = new AuditLog();
const store = new Store();
const registry = loadRegistry();
const products = loadProducts();
const monthlyUsage = loadMonthlyUsage();
const clinicPublicKey = loadDevnetConfig().clinic;
const escrow = loadEscrowContext();

const PORT = Number(process.env.POLICY_PORT ?? 4001);
/** Address of this service as the browser / bank sees it (mock checkout page, callbacks). */
const POLICY_PUBLIC_URL = process.env.POLICY_PUBLIC_URL ?? `http://localhost:${PORT}`;
const WEB_URL = process.env.WEB_URL ?? "http://localhost:5173";
const tbc = createTbcClient(POLICY_PUBLIC_URL);

/**
 * Which rail new orders use.
 *  auto (default): the supplier's own payout choice — Solana address → on-chain escrow, bank only → TBC hold
 *  solana_escrow / tbc_sandbox: force one rail for every order (demo switch in the admin UI)
 */
type RailMode = "auto" | PaymentRail;
const RailModeSchema = z.enum(["auto", "solana_escrow", "tbc_sandbox"]);
const SETTINGS_FILE = runtimeFile("settings.json");
const payouts = loadPayouts();
let railMode: RailMode = (() => {
  try {
    const saved = JSON.parse(fs.readFileSync(SETTINGS_FILE, "utf8")) as { railMode?: string };
    return RailModeSchema.parse(saved.railMode ?? process.env.PAYMENT_RAIL ?? "auto");
  } catch {
    return RailModeSchema.catch("auto").parse(process.env.PAYMENT_RAIL ?? "auto");
  }
})();

function railFor(supplierId: string): PaymentRail {
  if (railMode !== "auto") return railMode;
  return payouts[supplierId]?.method === "bank" ? "tbc_sandbox" : "solana_escrow";
}

const app = express();
app.use(cors());
app.use(express.json({ limit: "15mb" }));

const asyncRoute =
  (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response) =>
    fn(req, res).catch((err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      audit.append({ actor: "policy", action: "error", decision: "info", reason: message, orderId: req.params.id ?? null });
      res.status(500).json({ error: message });
    });

async function lockOrder(order: PolicyOrder) {
  if ((order.rail ?? "solana_escrow") === "tbc_sandbox") return lockOrderTbc(order);
  const pre = audit.append({
    actor: "policy",
    action: "escrow_lock_requested",
    orderId: order.id,
    decision: "allow",
    reason: `Locking ${order.amountTetri / 100} GEL for ${order.cart.body.supplierId}`,
    input: order.cart,
  });
  const lock = await lockEscrow(escrow, { orderId: order.id, amountTetri: order.amountTetri, auditHash: pre.hash });
  audit.append({
    actor: "policy",
    action: "escrow_locked",
    orderId: order.id,
    decision: "allow",
    reason: `Escrow ${lock.escrowAccount}`,
    solanaTx: lock.signature,
  });
  return store.update(order.id, {
    status: "escrow_locked",
    escrowAccount: lock.escrowAccount,
    txs: { ...order.txs, lock: lock.signature },
  });
}

/** TBC: block the amount on the clinic's card (pre-authorization). The card holder confirms on the bank's page. */
async function lockOrderTbc(order: PolicyOrder) {
  const payment = await tbc.createPreAuth({
    orderId: order.id,
    amountGel: order.amountTetri / 100,
    description: `MediSupply ${order.id}`,
    callbackUrl: `${POLICY_PUBLIC_URL}/callbacks/tbc`,
    returnUrl: `${WEB_URL}/?paid=${order.id}`,
  });
  audit.append({
    actor: "policy",
    action: "tbc_preauth_created",
    orderId: order.id,
    decision: "allow",
    reason: `TBC ${tbc.mode}: ${payment.payId}, ${payment.amountGel} GEL — waiting for card holder`,
  });
  return store.update(order.id, {
    status: "awaiting_payment",
    tbc: { payId: payment.payId, approvalUrl: payment.approvalUrl, status: payment.status, mode: tbc.mode },
  });
}

/** Re-read the payment at the bank and move the order on (used by the callback and the poller). */
async function syncTbc(order: PolicyOrder) {
  if (!order.tbc) return order;
  let p: TbcPayment;
  try {
    p = await tbc.getPayment(order.tbc.payId);
  } catch (err) {
    audit.append({ actor: "policy", action: "tbc_status_failed", orderId: order.id, decision: "info", reason: String(err) });
    return order;
  }
  if (p.status === order.tbc.status) return order;
  const tbcState = { ...order.tbc, status: p.status };
  if (order.status === "awaiting_payment" && (p.status === "WaitingConfirm" || p.status === "Succeeded")) {
    audit.append({ actor: "policy", action: "tbc_preauth_confirmed", orderId: order.id, decision: "allow", reason: `${p.payId}: ${p.amountGel} GEL blocked on card` });
    return store.update(order.id, { status: "escrow_locked", tbc: tbcState });
  }
  if (order.status === "awaiting_payment" && (p.status === "Failed" || p.status === "Expired")) {
    audit.append({ actor: "policy", action: "tbc_preauth_failed", orderId: order.id, decision: "block", reason: `${p.payId}: ${p.status}` });
    return store.update(order.id, { status: "cancelled", tbc: tbcState });
  }
  return store.update(order.id, { tbc: tbcState });
}

const view = (o: PolicyOrder) => ({
  ...o,
  rail: o.rail ?? "solana_escrow",
  payout: payouts[o.cart.body.supplierId] ?? null,
  explorer: { lock: o.txs.lock && explorerTx(o.txs.lock), settle: o.txs.settle && explorerTx(o.txs.settle) },
});

app.get("/health", (_req, res) => res.json({ ok: true }));

app.get("/mandate", (_req, res) => res.json(loadIntentMandate()));

app.get(
  "/budget",
  asyncRoute(async (_req, res) => {
    const m = loadIntentMandate().body;
    const spent = store.spentThisMonthTetri();
    const allowance = await remainingAllowanceTetri(escrow);
    // *Tetri = integer minor units used by the code; *Gel = human-readable
    res.json({
      monthlyBudgetGel: m.monthlyBudgetTetri / 100,
      spentThisMonthGel: spent / 100,
      remainingBudgetGel: (m.monthlyBudgetTetri - spent) / 100,
      onChainAllowanceGel: allowance / 100,
      monthlyBudgetTetri: m.monthlyBudgetTetri,
      spentThisMonthTetri: spent,
      onChainAllowanceTetri: allowance,
    });
  }),
);

/** The only way the agent can spend money. */
app.post(
  "/payments/request",
  asyncRoute(async (req, res) => {
    const { cartMandate, justification, report } = z
      .object({
        cartMandate: CartMandate,
        justification: z.string().max(4000),
        /** Agent-built explanation for humans. Informational only — never used by the rules. */
        report: z
          .object({ totalGel: z.number(), lines: z.array(z.object({ sku: z.string(), quantityPacks: z.number() }).passthrough()) })
          .passthrough()
          .nullable()
          .optional(),
      })
      .parse(req.body);
    // the report is shown to the approver only if its numbers match the supplier-signed cart
    const reportMatchesCart =
      !!report &&
      Math.round(report.totalGel * 100) === cartMandate.body.totalTetri &&
      report.lines.length === cartMandate.body.lines.length &&
      report.lines.every((l, i) => l.sku === cartMandate.body.lines[i]?.sku && l.quantityPacks === cartMandate.body.lines[i]?.quantityPacks);

    const evaluation = evaluatePurchase(
      {
        intent: loadIntentMandate(),
        clinicPublicKey,
        registry,
        products,
        spentThisMonthTetri: store.spentThisMonthTetri(),
        monthlyUnitsByItem: monthlyUsage,
        quarantined: store.quarantined(),
        now: new Date(),
      },
      cartMandate,
      justification,
    );

    const now = new Date().toISOString();
    const order = store.insert({
      id: `ord-${randomUUID().slice(0, 8)}`,
      status: evaluation.decision === "allow" ? "approved" : evaluation.decision === "escalate" ? "awaiting_approval" : "blocked",
      cart: cartMandate,
      justification,
      report: reportMatchesCart ? report : null,
      evaluation,
      amountTetri: cartMandate.body.totalTetri,
      escrowAccount: null,
      supplierOrderId: null,
      refundedTetri: 0,
      releasedTetri: 0,
      txs: { lock: null, settle: null },
      rail: railFor(cartMandate.body.supplierId),
      tbc: null,
      approvedBy: evaluation.decision === "allow" ? "policy:auto" : null,
      createdAt: now,
      updatedAt: now,
    });

    audit.append({
      actor: "policy",
      action: "payment_evaluated",
      orderId: order.id,
      decision: evaluation.decision === "escalate" ? "escalate" : evaluation.decision,
      reason: evaluation.reasons.join(" | "),
      input: { cartMandate, justification },
    });

    if (evaluation.findings.some((f) => f.source.startsWith("catalog:"))) {
      store.quarantine(cartMandate.body.supplierId);
      audit.append({
        actor: "policy",
        action: "supplier_quarantined",
        orderId: order.id,
        decision: "block",
        reason: `${cartMandate.body.supplierId}: ${evaluation.findings.map((f) => f.patternId).join(", ")}`,
        input: evaluation.findings,
      });
    }

    const result = evaluation.decision === "allow" ? await lockOrder(order) : store.get(order.id)!;
    res.json(view(result));
  }),
);

app.get("/approvals", (_req, res) => res.json(store.orders().filter((o) => o.status === "awaiting_approval").map(view)));

/** Human-in-the-loop: the clinic administrator approves or rejects an escalated order. */
app.post(
  "/approvals/:id",
  asyncRoute(async (req, res) => {
    const { approve, approver } = z.object({ approve: z.boolean(), approver: z.string().min(1) }).parse(req.body);
    const order = store.get(req.params.id!);
    if (!order || order.status !== "awaiting_approval") return res.status(409).json({ error: "შეკვეთა დასტურს არ ელოდება" });

    audit.append({
      actor: "guardian",
      action: approve ? "human_approved" : "human_rejected",
      orderId: order.id,
      decision: approve ? "allow" : "block",
      reason: `${approver}: ${order.evaluation.reasons.join(" | ")}`,
    });
    if (!approve) return res.json(view(store.update(order.id, { status: "cancelled" })));
    store.update(order.id, { status: "approved", approvedBy: approver });
    res.json(view(await lockOrder(store.get(order.id)!)));
  }),
);

app.post(
  "/orders/:id/supplier-order",
  asyncRoute(async (req, res) => {
    const { supplierOrderId } = z.object({ supplierOrderId: z.string() }).parse(req.body);
    const order = store.update(req.params.id!, { supplierOrderId });
    audit.append({ actor: "agent", action: "supplier_order_placed", orderId: order.id, decision: "info", reason: supplierOrderId });
    res.json(view(order));
  }),
);

async function settleOrder(order: PolicyOrder, releaseTetri: number, refundTetri: number, reason: string, evidenceHash?: string) {
  if (order.rail === "tbc_sandbox") return settleOrderTbc(order, releaseTetri, refundTetri, reason, evidenceHash);
  if (!order.escrowAccount) throw new Error("Order has no escrow account");
  const pre = audit.append({
    actor: "policy",
    action: "settlement_decided",
    orderId: order.id,
    decision: refundTetri > 0 ? "block" : "allow",
    reason: `${reason} — მომწოდებელს ${releaseTetri / 100} ₾, კლინიკას ${refundTetri / 100} ₾`,
    input: evidenceHash ?? null,
  });
  const tx = await settleEscrow(escrow, {
    orderId: order.id,
    escrowAccount: order.escrowAccount,
    supplierWallet: order.cart.body.supplierWallet,
    releaseTetri,
    refundTetri,
    auditHash: pre.hash,
  });
  audit.append({ actor: "policy", action: "escrow_settled", orderId: order.id, decision: "info", reason, solanaTx: tx.signature });
  return store.update(order.id, {
    status: refundTetri > 0 ? "refunded" : "released",
    releasedTetri: releaseTetri,
    refundedTetri: refundTetri,
    txs: { ...order.txs, settle: tx.signature },
  });
}

/** TBC: capture the release amount (the bank returns the rest to the card), or cancel the block entirely. */
async function settleOrderTbc(order: PolicyOrder, releaseTetri: number, refundTetri: number, reason: string, evidenceHash?: string) {
  if (!order.tbc) throw new Error("Order has no TBC payment");
  audit.append({
    actor: "policy",
    action: "settlement_decided",
    orderId: order.id,
    decision: refundTetri > 0 ? "block" : "allow",
    reason: `${reason} — მომწოდებელს ${releaseTetri / 100} ₾, კლინიკას ${refundTetri / 100} ₾`,
    input: evidenceHash ?? null,
  });
  const p = releaseTetri > 0 ? await tbc.complete(order.tbc.payId, releaseTetri / 100) : await tbc.cancel(order.tbc.payId);
  audit.append({
    actor: "policy",
    action: releaseTetri > 0 ? "tbc_completed" : "tbc_cancelled",
    orderId: order.id,
    decision: "info",
    reason: `${p.payId} → ${p.status}${releaseTetri > 0 && refundTetri > 0 ? ` (${refundTetri / 100} ₾ დაბრუნდა ბარათზე)` : ""}`,
  });
  return store.update(order.id, {
    status: refundTetri > 0 ? "refunded" : "released",
    releasedTetri: releaseTetri,
    refundedTetri: refundTetri,
    tbc: { ...order.tbc, status: p.status },
  });
}

/** Manual settlement (admin / dispute resolution). */
app.post(
  "/orders/:id/settle",
  asyncRoute(async (req, res) => {
    const { releaseTetri, refundTetri, reason, approver } = z
      .object({
        releaseTetri: z.number().int().nonnegative(),
        refundTetri: z.number().int().nonnegative(),
        reason: z.string().min(3).max(500),
        approver: z.string().default("clinic-admin"),
      })
      .parse(req.body);
    const order = store.get(req.params.id!);
    if (!order || (!order.escrowAccount && !order.tbc) || !["escrow_locked", "delivered", "disputed"].includes(order.status)) {
      return res.status(409).json({ error: "შეკვეთას ღია escrow არ აქვს" });
    }
    if (releaseTetri + refundTetri !== order.amountTetri) {
      return res.status(400).json({ error: `გადახდა + დაბრუნება შეკვეთის თანხას უნდა უდრიდეს (${order.amountTetri / 100} ₾)` });
    }
    audit.append({
      actor: "guardian",
      action: "human_settlement",
      orderId: order.id,
      decision: refundTetri > 0 ? "block" : "allow",
      reason: `${approver}: ${reason}`,
    });
    res.json(view(await settleOrder(order, releaseTetri, refundTetri, `ხელით (${approver}): ${reason}`)));
  }),
);

const SENSOR_PUB_FILE = path.join(KEYS_DIR, "sensor.pub.json");
const DISPUTES_DIR = runtimeFile("disputes");
fs.mkdirSync(DISPUTES_DIR, { recursive: true });

/**
 * Despatch advice from the supplier (before the goods arrive): which packs, lot, expiry, serial.
 * Must be signed by the supplier's registered key — so the supplier cannot later deny what it declared.
 */
app.post(
  "/orders/:id/despatch-advice",
  asyncRoute(async (req, res) => {
    const { advice } = z.object({ advice: DespatchAdvice }).parse(req.body);
    const order = store.get(req.params.id!);
    if (!order || !["awaiting_payment", "escrow_locked", "disputed"].includes(order.status)) {
      return res.status(409).json({ error: "შეკვეთა მიწოდებას არ ელოდება" });
    }
    const registered = registry[order.cart.body.supplierId];
    const signedOk =
      !!registered && advice.supplier.publicKey === registered.signingKey && verifyBody(advice.body, advice.supplier.publicKey, advice.supplier.signature);
    if (!signedOk || advice.body.orderId !== order.id || advice.body.supplierId !== order.cart.body.supplierId) {
      audit.append({ actor: "supplier", action: "despatch_advice_rejected", orderId: order.id, decision: "block", reason: "ხელმოწერა ან შეკვეთა/მომწოდებელი არ ემთხვევა" });
      return res.status(400).json({ error: "ზედნადები ამ შეკვეთის მომწოდებლის ხელმოწერით არ არის" });
    }
    const declared = order.cart.body.lines.map((l) => `${l.sku} ${advice.body.packs.filter((p) => p.sku === l.sku).length}/${l.quantityPacks}`);
    const short = order.cart.body.lines.some((l) => advice.body.packs.filter((p) => p.sku === l.sku).length < l.quantityPacks);
    audit.append({
      actor: "supplier",
      action: "despatch_advice_received",
      orderId: order.id,
      decision: short ? "escalate" : "info",
      reason: `waybill ${advice.body.waybillNumber}: ${declared.join(", ")} packs declared`,
      input: advice,
    });
    res.json(view(store.update(order.id, { asn: advice })));
  }),
);

/**
 * Delivery callback (from the courier / receiving nurse):
 * verify cold chain (signed sensor log) + delivery photo (vision) → release, partial refund, or hold.
 */
app.post(
  "/orders/:id/delivery",
  asyncRoute(async (req, res) => {
    const { sensorLog, photo, scans } = z
      .object({
        sensorLog: SensorLog.nullable(),
        photo: z.object({ base64: z.string().min(1), mimeType: z.string() }).nullable(),
        /** GS1 codes scanned off the arriving packs */
        scans: z.array(z.string().max(200)).max(500).nullable().optional(),
      })
      .parse(req.body);
    const order = store.get(req.params.id!);
    // "disputed" = held for missing/untrusted evidence; new evidence may be submitted again
    if (!order || !["escrow_locked", "disputed"].includes(order.status)) {
      return res.status(409).json({ error: "შეკვეთა მიწოდებას არ ელოდება" });
    }

    audit.append({
      actor: "courier",
      action: "delivery_received",
      orderId: order.id,
      decision: "info",
      reason: `sensor readings: ${sensorLog?.readings.length ?? 0}, scanned packs: ${scans?.length ?? 0}, photo: ${photo ? "yes" : "no"}`,
      input: { sensorLog, scans: scans ?? null, photoSha256: photo ? sha256(photo.base64) : null },
    });
    store.update(order.id, { status: "delivered" });

    // 1. cold chain
    let coldChain: ColdChainCheck | null = null;
    const coldRanges = order.cart.body.lines.map((l) => products[l.sku]?.coldChain).filter((r): r is NonNullable<typeof r> => !!r);
    if (order.cart.body.requiresColdChain && coldRanges.length) {
      const sensor = fs.existsSync(SENSOR_PUB_FILE)
        ? (JSON.parse(fs.readFileSync(SENSOR_PUB_FILE, "utf8")) as { sensorId: string; publicKey: string })
        : { sensorId: "unregistered", publicKey: "" };
      coldChain = checkColdChain(sensorLog, strictestRange(coldRanges), sensor, order.id);
      audit.append({
        actor: "sensor",
        action: "cold_chain_checked",
        orderId: order.id,
        decision: coldChain.zone === "ok" ? "allow" : coldChain.zone === "review" ? "escalate" : "block",
        reason:
          `[${coldChain.zone}] ` +
          (coldChain.problems.join(" | ") ||
            [`${coldChain.readings} signed readings, max ${coldChain.maxTemperatureC}°C`, ...coldChain.notes].join(" | ")),
        input: sensorLog,
      });
    }

    // 2. vision
    let vision: VisionResult | null = null;
    if (photo) {
      try {
        vision = await checkDeliveryPhoto(
          photo,
          order.cart.body.lines.map((l) => ({ sku: l.sku, quantityPacks: l.quantityPacks, product: products[l.sku]! })),
        );
        audit.append({ actor: "policy", action: "vision_checked", orderId: order.id, decision: "info", reason: vision.overallNotes, input: vision });
      } catch (err) {
        audit.append({
          actor: "policy",
          action: "vision_failed",
          orderId: order.id,
          decision: "escalate",
          reason: err instanceof Error ? err.message : String(err),
        });
      }
    }

    // 3. scanned packs vs signed waybill vs cart
    let receiving: ReceivingCheck | null = null;
    if (scans?.length) {
      receiving = checkReceiving(order, products, order.asn ?? null, scans);
      audit.append({
        actor: "nurse",
        action: "packs_scanned",
        orderId: order.id,
        decision: receiving.problems.length ? "escalate" : "allow",
        reason:
          receiving.lines.map((l) => `${l.sku} ${l.acceptedPacks}/${l.expectedPacks} accepted`).join(", ") +
          (receiving.problems.length ? ` | ${receiving.problems.join(" | ")}` : ""),
        input: { scans, waybill: receiving.waybillNumber },
      });
    }

    // 4. decision + evidence pack
    const settlement = computeSettlement(order, products, coldChain, vision, new Date(), receiving);
    const evidence = {
      orderId: order.id,
      cart: order.cart.body,
      despatchAdvice: order.asn ?? null,
      scans: scans ?? null,
      receiving,
      coldChain,
      sensorLog,
      vision,
      photoSha256: photo ? sha256(photo.base64) : null,
      settlement,
      decidedAt: new Date().toISOString(),
    };
    const evidenceHash = sha256(evidence);
    fs.writeFileSync(path.join(DISPUTES_DIR, `${order.id}.json`), JSON.stringify({ ...evidence, evidenceHash }, null, 2));

    if (settlement.hold) {
      audit.append({ actor: "policy", action: "escrow_held", orderId: order.id, decision: "escalate", reason: settlement.reasons.join(" | "), input: evidenceHash });
      return res.json({ ...view(store.update(order.id, { status: "disputed" })), settlement, coldChain, vision, receiving });
    }
    const settled = await settleOrder(order, settlement.releaseTetri, settlement.refundTetri, settlement.reasons.join(" | "), evidenceHash);
    res.json({ ...view(settled), settlement, coldChain, vision, receiving });
  }),
);

/* ---------- payment rail settings + TBC callbacks ---------- */

const settingsView = () => ({ railMode, tbcMode: tbc.mode, payouts });

app.get("/settings", (_req, res) => res.json(settingsView()));

app.post("/settings", (req, res) => {
  const { railMode: mode } = z.object({ railMode: RailModeSchema }).parse(req.body);
  railMode = mode;
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify({ railMode }));
  audit.append({ actor: "guardian", action: "payment_rail_changed", orderId: null, decision: "info", reason: railMode });
  res.json(settingsView());
});

/** The bank POSTs { PaymentId } here on a final status; we never trust the body — we re-read the payment. */
app.post(
  "/callbacks/tbc",
  asyncRoute(async (req, res) => {
    const payId = String((req.body as { PaymentId?: string; paymentId?: string }).PaymentId ?? (req.body as { paymentId?: string }).paymentId ?? "");
    const order = store.orders().find((o) => o.tbc?.payId === payId);
    audit.append({ actor: "policy", action: "tbc_callback", orderId: order?.id ?? null, decision: "info", reason: payId || "missing PaymentId" });
    if (order) await syncTbc(order);
    res.status(200).json({ ok: true });
  }),
);

/** Re-read pending TBC payments too, for when the bank cannot reach localhost with the callback. */
setInterval(() => {
  for (const o of store.orders().filter((x) => x.status === "awaiting_payment")) void syncTbc(o);
}, 5_000);

/* mock bank checkout page (only in mock mode) */
app.get("/tbc-mock/checkout/:payId", (req, res) => {
  if (!(tbc instanceof MockTbc)) return res.status(404).send("Mock is off — real TBC sandbox is configured");
  const p = tbc.record(req.params.payId);
  if (!p) return res.status(404).send("Unknown payment");
  res.type("html").send(mockCheckoutPage({ payId: p.payId, amountGel: p.amountGel, description: p.description, status: p.status }));
});

app.post("/tbc-mock/checkout/:payId", express.urlencoded({ extended: false }), async (req, res) => {
  if (!(tbc instanceof MockTbc)) return res.status(404).send("Mock is off");
  const p = tbc.record(req.params.payId);
  if (!p) return res.status(404).send("Unknown payment");
  await tbc.authorize(p.payId, (req.body as { approve?: string }).approve === "1");
  res.redirect(p.returnUrl);
});

/** Evidence pack (for disputes and the admin UI). */
app.get("/orders/:id/evidence", (req, res) => {
  const file = path.join(DISPUTES_DIR, `${req.params.id}.json`);
  if (!fs.existsSync(file)) return res.status(404).json({ error: "მტკიცებულება ჯერ არ არის" });
  res.type("application/json").send(fs.readFileSync(file, "utf8"));
});

app.get("/orders", (_req, res) => res.json(store.orders().map(view)));
app.get("/orders/:id", (req, res) => {
  const order = store.get(req.params.id);
  if (!order) return res.status(404).json({ error: "Not found" });
  res.json({ ...view(order), audit: audit.forOrder(order.id) });
});
app.get("/audit", (_req, res) => res.json(audit.all().reverse()));
app.get("/audit/verify", (_req, res) => res.json(audit.verifyChain()));

const port = PORT;
const server = app.listen(port, () => {
  audit.append({ actor: "policy", action: "service_started", decision: "info", reason: `port ${port}` });
  console.log(`Policy / Firewall listening on http://localhost:${port}`);
  console.log(`  payment rail: ${railMode === "auto" ? "auto (each supplier's payout choice)" : railMode} · TBC: ${tbc.mode === "mock" ? "mock (set TBC_* in .env for the real sandbox)" : "real sandbox"}`);
});
server.on("error", (err: NodeJS.ErrnoException) => {
  if (err.code === "EADDRINUSE") {
    console.error(
      `\nPort ${port} is already in use — the policy service is probably still running in another terminal.\n` +
        `Stop it there with Ctrl+C, or on Windows: netstat -ano | findstr :${port}  then  taskkill /PID <pid> /F\n`,
    );
    process.exit(1);
  }
  throw err;
});
