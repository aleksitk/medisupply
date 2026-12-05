import { z } from "zod";

export const Actor = z.enum(["agent", "policy", "guardian", "nurse", "supplier", "courier", "sensor"]);
export type Actor = z.infer<typeof Actor>;

export const Decision = z.enum(["allow", "block", "escalate", "info"]);
export type Decision = z.infer<typeof Decision>;

/**
 * Append-only, hash-chained audit entry.
 * hash = sha256(prevHash + canonicalJSON(entry without hash)).
 * The hash of the entry behind each Solana transaction goes into its Memo.
 */
export const AuditEntry = z.object({
  seq: z.number().int().nonnegative(),
  timestamp: z.string().datetime(),
  actor: Actor,
  action: z.string(),
  orderId: z.string().nullable(),
  decision: Decision,
  reason: z.string(),
  /** sha256 of the input that was evaluated (cart, reading, message…) */
  inputHash: z.string(),
  solanaTx: z.string().nullable(),
  prevHash: z.string(),
  hash: z.string(),
});
export type AuditEntry = z.infer<typeof AuditEntry>;
