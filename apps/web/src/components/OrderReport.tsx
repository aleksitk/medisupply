import { Status, Tag } from "./ui.tsx";
import type { OrderStatus } from "../api.ts";
export type ReportLine = {
  sku: string;
  nameKa: string;
  pack: string;
  unitsPerPack: number;
  quantityPacks: number;
  totalUnits: number;
  unit: string;
  packPriceGel: number;
  unitPriceGel: number;
  lineTotalGel: number;
  expiryDate: string;
  shelfLifeMonths: number;
  deliveryDays: number;
  coldChain: boolean;
  calc: {
    perOperation: number;
    perMonthMin: number;
    perMonthMax: number;
    dataSource: string;
    plannedOperations: number;
    expectedUse: number;
    bufferPercent: number;
    target: number;
    onHand: number;
    toOrder: number;
    packsNeeded: number;
    surplusUnits: number;
    deviationPacks: number;
  } | null;
};

export type Report = {
  supplierName: string;
  totalGel: number;
  requiresColdChain: boolean;
  deliverBy: string;
  lines: ReportLine[];
};

const UNIT_KA: Record<string, string> = { pair: "წყვ.", piece: "ც.", pack: "შეფ.", liter: "ლ", kit: "ნაკ." };
const SOURCE_KA: Record<string, string> = { clinic: "კლინიკის მონაცემი", estimate: "შეფასება", "team-assumption": "გუნდის დაშვება" };
const n = (v: number, d = 2) => v.toLocaleString("ka-GE", { maximumFractionDigits: d });

/** Exact order lines + how each quantity was calculated. All numbers come from code, not the LLM. */
export function OrderReport({ report, status }: { report: Report; status?: string }) {
  return (
    <div className="report">
      <div className="report-head">
        <strong>{report.supplierName}</strong>
        {report.requiresColdChain && <Tag tone="cold">მაცივრიანი ტრანსპორტი, 2–8°C</Tag>}
        {status && <Status status={status as OrderStatus} />}
        <span className="report-total mono">{n(report.totalGel)} ₾</span>
      </div>
      <table className="table compact">
        <thead>
          <tr>
            <th>პროდუქტი</th>
            <th className="r">რაოდენობა</th>
            <th className="r">შეფ. ფასი</th>
            <th className="r">ჯამი</th>
            <th>ვარგისია</th>
          </tr>
        </thead>
        <tbody>
          {report.lines.map((l) => {
            const u = UNIT_KA[l.unit] ?? l.unit;
            return (
              <tr key={l.sku}>
                <td title={`${l.sku}, ${l.pack}`}>{l.nameKa}</td>
                <td className="r">
                  <span className="mono">{l.quantityPacks}</span> შეფ.{" "}
                  <span className="muted">
                    (<span className="mono">{n(l.totalUnits, 0)}</span> {u})
                  </span>
                </td>
                <td className="r mono">{n(l.packPriceGel)} ₾</td>
                <td className="r mono">
                  <strong>{n(l.lineTotalGel)} ₾</strong>
                </td>
                <td className={l.shelfLifeMonths < 12 ? "mono t-warn" : "mono"}>{l.expiryDate}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <details className="calc">
        <summary>როგორ დაითვალა</summary>
        <ol>
          {report.lines.map((l) => {
            const c = l.calc;
            const u = UNIT_KA[l.unit] ?? l.unit;
            if (!c) return <li key={l.sku}>{l.nameKa}: პროგნოზი არ არის — რაოდენობა მითითებით.</li>;
            return (
              <li key={l.sku}>
                <b>{l.nameKa}</b>
                <div className="formula tnum">
                  <small>
                    {l.sku}, {l.pack}; {n(l.unitPriceGel)} ₾/{u}; მიწოდება {l.deliveryDays} დღეში; ვარგისია ~{l.shelfLifeMonths} თვე
                    {l.coldChain ? "; 2–8°C" : ""}
                  </small>
                  <span>
                    ნორმა: {n(c.perOperation, 3)} {u}/ოპერაცია{" "}
                    <small>
                      (თვეში {c.perMonthMin}–{c.perMonthMax} {u}, დაახლ. 110 ოპერაციაზე; წყარო: {SOURCE_KA[c.dataSource] ?? c.dataSource})
                    </small>
                  </span>
                  <span>
                    მოსალოდნელი ხარჯი: {n(c.perOperation, 3)} × {c.plannedOperations} ოპ. = <b>{n(c.expectedUse, 0)}</b>
                  </span>
                  <span>
                    + {c.bufferPercent}% რეზერვი = <b>{n(c.target, 0)}</b>
                  </span>
                  <span>
                    − თაროზე {n(c.onHand, 0)} = საჭირო <b>{n(c.toOrder, 0)}</b> {u}
                  </span>
                  <span>
                    ÷ {l.unitsPerPack} შეფუთვაში → {c.packsNeeded} შეფ. ({n(c.packsNeeded * l.unitsPerPack, 0)} {u}, ზედმეტი{" "}
                    {n(c.packsNeeded * l.unitsPerPack - c.toOrder, 0)})
                  </span>
                  {c.deviationPacks !== 0 && (
                    <span className="t-warn">
                      შეკვეთილია {l.quantityPacks} შეფ. — პროგნოზისგან {c.deviationPacks > 0 ? "+" : ""}
                      {c.deviationPacks} შეფ.
                    </span>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      </details>
    </div>
  );
}
