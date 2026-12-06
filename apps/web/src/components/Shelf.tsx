import { useCallback, useState } from "react";
import { api, type ShelfItem } from "../api.ts";
import { usePoll } from "../usePoll.ts";

const UNIT: Record<string, string> = { pair: "წყვ.", piece: "ც.", pack: "შეფ.", liter: "ლ", kit: "ნაკ." };
export const LOW_DAYS = 10;
export const WATCH_DAYS = 15;

/**
 * Smart-shelf simulator: taking items lowers the stock the agent sees.
 * The bar updates immediately (optimistic), then the next poll confirms it.
 */
export function Shelf() {
  const load = useCallback(() => api.shelf(), []);
  const [items, error, reload] = usePoll<ShelfItem[]>(load, 5000);
  const [local, setLocal] = useState<Record<string, number>>({});
  const [err, setErr] = useState<string | null>(null);

  async function take(it: ShelfItem, qty: number) {
    setLocal((l) => ({ ...l, [it.itemKey]: Math.max(0, (l[it.itemKey] ?? it.onHand) - qty) }));
    setErr(null);
    try {
      await api.take(it.itemKey, qty);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setLocal((l) => {
        const { [it.itemKey]: _, ...rest } = l;
        return rest;
      });
      reload();
    }
  }

  const rows = [...(items ?? [])]
    .map((it) => {
      const onHand = local[it.itemKey] ?? it.onHand;
      const perDay = it.perMonthAverage / 30;
      const daysLeft = local[it.itemKey] != null && perDay > 0 ? Math.floor(onHand / perDay) : it.daysLeft;
      return { ...it, onHand, daysLeft };
    })
    .sort((a, b) => a.daysLeft - b.daysLeft);
  const low = rows.filter((r) => r.daysLeft < WATCH_DAYS).length;

  return (
    <div className="page narrow">
      <div className="screen-head">
        <div>
          <h1>თარო</h1>
          <p className="muted">რამდენი მასალაა და რამდენ დღეს ეყოფა. აიღე მასალა, და აგენტი შემდეგ შეკვეთაში ამას გაითვალისწინებს.</p>
        </div>
        <span className={low ? "badge warn" : "badge ok"}>{low ? `${low} მასალა მთავრდება` : "მარაგი საკმარისია"}</span>
      </div>

      {error && <p className="alert bad">მარაგი ვერ ჩაიტვირთა. აგენტის სერვისი არ პასუხობს.</p>}
      {err && <p className="alert bad">{err}</p>}

      <section className="panel">
        <table className="table shelf-table">
          <thead>
            <tr>
              <th>მასალა</th>
              <th className="r">თაროზე</th>
              <th>ეყოფა</th>
              <th className="r">აიღე</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((it) => {
              const tone = it.daysLeft < LOW_DAYS ? "bad" : it.daysLeft < WATCH_DAYS ? "warn" : "ok";
              const unit = UNIT[it.unit] ?? it.unit;
              return (
                <tr key={it.itemKey}>
                  <td>
                    <span className="shelf-name">{it.nameKa}</span>
                    <span className="muted small">
                      თვეში დაახლ. <span className="mono">{Math.round(it.perMonthAverage)}</span> {unit}
                    </span>
                  </td>
                  <td className="r">
                    <span className="mono">{it.onHand}</span> <span className="muted">{unit}</span>
                  </td>
                  <td className="days-cell">
                    <div className={`meter m-${tone}`} aria-hidden>
                      <span style={{ width: `${Math.min(100, (it.daysLeft / 30) * 100)}%` }} />
                    </div>
                    <span className={`t-${tone}`}>
                      <span className="mono">{it.daysLeft}</span> დღე
                    </span>
                  </td>
                  <td className="r">
                    <span className="shelf-take">
                      <button className="btn xs" onClick={() => take(it, 1)} disabled={it.onHand === 0} aria-label={`აიღე 1 ${it.nameKa}`}>
                        <span className="mono">−1</span>
                      </button>
                      <button className="btn xs" onClick={() => take(it, 10)} disabled={it.onHand === 0} aria-label={`აიღე 10 ${it.nameKa}`}>
                        <span className="mono">−10</span>
                      </button>
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
      <p className="muted small foot-note">ბარი 30 დღის მარაგს აჩვენებს. 10 დღეზე ნაკლები წითელია, 15-ზე ნაკლები ყვითელი.</p>
    </div>
  );
}
