# MediSupply — design system

This file locks the visual system for `apps/web`. The CSS custom properties in `src/styles.css` (`:root`) are the source of truth. Keep the two in sync: change a token here and there together.

Direction: **clinical precision**. The app is an operational workstation for a surgical-department nurse, a clinic administrator and an auditor. It is not a consumer app and not a landing page. Structure comes from 1px hairline borders, not shadows. Colour carries meaning, not decoration.

## 1. Rules (do not use)

- No gradients, glows, neon or tinted hero sections.
- No drop shadows on panels or cards. The only shadow allowed is the 3px focus ring (`--focus`).
- Radius: at most `--r-lg` (8px). No pills; badges are 4px rectangles.
- No Inter or Roboto, no emoji, and no decorative icon badges. Icons appear only in navigation.
- No fake charts or filler text. Every number on screen comes from the policy, agent or courier services.
- No ALL-CAPS labels, no arrows (`→`) on buttons, no middle-dot meta strings.

## 2. Colour

| Token | Hex | Use |
|---|---|---|
| `--bg` | `#F8FAFC` | App background (cool alabaster) |
| `--surface` | `#FFFFFF` | Panels, tables, inputs |
| `--surface-2` | `#F1F5F9` | Table headers, code blocks, hover rows, inspector body |
| `--border` | `#E2E8F0` | All 1px separators |
| `--border-strong` | `#CBD5E1` | Input borders, hovered controls |
| `--text` | `#0F172A` | Primary text (deep slate) |
| `--text-2` | `#475569` | Secondary text, labels |
| `--text-3` | `#94A3B8` | Placeholders, axis labels, disabled |
| `--accent` | `#0F766E` | Clinical teal: primary buttons, active nav or tab, focus. Use it sparingly. |
| `--accent-weak` | `#F0FDFA` | Active segmented option background |
| `--ok` | `#059669` | Verified, paid in full, signatures valid, within 2–8°C |
| `--warn` | `#D97706` | Human-in-the-loop, pending, partial refund, review zone |
| `--bad` | `#DC2626` | Cold-chain breach, blocked by firewall, prompt injection, refund |
| `--cold` | `#0369A1` | Cold chain only: 2–8°C badges, the allowed band and line on the temperature chart, refrigerated transport |

The semantic colours are used **only** for data and alerts. Each has a `-weak` tint (`#ECFDF5`, `#FFFBEB`, `#FEF2F2`) for the background of an alert row, and a `-line` tint (`#A7F3D0`, `#FDE68A`, `#FECACA`) for its border. Never use a semantic colour for decoration.

The accent colour appears in a few fixed places:
- the 3px rule at the top of the top bar;
- the active nav tab;
- the nurse's chat bubble (`--accent-weak` with an `--accent-line` border);
- the completed steps of the payment track;
- the courier step numbers;
- the budget bar.

Panel headers use `--bg` so they separate from the white body without a shadow. `--cold` has a `-weak` tint (`#F0F9FF`) and a `-line` tint (`#BAE6FD`).

## 3. Type

| Role | Family | Size / line-height | Weight | Tracking |
|---|---|---|---|---|
| Page title | Plus Jakarta Sans → Noto Sans Georgian | 18 / 28 | 650 | −0.02em |
| Section title | same | 14 / 22 | 650 | −0.01em |
| Body / UI | same | 13.5 / 22 | 450 | 0 |
| Label | same | 12 / 18 | 550, `--text-2` | 0 |
| Data | JetBrains Mono | 12.5 / 20 | 450, `tabular-nums` | 0 |
| KPI value | JetBrains Mono | 22 / 30 | 500, `tabular-nums` | −0.01em |

- Stack: `"Plus Jakarta Sans Variable", "Noto Sans Georgian Variable", system-ui, sans-serif`. Latin glyphs come from Jakarta; Georgian falls through to Noto Sans Georgian.
- Georgian has tall ascenders and descenders. Body line-height is never below 1.5 and heading line-height never below 1.35. Controls are sized with padding, never with a fixed `height` plus `overflow: hidden`.
- **Mono is mandatory** (`.mono`, `font-variant-numeric: tabular-nums`) for:
  - Solana transaction signatures, audit hashes, order, cart and waybill IDs, SKUs, GTIN and GS1 codes;
  - amounts in ₾ and tGEL;
  - temperatures, timestamps and counts in tables.
- Long hashes are shortened in the middle (`abcd…wxyz`, see `short()`), and the full value goes in `title`.

## 4. Space, radius, borders

- Spacing scale (px): 4, 8, 12, 16, 20, 24, 32 (`--s1`…`--s7`).
- Radius: `--r-sm` 4px (badges, inputs, buttons), `--r-md` 6px (panels, cards), `--r-lg` 8px (maximum).
- Panels: `background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-md)`.
- Panel header: 40px minimum, a bottom border, a section title on the left and actions on the right.
- Dense rows: 36px table rows, 8px × 12px cell padding.
- KPI strip: one bordered panel split by 1px vertical dividers. Not separate cards.

## 5. Motion

- `--t: 150ms ease-out`. Only `opacity`, `border-color`, `background-color` and `color` transition.
- Nothing moves on load and nothing animates without a user action, apart from the running-step indicator in the agent trace, which pulses in opacity.
- `prefers-reduced-motion: reduce` turns all transitions off.

## 6. Components

- **Badge** (`.badge.ok|warn|bad|info|neutral`): 4px radius, 1px `-line` border, `-weak` background and semantic text. Statuses, rails and cold-chain flags.
- **Button**:
  - `.btn` is the secondary style (white surface, `--border-strong`);
  - `.btn.primary` is teal and is used once per decision area;
  - `.btn.danger` has a red outline and is used for reject or refund;
  - `.btn.ghost` has no border.
  - Labels say exactly what happens ("დადასტურება და თანხის დაცვა"), never "Submit".
- **Segmented control** (`.seg`): bordered group; the active option gets `--accent-weak` and teal text.
- **Table** (`.table`): `--surface-2` header in 12px `--text-2`, hairline row separators, numbers right-aligned in mono.
- **Alert row** (`.alert.ok|warn|bad`): 3px left rule in the semantic colour, `-weak` background, a 1px `-line` border on the other sides.
- **Payment track**: four steps (ordered → escrow → delivered → settled), 1px connecting line; the final step takes its semantic colour.
- **Hash-chain badge**: monospace, shows the head hash of the audit chain. Click to verify; it turns `ok` or `bad` with the broken sequence number.

## 7. Screens

There is one job per screen. The nav order is procurement, shelf, delivery, control and audit.

1. **Procurement** (`შესყიდვა`). Split pane.
   - Left: the Georgian chat, with the nurse's messages, the agent's answers and the order report.
   - Right: the inspector, in three tabs. Only one tab's content is visible at a time.
     - *Steps*: one line per MCP tool call (dot, Georgian label, time). The tool name and JSON appear on click.
     - *Suppliers*: a price comparison table for each item, showing only the latest search.
     - *Firewall*: the verdict for each order, newest first. Only the rules that found a problem are shown; the rest are folded under "N rules passed". A block or prompt injection turns the tab's counter red.
2. **Shelf** (`თარო`). One table, lowest stock first: material, quantity on hand, a days-left bar, and −1/−10 buttons that update the bar immediately. The nav tab shows how many items run out within 15 days.
3. **Delivery** (`მიწოდება`). On the left, courier receiving in numbered steps: waybill (ASN) and its signature, GS1 scanning, the 2–8°C sensor profile and an optional photo. On the right, the verdict, the telemetry chart and the signature status.
4. **Control and audit** (`მართვა და აუდიტი`).
   - A KPI strip: budget, active escrow (tGEL), on-chain allowance, cold-chain compliance %.
   - The human-in-the-loop queue: purchase approvals, delivery reviews and TBC card confirmations.
   - Tabs: an orders table (Solana Explorer links in mono) and an audit log. The hash-chain badge is in the screen header.
