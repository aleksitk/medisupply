import { useCallback, useState } from "react";
import { api, gel, SUPPLIER_KA, type DeliveryResult, type Evidence, type Order } from "../api.ts";
import { PaymentTrack } from "./ui.tsx";
import { usePoll } from "../usePoll.ts";
import { TempChart } from "./TempChart.tsx";

const PROFILES = [
  { id: "normal", label: "ნორმალური", hint: "მთელი გზა 2–8°C" },
  { id: "spike", label: "მოკლე გათბობა", hint: "10 წუთი ~9.5°C (კარის გაღება) → დასაშვებია" },
  { id: "breach", label: "საშუალო დარღვევა", hint: "40 წუთი 10–11°C → ექიმი წყვეტს" },
  { id: "severe", label: "მძიმე დარღვევა", hint: "გაგრილება გაფუჭდა, 14°C-მდე → თანხა ბრუნდება" },
  { id: "forged", label: "ყალბი ჩანაწერი", hint: "ხელმოწერილია უცნობი მოწყობილობით" },
] as const;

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
  const [orders, error] = usePoll<Order[]>(load, 4000);
  const deliverable = orders?.filter((o) => o.status === "escrow_locked" || o.status === "disputed") ?? [];

  const [orderId, setOrderId] = useState("");
  const [profile, setProfile] = useState<string>("normal");
  const [photo, setPhoto] = useState<Awaited<ReturnType<typeof toJpeg>> | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<DeliveryResult | null>(null);
  const [evidence, setEvidence] = useState<Evidence | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const selected = deliverable.find((o) => o.id === orderId) ?? deliverable[0];

  async function submit() {
    if (!selected) return;
    setBusy(true);
    setErr(null);
    setResult(null);
    setEvidence(null);
    try {
      const r = await api.deliver(selected.id, profile, photo ? { base64: photo.base64, mimeType: photo.mimeType } : null);
      setResult(r);
      setEvidence(await api.evidence(selected.id).catch(() => null));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="delivery">
      <section className="form">
        {error && <p className="notice bad">შეკვეთების სერვისი არ პასუხობს.</p>}

        <fieldset>
          <legend>შეკვეთა</legend>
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
                  {l.sku}, {l.quantityPacks} შეფუთვა
                </li>
              ))}
            </ul>
          )}
        </fieldset>

        <fieldset>
          <legend>ტრანსპორტის ტემპერატურა</legend>
          {selected && !selected.cart.body.requiresColdChain && <p className="muted">ამ შეკვეთას მაცივარი არ სჭირდება, ჩანაწერი არ გამოიყენება.</p>}
          <div className={selected && !selected.cart.body.requiresColdChain ? "choices off" : "choices"} role="radiogroup">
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

        <fieldset>
          <legend>მიღების ფოტო</legend>
          <p className="muted">არასავალდებულო. ფოტოზე სისტემა ითვლის შეფუთვებს და ამოწმებს ვარგისიანობას.</p>
          <input type="file" accept="image/*" onChange={async (e) => setPhoto(e.target.files?.[0] ? await toJpeg(e.target.files[0]) : null)} />
          {photo && <img className="photo" src={photo.preview} alt="მიღების ფოტო" />}
        </fieldset>

        <button className="btn primary wide" disabled={!selected || busy} onClick={submit}>
          {busy ? "მოწმდება…" : "მიწოდების დადასტურება"}
        </button>
        {err && <p className="notice bad">{err}</p>}
      </section>

      <section className="outcome">
        {!result && <p className="empty-state">შემოწმების შედეგი აქ გამოჩნდება: ტემპერატურა, ფოტო და ვის გადაეცა თანხა.</p>}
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
