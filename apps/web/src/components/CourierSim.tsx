import { useCallback, useMemo, useRef, useState } from "react";
import {
  api,
  encodePack,
  gel,
  gs1Gtin,
  gs1Serial,
  SUPPLIER_KA,
  type DeliveryResult,
  type Evidence,
  type Order,
  type Scenario,
} from "../api.ts";
import { usePoll } from "../usePoll.ts";
import { TempChart } from "./TempChart.tsx";
import { PaymentTrack } from "./ui.tsx";

const PROFILES = [
  { id: "normal", label: "ნორმალური", hint: "მთელი გზა 2–8°C" },
  { id: "spike", label: "მოკლე გათბობა", hint: "10 წუთი ~9.5°C (კარის გაღება) → დასაშვებია" },
  { id: "breach", label: "საშუალო დარღვევა", hint: "40 წუთი 10–11°C → ექიმი წყვეტს" },
  { id: "severe", label: "მძიმე დარღვევა", hint: "გაგრილება გაფუჭდა, 14°C-მდე → თანხა ბრუნდება" },
  { id: "forged", label: "ყალბი ჩანაწერი", hint: "ხელმოწერილია უცნობი მოწყობილობით" },
] as const;

const SCENARIOS: Array<{ id: Scenario; label: string }> = [
  { id: "complete", label: "ყველაფერი სწორად" },
  { id: "missing", label: "ერთი ყუთი არ ჩამოვიდა" },
  { id: "short_expiry", label: "ერთ ყუთს ვადა 2 თვეში გასდის" },
  { id: "wrong_item", label: "ერთი ყუთი სხვა პროდუქტია" },
];

/** Shrink the photo in the browser so the upload stays small (max 1280 px, JPEG). */
async function toJpeg(file: File): Promise<{ base64: string; mimeType: string; preview: string }> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1280 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const preview = canvas.toDataURL("image/jpeg", 0.85);
  return { base64: preview.split(",")[1]!, mimeType: "image/jpeg", preview };
}

export function CourierSim() {
  const load = useCallback(() => api.orders(), []);
  const [orders, error, reload] = usePoll<Order[]>(load, 4000);
  const deliverable = orders?.filter((o) => o.status === "escrow_locked" || o.status === "disputed") ?? [];

  const [orderId, setOrderId] = useState("");
  const selected = deliverable.find((o) => o.id === orderId) ?? deliverable[0];

  // simulated "boxes on the table" per order (what physically arrived)
  const [physical, setPhysical] = useState<Record<string, string[]>>({});
  const [scenario, setScenario] = useState<Scenario>("complete");
  const [scans, setScans] = useState<Record<string, string[]>>({});
  const [manual, setManual] = useState("");
  const [profile, setProfile] = useState<string>("normal");
  const [photo, setPhoto] = useState<Awaited<ReturnType<typeof toJpeg>> | null>(null);
  const [busy, setBusy] = useState<"" | "dispatch" | "deliver">("");
  const [result, setResult] = useState<DeliveryResult | null>(null);
  const [evidence, setEvidence] = useState<Evidence | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const scanInput = useRef<HTMLInputElement>(null);

  const id = selected?.id ?? "";
  const asn = selected?.asn ?? null;
  const myScans = scans[id] ?? [];
  const boxes = physical[id] ?? (asn ? asn.body.packs.map(encodePack) : []);
  const skuByGtin = useMemo(() => new Map((asn?.body.packs ?? []).map((p) => [p.gtin, p.sku])), [asn]);

  const addScan = (code: string) => {
    const c = code.trim();
    if (!c || !id) return;
    setScans((s) => ({ ...s, [id]: [...(s[id] ?? []), c] }));
  };

  async function dispatch() {
    if (!selected) return;
    setBusy("dispatch");
    setErr(null);
    try {
      const r = await api.dispatch(selected.id, scenario);
      setPhysical((p) => ({ ...p, [selected.id]: r.physical }));
      setScans((s) => ({ ...s, [selected.id]: [] }));
      reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy("");
    }
  }

  async function submit() {
    if (!selected) return;
    setBusy("deliver");
    setErr(null);
    setResult(null);
    setEvidence(null);
    try {
      const r = await api.deliver(selected.id, profile, photo ? { base64: photo.base64, mimeType: photo.mimeType } : null, myScans);
      setResult(r);
      setEvidence(await api.evidence(selected.id).catch(() => null));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy("");
    }
  }

  // live progress per SKU (display only — the policy service decides)
  const progress = (selected?.cart.body.lines ?? []).map((l) => {
    const seen = new Set<string>();
    let n = 0;
    for (const c of myScans) {
      const key = `${gs1Gtin(c)}|${gs1Serial(c) ?? c}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (skuByGtin.get(gs1Gtin(c) ?? "") === l.sku) n++;
    }
    return { sku: l.sku, expected: l.quantityPacks, scanned: n };
  });
  const unknownScans = myScans.filter((c) => !skuByGtin.has(gs1Gtin(c) ?? "")).length;

  return (
    <div className="delivery">
      <section className="form">
        {error && <p className="notice bad">შეკვეთების სერვისი არ პასუხობს.</p>}

        <fieldset>
          <legend>1. შეკვეთა</legend>
          {deliverable.length === 0 ? (
            <p className="empty-state">მისაღები შეკვეთა არ არის. ჯერ შეუკვეთე რამე „მარაგის შევსებიდან“.</p>
          ) : (
            <select value={selected?.id} onChange={(e) => setOrderId(e.target.value)}>
              {deliverable.map((o) => (
                <option key={o.id} value={o.id}>
                  {SUPPLIER_KA[o.cart.body.supplierId]}, {gel(o.amountTetri)}
                  {o.cart.body.requiresColdChain ? ", ცივი ჯაჭვი" : ""}
                  {o.status === "disputed" ? " (განმეორებითი შემოწმება)" : ""} — {o.id}
                </option>
              ))}
            </select>
          )}
          {selected && (
            <ul className="plain muted">
              {selected.cart.body.lines.map((l) => (
                <li key={l.sku}>
                  {l.sku}: შეკვეთილია {l.quantityPacks} შეფუთვა
                </li>
              ))}
            </ul>
          )}
        </fieldset>

        {selected && (
          <fieldset>
            <legend>2. ზედნადები მომწოდებლისგან</legend>
            {asn ? (
              <details className="asn">
                <summary>
                  ზედნადები № {asn.body.waybillNumber}: {asn.body.packs.length} შეფუთვა, ხელმოწერილია მომწოდებლის მიერ
                </summary>
                <table className="report-table">
                  <thead>
                    <tr>
                      <th>SKU</th>
                      <th>სერია (LOT)</th>
                      <th>ვადა</th>
                      <th>სერიული №</th>
                    </tr>
                  </thead>
                  <tbody>
                    {asn.body.packs.map((p) => (
                      <tr key={p.serial}>
                        <td>{p.sku}</td>
                        <td>{p.lot}</td>
                        <td>{p.expiry}</td>
                        <td>{p.serial}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </details>
            ) : (
              <p className="muted">მომწოდებელს ზედნადები ჯერ არ გამოუგზავნია.</p>
            )}
            <div className="row wrap">
              <select value={scenario} onChange={(e) => setScenario(e.target.value as Scenario)} aria-label="რა ჩამოვა რეალურად">
                {SCENARIOS.map((s) => (
                  <option key={s.id} value={s.id}>
                    სიმულაცია: {s.label}
                  </option>
                ))}
              </select>
              <button className="btn secondary" disabled={busy !== ""} onClick={dispatch}>
                {busy === "dispatch" ? "იგზავნება…" : asn ? "თავიდან გამოგზავნა" : "მომწოდებელი აგზავნის"}
              </button>
            </div>
          </fieldset>
        )}

        {selected && (
          <fieldset>
            <legend>3. ყუთების სკანირება</legend>
            <form
              className="row scan-row"
              onSubmit={(e) => {
                e.preventDefault();
                addScan(manual);
                setManual("");
                scanInput.current?.focus();
              }}
            >
              <input
                ref={scanInput}
                className="scan-input"
                value={manual}
                onChange={(e) => setManual(e.target.value)}
                placeholder="დაასკანერე სკანერით ან ჩაწერე GS1 კოდი"
                aria-label="GS1 კოდი"
              />
              <button className="btn secondary">დამატება</button>
            </form>
            {boxes.length > 0 && (
              <div className="boxes">
                <span className="muted">მაგიდაზე {boxes.length} ყუთია (სიმულაცია). დააჭირე ყუთს, რომ „დაასკანერო“:</span>
                <div className="box-grid">
                  {boxes.map((code, i) => {
                    const done = myScans.includes(code);
                    return (
                      <button key={code + i} className={done ? "box done" : "box"} onClick={() => addScan(code)} title={code}>
                        ყუთი {i + 1}
                        <small>{skuByGtin.get(gs1Gtin(code) ?? "") ?? "?"}</small>
                      </button>
                    );
                  })}
                </div>
                <button className="link-btn" onClick={() => boxes.forEach((c) => !myScans.includes(c) && addScan(c))}>
                  ყველას დასკანერება
                </button>
              </div>
            )}
            {myScans.length > 0 && (
              <ul className="progress">
                {progress.map((p) => (
                  <li key={p.sku} className={p.scanned >= p.expected ? "ok" : ""}>
                    {p.sku}: {p.scanned} / {p.expected}
                  </li>
                ))}
                {unknownScans > 0 && <li className="bad">ზედნადებში არ არის: {unknownScans}</li>}
              </ul>
            )}
          </fieldset>
        )}

        {selected?.cart.body.requiresColdChain && (
          <fieldset>
            <legend>4. ტრანსპორტის ტემპერატურა</legend>
            <div className="choices" role="radiogroup">
              {PROFILES.map((p) => (
                <label key={p.id} className={profile === p.id ? "choice on" : "choice"}>
                  <input type="radio" name="profile" value={p.id} checked={profile === p.id} onChange={() => setProfile(p.id)} />
                  <span>
                    {p.label}
                    <small>{p.hint}</small>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        )}

        {selected && (
          <fieldset>
            <legend>{selected.cart.body.requiresColdChain ? "5" : "4"}. ფოტო (არასავალდებულო)</legend>
            <p className="muted">საჭიროა მხოლოდ თუ რამე დაზიანებულია. რაოდენობას და ვადას სკანირება ამოწმებს.</p>
            <input type="file" accept="image/*" onChange={async (e) => setPhoto(e.target.files?.[0] ? await toJpeg(e.target.files[0]) : null)} />
            {photo && <img className="photo" src={photo.preview} alt="მიღების ფოტო" />}
          </fieldset>
        )}

        <button className="btn primary wide" disabled={!selected || busy !== "" || (myScans.length === 0 && !photo)} onClick={submit}>
          {busy === "deliver" ? "მოწმდება…" : "მიღების დადასტურება"}
        </button>
        {selected && myScans.length === 0 && !photo && <p className="muted center">დაასკანერე ყუთები ან დაურთე ფოტო.</p>}
        {err && <p className="notice bad">{err}</p>}
      </section>

      <section className="outcome">
        {!result && <p className="empty-state">შედეგი აქ გამოჩნდება: რა მიიღეს, ტემპერატურა და ვის გადაეცა თანხა.</p>}
        {result && (
          <div className="stack">
            <div className={`verdict ${result.settlement.hold ? "warn" : result.settlement.releaseTetri === 0 ? "bad" : result.settlement.refundTetri > 0 ? "warn" : "good"}`}>
              <h2>
                {result.settlement.hold
                  ? result.coldChain?.zone === "review"
                    ? "თანხა შეჩერებულია: ექიმმა ან ფარმაცევტმა უნდა გადაწყვიტოს"
                    : "თანხა შეჩერებულია, საჭიროა ადამიანის განხილვა"
                  : result.settlement.refundTetri > 0 && result.settlement.releaseTetri === 0
                    ? `${gel(result.settlement.refundTetri)} დაუბრუნდა კლინიკას`
                    : result.settlement.refundTetri > 0
                      ? `მომწოდებელს ${gel(result.settlement.releaseTetri)}, კლინიკას დაუბრუნდა ${gel(result.settlement.refundTetri)}`
                      : `მომწოდებელს გადაეცა ${gel(result.settlement.releaseTetri)}`}
              </h2>
              <PaymentTrack order={result} size="lg" />
              {result.explorer.settle && (
                <a href={result.explorer.settle} target="_blank" rel="noreferrer">
                  ტრანზაქციის ნახვა Solana Explorer-ში
                </a>
              )}
            </div>
            <ul className="plain">
              {result.settlement.reasons.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
            {result.receiving && (
              <div>
                <p className="label">მიღება: შეკვეთა / ზედნადები / სკანირება</p>
                <table className="report-table">
                  <thead>
                    <tr>
                      <th>SKU</th>
                      <th>შეკვეთილი</th>
                      <th>ზედნადებში</th>
                      <th>დასკანერდა</th>
                      <th>მიღებულია</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.receiving.lines.map((l) => (
                      <tr key={l.sku} className={l.acceptedPacks < l.expectedPacks ? "warn-text" : ""}>
                        <td>{l.sku}</td>
                        <td>{l.expectedPacks}</td>
                        <td>{l.declaredPacks ?? "—"}</td>
                        <td>{l.scannedPacks}</td>
                        <td>
                          <strong>{l.acceptedPacks}</strong>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {result.coldChain && (
              <div>
                <p className="label">ტემპერატურა გზაში</p>
                {evidence?.sensorLog && <TempChart readings={evidence.sensorLog.readings} range={result.coldChain.range} />}
                <p className="muted">
                  {result.coldChain.readings} ჩანაწერი, ხელმოწერები {result.coldChain.signaturesValid ? "ნამდვილია" : "არ არის ნამდვილი"}.
                  დასაშვებს გარეთ: {result.coldChain.breachMinutes} წუთი (OK ≤ {result.coldChain.range.okMinutes}, განხილვა ≤ {result.coldChain.range.reviewMinutes}).
                  მაქსიმუმი: {result.coldChain.maxTemperatureC ?? "—"}°C (ზღვარი {result.coldChain.range.hardMaxC}°C).
                </p>
              </div>
            )}
            {result.vision != null && (
              <details>
                <summary>ფოტოს ანალიზის დეტალები</summary>
                <pre>{JSON.stringify(result.vision, null, 2)}</pre>
              </details>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
