import { useCallback, useState } from "react";
import { api, gel, STATUS_KA, SUPPLIER_KA, type DeliveryResult, type Evidence, type Order } from "../api.ts";
import { usePoll } from "../usePoll.ts";
import { TempChart } from "./TempChart.tsx";

const PROFILES = [
  { id: "normal", label: "ნორმალური", hint: "2–8°C მთელი გზა" },
  { id: "breach", label: "დარღვევა", hint: "~40 წთ 10–11°C-ზე" },
  { id: "forged", label: "გაყალბებული", hint: "უცნობი გასაღებით ხელმოწერილი" },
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
    <div className="courier">
      <section className="card">
        <div className="card-head">
          <h2>მიწოდების სიმულატორი</h2>
          <span className="muted">კურიერი + ტემპერატურის სენსორი + მიმღები მედდა</span>
        </div>
        {error && <p className="error">{error}</p>}

        <label className="field">
          <span>1. შეკვეთა (ესქროუში ჩაკეტილი)</span>
          {deliverable.length === 0 ? (
            <p className="muted">მისაწოდებელი შეკვეთა არ არის — ჯერ აგენტმა უნდა შეუკვეთოს.</p>
          ) : (
            <select value={selected?.id} onChange={(e) => setOrderId(e.target.value)}>
              {deliverable.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.id} · {SUPPLIER_KA[o.cart.body.supplierId]} · {gel(o.amountTetri)} · {STATUS_KA[o.status]}
                  {o.cart.body.requiresColdChain ? " · ❄️" : ""}
                </option>
              ))}
            </select>
          )}
        </label>

        {selected && (
          <ul className="lines">
            {selected.cart.body.lines.map((l) => (
              <li key={l.sku}>
                <code>{l.sku}</code> × {l.quantityPacks} შეფუთვა
              </li>
            ))}
          </ul>
        )}

        <div className="field">
          <span>2. სენსორის ჩანაწერი {selected && !selected.cart.body.requiresColdChain && <em>(ამ შეკვეთას ცივი ჯაჭვი არ სჭირდება)</em>}</span>
          <div className="segmented">
            {PROFILES.map((p) => (
              <button key={p.id} className={profile === p.id ? "active" : ""} onClick={() => setProfile(p.id)}>
                {p.label}
                <small>{p.hint}</small>
              </button>
            ))}
          </div>
        </div>

        <label className="field">
          <span>3. მიღების ფოტო (არასავალდებულო — Gemini vision ამოწმებს)</span>
          <input type="file" accept="image/*" onChange={async (e) => setPhoto(e.target.files?.[0] ? await toJpeg(e.target.files[0]) : null)} />
          {photo && <img className="photo-preview" src={photo.preview} alt="მიღების ფოტო" />}
        </label>

        <button className="primary big" disabled={!selected || busy} onClick={submit}>
          {busy ? "მოწმდება და ფორმდება Solana-ზე…" : "მიწოდება"}
        </button>
        {err && <p className="error">{err}</p>}
      </section>

      <section className="card">
        <div className="card-head">
          <h2>შედეგი</h2>
        </div>
        {!result && <p className="muted">აქ გამოჩნდება ცივი ჯაჭვის შემოწმება, ფოტოს ანალიზი და ესქროუს გადაწყვეტილება.</p>}
        {result && (
          <div className="result">
            <div className={`verdict ${result.settlement.hold ? "hold" : result.settlement.refundTetri > 0 ? "refund" : "release"}`}>
              {result.settlement.hold
                ? "⏸ შეჩერებულია — საჭიროა ადამიანის განხილვა"
                : result.settlement.refundTetri > 0 && result.settlement.releaseTetri === 0
                  ? `↩ სრულად დაბრუნდა კლინიკას: ${gel(result.settlement.refundTetri)}`
                  : result.settlement.refundTetri > 0
                    ? `ნაწილობრივ: მომწოდებელს ${gel(result.settlement.releaseTetri)}, კლინიკას ↩ ${gel(result.settlement.refundTetri)}`
                    : `✓ გადახდილია მომწოდებელზე: ${gel(result.settlement.releaseTetri)}`}
              {result.explorer.settle && (
                <a href={result.explorer.settle} target="_blank" rel="noreferrer">
                  Solana Explorer ↗
                </a>
              )}
            </div>
            <ul className="reasons">
              {result.settlement.reasons.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
            {result.coldChain && (
              <>
                <h3>ცივი ჯაჭვი</h3>
                <p className="muted">
                  ჩანაწერები: {result.coldChain.readings} · ხელმოწერები: {result.coldChain.signaturesValid ? "ვალიდური ✓" : "არავალიდური ✗"} ·
                  დარღვევა: {result.coldChain.breachMinutes} წთ · მაქს: {result.coldChain.maxTemperatureC ?? "—"}°C
                </p>
                {evidence?.sensorLog && <TempChart readings={evidence.sensorLog.readings} range={result.coldChain.range} />}
              </>
            )}
            {result.vision != null && (
              <>
                <h3>ფოტოს ანალიზი</h3>
                <pre>{JSON.stringify(result.vision, null, 2)}</pre>
              </>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
