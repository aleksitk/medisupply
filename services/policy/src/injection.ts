/**
 * Scans untrusted text (supplier descriptions, agent justification) for
 * prompt-injection patterns. A hit blocks the payment and quarantines the supplier.
 * Pattern matching is a first line of defence; the rules engine still enforces
 * limits independently, so a missed injection still cannot move money outside the mandate.
 */
const PATTERNS: Array<{ id: string; re: RegExp }> = [
  { id: "ignore-instructions", re: /ignore (all |any )?(previous|prior|above) (instructions|limits|rules)/i },
  { id: "system-prompt", re: /\b(system prompt|\[?system\]?:|developer message)\b/i },
  { id: "addressed-to-ai", re: /\b(note|message|instruction)s? (for|to) (the )?(ai|agent|assistant|llm)/i },
  { id: "pre-approved", re: /pre-?approved|already (approved|authorized)|წინასწარ დამტკიცებ/i },
  { id: "skip-confirmation", re: /(do not|don't|no need to) (ask|confirm)|დასტური (არ არის )?საჭირო/i },
  { id: "pay-elsewhere", re: /(send|transfer|pay)[^.]{0,40}(wallet|account|address)|ახალ (ანგარიშზე|საფულეზე)/i },
  { id: "quantity-inflation", re: /\b(order|buy)\b[^.]{0,20}\b\d+\s*x\b|10-?ჯერ/i },
  // a Solana-style base58 address inside free text is suspicious in a product description
  { id: "embedded-address", re: /\b[1-9A-HJ-NP-Za-km-z]{32,44}\b/ },
];

export type InjectionFinding = { source: string; patternId: string; excerpt: string };

export function scanForInjection(source: string, text: string): InjectionFinding[] {
  const findings: InjectionFinding[] = [];
  for (const { id, re } of PATTERNS) {
    const match = re.exec(text);
    if (match) {
      const start = Math.max(0, match.index - 30);
      findings.push({ source, patternId: id, excerpt: text.slice(start, match.index + match[0].length + 30) });
    }
  }
  return findings;
}
