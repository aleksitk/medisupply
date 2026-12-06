import { useCallback, useMemo, useRef, useState } from "react";
import {
  api,
  encodePack,
  gel,
  gs1Gtin,
  gs1Serial,
  orderTitle,
  productName,
  SUPPLIER_KA,
  withNames,
  type DeliveryResult,
  type Evidence,
  type Order,
  type Scenario,
} from "../api.ts";
import { usePoll } from "../usePoll.ts";
import { TempChart } from "./TempChart.tsx";
import { PaymentTrack, short, TxLink } from "./ui.tsx";

/** What the courier's sensor recorded on the way (demo only — in real life the logger sends this itself). */
const PROFILES = [
  { id: "normal", label: "მთელი გზა 2–8°C" },
  { id: "spike", label: "10 წუთი ~9.5°C (კარის გაღება)" },
  { id: "breach", label: "40 წუთი 10–11°C" },
  { id: "severe", label: "გაგრილება გაფუჭდა, 14°C-მდე" },
  { id: "forged", label: "ყალბი ჩანაწერი (უცნობი სენსორი)" },
] as const;

/** What physically arrives (demo only — in real life the boxes are just on the table). */
const SCENARIOS: Array<{ id: Scenario; label: string }> = [
  { id: "complete", label: "ყველაფერი სწორად ჩამოვა" },
  { id: "missing", label: "ერთი ყუთი არ ჩამოვა" },
  { id: "short_expiry", label: "ერთ ყუთს ვადა 2 თვეში გასდის" },
  { id: "wrong_item", label: "ერთი ყუთი სხვა პროდუქტი იქნება" },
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

  const cold = !!selected?.cart.body.requiresColdChain;
  const name = (sku: string) => productName(selected, sku);
  const verdictTone = !result
    ? ""
    : result.settlement.hold
      ? "warn"
      : result.settlement.releaseTetri === 0
        ? "bad"
        : result.settlement.refundTetri > 0
          ? "warn"
          : "ok";

  if (deliverable.length === 0 && !result)
    return (
      <section className="panel">
        {error && <p className="alert bad">პოლიტიკის სერვისი არ პასუხობს.</p>}
        <p className="empty">მისაღები შეკვეთა არ არის. როცა შეკვეთის თანხა დაცულია (escrow), ის აქ გამოჩნდება.</p>
      </section>
    );

  return (
    <div className="delivery">
      {/* ---------- demo controls: what suppliers, couriers and sensors do in real life ---------- */}
      {selected && (
        <section className="demo">
          <header className="demo-head">
            <strong>სიმულაცია</strong>
            <span className="muted">რეალურად ამას მომწოდებელი, კურიერი და სენსორი აკეთებს. აქ ხელით ვაყენებთ, რომ დემოში ყველა შემთხვევა ვაჩვენოთ.</span>
          </header>
          <div className="demo-grid">
            <div className="demo-cell">
              <span className="label">რა ჩამოვა</span>
              <select value={scenario} onChange={(e) => setScenario(e.target.value as Scenario)} aria-label="რა ჩამოვა">
                {SCENARIOS.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
              <button className="btn" disabled={busy !== ""} onClick={dispatch}>
                {busy === "dispatch" ? "იგზავნება…" : asn ? "ხელახლა გამოგზავნა" : "მომწოდებელმა გამოაგზავნა"}
              </button>
            </div>
            <div className="demo-cell">
              <span className="label">ყუთები მაგიდაზე (დააჭირე = დასკანერება)</span>
              {boxes.length === 0 ? (
                <p className="muted small">{physical[id] ? "მაგიდაზე არაფერია: არცერთი ყუთი არ ჩამოვიდა." : "ჯერ გამოაგზავნე ტვირთი."}</p>
              ) : (
                <>
                  <div className="box-grid">
                    {boxes.map((code, i) => {
                      const done = myScans.includes(code);
                      const sku = skuByGtin.get(gs1Gtin(code) ?? "");
                      return (
                        <button key={code + i} className={done ? "box done" : "box"} onClick={() => addScan(code)} title={code}>
                          <span>ყუთი {i + 1}</span>
                          <small>{sku ? name(sku) : "უცნობი პროდუქტი"}</small>
                        </button>
                      );
                    })}
                  </div>
                  <button className="btn ghost sm" onClick={() => boxes.forEach((c) => !myScans.includes(c) && addScan(c))}>
                    ყველას დასკანერება
                  </button>
                </>
              )}
            </div>
            {cold && (
              <div className="demo-cell">
                <span className="label">რა ჩაწერა სენსორმა გზაში</span>
                <select value={profile} onChange={(e) => setProfile(e.target.value)} aria-label="სენსორის ჩანაწერი">
                  {PROFILES.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        </section>
      )}

      <section className="panel courier">
        <header className="panel-head">
          <h2>მიღება</h2>
          <div className="panel-actions">
            {deliverable.length > 0 && (
              <select className="order-select" value={selected?.id} onChange={(e) => setOrderId(e.target.value)} aria-label="შეკვეთა">
                {deliverable.map((o) => (
                  <option key={o.id} value={o.id}>
                    {SUPPLIER_KA[o.cart.body.supplierId]}: {orderTitle(o)}, {gel(o.amountTetri)}
                    {o.status === "disputed" ? " (განმეორებით)" : ""}
                  </option>
                ))}
              </select>
            )}
          </div>
        </header>
        {error && <p className="alert bad">პოლიტიკის სერვისი არ პასუხობს.</p>}

        <div className="courier-grid">
          {selected && (
            <div className="courier-steps">
              <section className="cstep">
                <h3>
                  <span className="mono">1</span>რა შევუკვეთეთ
                </h3>
                <ul className="lines">
                  {selected.cart.body.lines.map((l) => (
                    <li key={l.sku}>
                      <span>{name(l.sku)}</span>
                      <span className="muted">
                        <span className="mono">{l.quantityPacks}</span> შეფ.
                      </span>
                    </li>
                  ))}
                </ul>
                {cold && <span className="badge cold">2–8°C, ტემპერატურას სისტემა სენსორით ამოწმებს</span>}
              </section>

              <section className="cstep">
                <h3>
                  <span className="mono">2</span>ზედნადები
                </h3>
                {asn ? (
                  <>
                    <p>
                      მომწოდებელმა ხელმოწერილი ზედნადები გამოგზავნა: <span className="mono">{asn.body.packs.length}</span> შეფუთვა.{" "}
                      <span className="t-ok">ხელმოწერა ნამდვილია.</span>
                    </p>
                    <details className="asn">
                      <summary>
                        ზედნადები № <span className="mono">{asn.body.waybillNumber}</span>, სერიები და ვადები
                      </summary>
                      <table className="table compact">
                        <thead>
                          <tr>
                            <th>პროდუქტი</th>
                            <th>სერია</th>
                            <th>ვადა</th>
                          </tr>
                        </thead>
                        <tbody>
                          {asn.body.packs.map((p) => (
                            <tr key={p.serial}>
                              <td>{name(p.sku)}</td>
                              <td className="mono">{p.lot}</td>
                              <td className="mono">{p.expiry}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </details>
                  </>
                ) : (
                  <p className="muted">ზედნადები ჯერ არ მოსულა. მომწოდებელი მას ტვირთის გაგზავნისას აგზავნის.</p>
                )}
              </section>

              <section className="cstep">
                <h3>
                  <span className="mono">3</span>დაასკანერე ჩამოსული ყუთები
                </h3>
                <form
                  className="inline-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    addScan(manual);
                    setManual("");
                    scanInput.current?.focus();
                  }}
                >
                  <input
                    ref={scanInput}
                    className="grow"
                    value={manual}
                    onChange={(e) => setManual(e.target.value)}
                    placeholder="მიიტანე სკანერი ყუთის შტრიხკოდთან"
                    aria-label="შტრიხკოდი"
                  />
                  <button className="btn">დამატება</button>
                </form>
                <ul className="scan-progress">
                  {progress.map((p) => (
                    <li key={p.sku} className={p.scanned >= p.expected ? "t-ok" : ""}>
                      <span>{name(p.sku)}</span>
                      <span className="mono">
                        {p.scanned} / {p.expected}
                      </span>
                    </li>
                  ))}
                  {unknownScans > 0 && (
                    <li className="t-bad">
                      <span>შეუკვეთავი ან ზედნადებში არარსებული</span>
                      <span className="mono">{unknownScans}</span>
                    </li>
                  )}
                </ul>
                <p className="muted small">რაოდენობას, სერიას და ვადას სკანირება ამოწმებს. ზედნადებთან და შეკვეთასთან შედარებას სისტემა თვითონ აკეთებს.</p>
              </section>

              <section className="cstep">
                <h3>
                  <span className="mono">4</span>ფოტო, თუ რამე დაზიანებულია
                </h3>
                <input className="file" type="file" accept="image/*" onChange={async (e) => setPhoto(e.target.files?.[0] ? await toJpeg(e.target.files[0]) : null)} />
                {photo && <img className="photo" src={photo.preview} alt="მიღების ფოტო" />}
              </section>

              <div className="submit-row">
                <button className="btn primary wide" disabled={!selected || busy !== "" || (myScans.length === 0 && !photo)} onClick={submit}>
                  {busy === "deliver" ? "მოწმდება…" : "მიღების დადასტურება"}
                </button>
                {myScans.length === 0 && !photo && <p className="muted small">ჯერ დაასკანერე ყუთები.</p>}
                {err && <p className="alert bad">{err}</p>}
              </div>
            </div>
          )}

          <div className="courier-proof">
            {!result && selected && (
              <p className="empty">
                დადასტურების შემდეგ აქ გამოჩნდება: რა მიიღეს, როგორ იმგზავრა ტემპერატურამ და ვის გადაეცა თანხა. ყველაფერს სისტემა თვითონ ამოწმებს.
              </p>
            )}
            {result && (
              <div className="stack">
                <div className={`verdict v-${verdictTone}`}>
                  <h3>
                    {result.settlement.hold
                      ? result.coldChain?.zone === "review"
                        ? "თანხა შეჩერებულია: ექიმმა ან ფარმაცევტმა უნდა გადაწყვიტოს"
                        : "თანხა შეჩერებულია, საჭიროა ადამიანის განხილვა"
                      : result.settlement.refundTetri > 0 && result.settlement.releaseTetri === 0
                        ? "თანხა დაუბრუნდა კლინიკას"
                        : result.settlement.refundTetri > 0
                          ? "ნაწილობრივი ანგარიშსწორება"
                          : "მომწოდებელს გადაეცა სრული თანხა"}
                  </h3>
                  <dl className="facts">
                    {result.settlement.hold ? (
                      <div>
                        <dt>დაცულია</dt>
                        <dd className="t-warn">{gel(result.amountTetri)}</dd>
                      </div>
                    ) : (
                      <>
                        <div>
                          <dt>მომწოდებელს</dt>
                          <dd>{gel(result.settlement.releaseTetri)}</dd>
                        </div>
                        <div>
                          <dt>კლინიკას დაუბრუნდა</dt>
                          <dd className={result.settlement.refundTetri > 0 ? "t-bad" : ""}>{gel(result.settlement.refundTetri)}</dd>
                        </div>
                      </>
                    )}
                    {result.explorer.settle && (
                      <div>
                        <dt>Solana ტრანზაქცია</dt>
                        <dd>
                          <TxLink url={result.explorer.settle} />
                        </dd>
                      </div>
                    )}
                  </dl>
                  <PaymentTrack order={result} size="lg" />
                </div>

                <ul className="alerts">
                  {result.settlement.reasons.map((r) => (
                    <li key={r} className={`alert ${verdictTone || "neutral"}`}>
                      {withNames(result, r)}
                    </li>
                  ))}
                </ul>

                {result.receiving && (
                  <div>
                    <p className="label">მიღება</p>
                    <table className="table compact">
                      <thead>
                        <tr>
                          <th>პროდუქტი</th>
                          <th className="r">შეკვეთილი</th>
                          <th className="r">ზედნადებში</th>
                          <th className="r">დასკანერდა</th>
                          <th className="r">მიღებულია</th>
                        </tr>
                      </thead>
                      <tbody>
                        {result.receiving.lines.map((l) => (
                          <tr key={l.sku}>
                            <td>{productName(result, l.sku)}</td>
                            <td className="r mono">{l.expectedPacks}</td>
                            <td className="r mono">{l.declaredPacks ?? "—"}</td>
                            <td className="r mono">{l.scannedPacks}</td>
                            <td className={`r mono ${l.acceptedPacks < l.expectedPacks ? "t-warn" : "t-ok"}`}>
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
                    <p className="label">ტემპერატურა გზაში (სენსორის ხელმოწერილი ჩანაწერებით)</p>
                    {evidence?.sensorLog && <TempChart readings={evidence.sensorLog.readings} range={result.coldChain.range} />}
                    <dl className="facts">
                      <div>
                        <dt>2–8°C-ს გარეთ</dt>
                        <dd className={result.coldChain.zone === "ok" ? "t-ok" : result.coldChain.zone === "review" ? "t-warn" : "t-bad"}>{result.coldChain.breachMinutes} წთ</dd>
                      </div>
                      <div>
                        <dt>მაქსიმუმი</dt>
                        <dd>{result.coldChain.maxTemperatureC ?? "—"}°C</dd>
                      </div>
                      <div>
                        <dt>სენსორის ხელმოწერები</dt>
                        <dd className={result.coldChain.signaturesValid ? "t-ok text" : "t-bad text"}>
                          {result.coldChain.signaturesValid ? `${result.coldChain.readings} ჩანაწერი, ნამდვილია` : "ყალბია"}
                        </dd>
                      </div>
                    </dl>
                    <p className="muted small">
                      წესი: {result.coldChain.range.okMinutes} წუთამდე დასაშვებია, {result.coldChain.range.okMinutes}–{result.coldChain.range.reviewMinutes} წუთი ექიმი წყვეტს, მეტი ან {result.coldChain.range.hardMaxC}°C-ზე მაღლა თანხა ბრუნდება.
                    </p>
                  </div>
                )}

                {evidence && (
                  <p className="muted small" title={evidence.evidenceHash}>
                    მტკიცებულების hash{result.rail !== "tbc_sandbox" ? " (ჩაწერილია Solana-ზე)" : ""}: <span className="mono">{short(evidence.evidenceHash, 10, 6)}</span>
                  </p>
                )}

                {result.vision != null && (
                  <details className="trace-json">
                    <summary>ფოტოს ანალიზის დეტალები</summary>
                    <pre className="mono">{JSON.stringify(result.vision, null, 2)}</pre>
                  </details>
                )}
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
