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
import { CartMandate, SensorLog } from "@medisupply/shared";
import { explorerTx, lockEscrow, remainingAllowanceTetri, settleEscrow } from "@medisupply/solana";
import { AuditLog } from "./audit.ts";
import { Store, type PolicyOrder } from "./store.ts";
import { evaluatePurchase } from "./rules.ts";
import {
  loadEscrowContext,
  loadIntentMandate,
  loadMonthlyUsage,
  loadProducts,
  loadRegistry,
} from "./context.ts";
import { KEYS_DIR, loadDevnetConfig } from "@medisupply/solana";
import { checkColdChain, computeSettlement, type ColdChainCheck } from "./verify.ts";
import { checkDeliveryPhoto, type VisionResult } from "./vision.ts";
import { sha256 } from "./audit.ts";
import { runtimeFile } from "./paths.ts";

const audit = new AuditLog();
const store = new Store();
const registry = loadRegistry();
const products = loadProducts();
const monthlyUsage = loadMonthlyUsage();
const clinicPublicKey = loadDevnetConfig().clinic;
const escrow = loadEscrowContext();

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

const view = (o: PolicyOrder) => ({
  ...o,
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
    if (!order || order.status !== "awaiting_approval") return res.status(409).json({ error: "Order is not awaiting approval" });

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
  if (!order.escrowAccount) throw new Error("Order has no escrow account");
  const pre = audit.append({
    actor: "policy",
    action: "settlement_decided",
    orderId: order.id,
    decision: refundTetri > 0 ? "block" : "allow",
    reason: `${reason} — release ${releaseTetri / 100} GEL, refund ${refundTetri / 100} GEL`,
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

/** Manual settlement (admin / dispute resolution). */
app.post(
  "/orders/:id/settle",
  asyncRoute(async (req, res) => {
    const { releaseTetri, refundTetri, reason } = z
      .object({ releaseTetri: z.number().int().nonnegative(), refundTetri: z.number().int().nonnegative(), reason: z.string() })
      .parse(req.body);
    const order = store.get(req.params.id!);
    if (!order?.escrowAccount || !["escrow_locked", "delivered", "disputed"].includes(order.status)) {
      return res.status(409).json({ error: "Order has no open escrow" });
    }
    res.json(view(await settleOrder(order, releaseTetri, refundTetri, `manual: ${reason}`)));
  }),
);

const SENSOR_PUB_FILE = path.join(KEYS_DIR, "sensor.pub.json");
const DISPUTES_DIR = runtimeFile("disputes");
fs.mkdirSync(DISPUTES_DIR, { recursive: true });

/**
 * Delivery callback (from the courier / receiving nurse):
 * verify cold chain (signed sensor log) + delivery photo (vision) → release, partial refund, or hold.
 */
app.post(
  "/orders/:id/delivery",
  asyncRoute(async (req, res) => {
    const { sensorLog, photo } = z
      .object({
        sensorLog: SensorLog.nullable(),
        photo: z.object({ base64: z.string().min(1), mimeType: z.string() }).nullable(),
      })
      .parse(req.body);
    const order = store.get(req.params.id!);
    // "disputed" = held for missing/untrusted evidence; new evidence may be submitted again
    if (!order || !["escrow_locked", "disputed"].includes(order.status)) {
      return res.status(409).json({ error: "Order is not awaiting delivery" });
    }

    audit.append({
      actor: "courier",
      action: "delivery_received",
      orderId: order.id,
      decision: "info",
      reason: `sensor readings: ${sensorLog?.readings.length ?? 0}, photo: ${photo ? "yes" : "no"}`,
      input: { sensorLog, photoSha256: photo ? sha256(photo.base64) : null },
    });
    store.update(order.id, { status: "delivered" });

    // 1. cold chain
    let coldChain: ColdChainCheck | null = null;
    const coldLine = order.cart.body.lines.map((l) => products[l.sku]).find((p) => p?.coldChain);
    if (order.cart.body.requiresColdChain && coldLine?.coldChain) {
      const sensor = fs.existsSync(SENSOR_PUB_FILE)
        ? (JSON.parse(fs.readFileSync(SENSOR_PUB_FILE, "utf8")) as { sensorId: string; publicKey: string })
        : { sensorId: "unregistered", publicKey: "" };
      coldChain = checkColdChain(sensorLog, coldLine.coldChain, sensor, order.id);
      audit.append({
        actor: "sensor",
        action: "cold_chain_checked",
        orderId: order.id,
        decision: coldChain.problems.length ? "block" : "allow",
        reason: coldChain.problems.join(" | ") || `OK: ${coldChain.readings} signed readings, max ${coldChain.maxTemperatureC}°C`,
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

    // 3. decision + evidence pack
    const settlement = computeSettlement(order, products, coldChain, vision);
    const evidence = { orderId: order.id, cart: order.cart.body, coldChain, sensorLog, vision, photoSha256: photo ? sha256(photo.base64) : null, settlement, decidedAt: new Date().toISOString() };
    const evidenceHash = sha256(evidence);
    fs.writeFileSync(path.join(DISPUTES_DIR, `${order.id}.json`), JSON.stringify({ ...evidence, evidenceHash }, null, 2));

    if (settlement.hold) {
      audit.append({ actor: "policy", action: "escrow_held", orderId: order.id, decision: "escalate", reason: settlement.reasons.join(" | "), input: evidenceHash });
      return res.json({ ...view(store.update(order.id, { status: "disputed" })), settlement, coldChain, vision });
    }
    const settled = await settleOrder(order, settlement.releaseTetri, settlement.refundTetri, settlement.reasons.join(" | "), evidenceHash);
    res.json({ ...view(settled), settlement, coldChain, vision });
  }),
);

/** Evidence pack (for disputes and the admin UI). */
app.get("/orders/:id/evidence", (req, res) => {
  const file = path.join(DISPUTES_DIR, `${req.params.id}.json`);
  if (!fs.existsSync(file)) return res.status(404).json({ error: "No evidence yet" });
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

const port = Number(process.env.POLICY_PORT ?? 4001);
const server = app.listen(port, () => {
  audit.append({ actor: "policy", action: "service_started", decision: "info", reason: `port ${port}` });
  console.log(`Policy / Firewall listening on http://localhost:${port}`);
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
