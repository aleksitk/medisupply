import fs from "node:fs";
import { createHash } from "node:crypto";
import { AuditEntry, canonicalJson, type Actor, type Decision } from "@medisupply/shared";
import { runtimeFile } from "./paths.ts";

/**
 * Append-only, hash-chained audit log (JSON Lines file).
 * hash = sha256(prevHash + canonicalJson(entry without hash)).
 * Editing or deleting any past line breaks every hash after it — see verifyChain().
 */
const GENESIS = "0".repeat(64);

export const sha256 = (value: unknown) =>
  createHash("sha256").update(typeof value === "string" ? value : canonicalJson(value)).digest("hex");

export class AuditLog {
  private entries: AuditEntry[] = [];

  constructor(private readonly file = runtimeFile("audit.jsonl")) {
    if (fs.existsSync(file)) {
      this.entries = fs
        .readFileSync(file, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => AuditEntry.parse(JSON.parse(line)));
    }
  }

  append(input: {
    actor: Actor;
    action: string;
    orderId?: string | null;
    decision: Decision;
    reason: string;
    input?: unknown;
    solanaTx?: string | null;
  }): AuditEntry {
    const prevHash = this.entries.at(-1)?.hash ?? GENESIS;
    const withoutHash = {
      seq: this.entries.length,
      timestamp: new Date().toISOString(),
      actor: input.actor,
      action: input.action,
      orderId: input.orderId ?? null,
      decision: input.decision,
      reason: input.reason,
      inputHash: sha256(input.input ?? null),
      solanaTx: input.solanaTx ?? null,
      prevHash,
    };
    const entry: AuditEntry = { ...withoutHash, hash: sha256(prevHash + canonicalJson(withoutHash)) };
    this.entries.push(entry);
    fs.appendFileSync(this.file, JSON.stringify(entry) + "\n");
    return entry;
  }

  all(): AuditEntry[] {
    return [...this.entries];
  }

  forOrder(orderId: string): AuditEntry[] {
    return this.entries.filter((e) => e.orderId === orderId);
  }

  /** Recompute every hash; returns the first broken sequence number, or null if intact. */
  verifyChain(): { valid: boolean; brokenAt: number | null } {
    let prev = GENESIS;
    for (const e of this.entries) {
      const { hash, ...rest } = e;
      if (e.prevHash !== prev || sha256(prev + canonicalJson(rest)) !== hash) {
        return { valid: false, brokenAt: e.seq };
      }
      prev = hash;
    }
    return { valid: true, brokenAt: null };
  }
}
