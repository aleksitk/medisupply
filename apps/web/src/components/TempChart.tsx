type Reading = { body: { timestamp: string; temperatureC: number } };

/** Transport temperature over time, with the allowed range shaded. */
export function TempChart({ readings, range }: { readings: Reading[]; range: { minC: number; maxC: number; hardMaxC?: number; hardMinC?: number } }) {
  if (readings.length < 2) return null;
  const W = 560, H = 180, P = { l: 36, r: 12, t: 12, b: 26 };
  const temps = readings.map((r) => r.body.temperatureC);
  const t0 = Date.parse(readings[0]!.body.timestamp);
  const t1 = Date.parse(readings[readings.length - 1]!.body.timestamp);
  const lo = Math.floor(Math.min(range.hardMinC ?? range.minC - 1, ...temps));
  const hi = Math.ceil(Math.max((range.hardMaxC ?? range.maxC) + 1, ...temps));
  const x = (t: number) => P.l + ((t - t0) / (t1 - t0 || 1)) * (W - P.l - P.r);
  const y = (c: number) => P.t + ((hi - c) / (hi - lo)) * (H - P.t - P.b);
  const pts = readings.map((r) => [x(Date.parse(r.body.timestamp)), y(r.body.temperatureC), r.body.temperatureC] as const);
  const ticks = Array.from({ length: hi - lo + 1 }, (_, i) => lo + i).filter((v) => (hi - lo > 8 ? v % 2 === 0 : true));

  return (
    <svg className="temp-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="ტრანსპორტირების ტემპერატურა">
      <rect x={P.l} width={W - P.l - P.r} y={y(range.maxC)} height={y(range.minC) - y(range.maxC)} className="band" />
      {ticks.map((v) => (
        <g key={v}>
          <line x1={P.l} x2={W - P.r} y1={y(v)} y2={y(v)} className="grid" />
          <text x={P.l - 6} y={y(v) + 4} textAnchor="end">
            {v}°
          </text>
        </g>
      ))}
      {range.hardMaxC != null && (
        <g>
          <line x1={P.l} x2={W - P.r} y1={y(range.hardMaxC)} y2={y(range.hardMaxC)} className="hard" />
          <text x={W - P.r} y={y(range.hardMaxC) - 4} textAnchor="end" className="hard-label">
            ზღვარი {range.hardMaxC}°C
          </text>
        </g>
      )}
      <polyline points={pts.map(([px, py]) => `${px},${py}`).join(" ")} className="line" />
      {pts.map(([px, py, c], i) => (
        <circle key={i} cx={px} cy={py} r={3} className={c < range.minC || c > range.maxC ? "out" : "in"} />
      ))}
      <text x={P.l} y={H - 6}>{new Date(t0).toLocaleTimeString("ka-GE", { hour: "2-digit", minute: "2-digit", hour12: false })}</text>
      <text x={W - P.r} y={H - 6} textAnchor="end">
        {new Date(t1).toLocaleTimeString("ka-GE", { hour: "2-digit", minute: "2-digit", hour12: false })}
      </text>
      <text x={W - P.r} y={y(range.maxC) - 4} textAnchor="end" className="band-label">
        დასაშვები {range.minC}–{range.maxC}°C
      </text>
    </svg>
  );
}
