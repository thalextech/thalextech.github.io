const HOUR = 3600;
export const SNAPSHOT_RESOLUTIONS = [
  { value: "daily", label: "Day · hourly curves", count: 24, step: HOUR, highlights: [0, 6, 12, 18] },
  { value: "weekly", label: "Week · hourly curves", count: 7 * 24, step: HOUR, highlights: [0, 24, 72, 144] },
  { value: "monthly", label: "Month · daily curves", count: 29, step: 24 * HOUR, highlights: [0, 1, 7, 14, 28] },
];

function snapshotLabel(ageHours) {
  if (ageHours === 0) return "today";
  if (ageHours < 24) return `${ageHours}h ago`;
  if (ageHours % (7 * 24) === 0) return `${ageHours / (7 * 24)}w ago`;
  return `${ageHours / 24}d ago`;
}

// Select exact hourly closes from the already interpolated history. Missing
// maturity slots stay explicit for hover details and forward-interval gaps.
export function buildTermSnapshots(history, expiries, asOf, resolution = "daily") {
  const spec = SNAPSHOT_RESOLUTIONS.find(item => item.value === resolution);
  if (!spec) throw new Error(`Unknown snapshot resolution: ${resolution}`);
  if (!Number.isFinite(asOf)) return [];
  const latestClose = Math.floor(asOf / HOUR) * HOUR;
  const scheduled = new Map(Array.from({ length: spec.count }, (_, ageIndex) => {
    const ts = latestClose - ageIndex * spec.step;
    return [ts, { ts, ageIndex, byExpiry: new Map() }];
  }));
  const listed = new Set(expiries);
  for (const point of history) {
    const snapshot = scheduled.get(point.ts);
    if (snapshot && listed.has(point.expiry) && Number.isFinite(point.iv) && point.iv >= 0)
      snapshot.byExpiry.set(point.expiry, point);
  }
  return [...scheduled.values()].reverse().flatMap(({ ts, ageIndex, byExpiry }) => {
    const points = expiries.map(expiry => byExpiry.get(expiry) ?? null);
    const highlightLabel = spec.highlights.includes(ageIndex)
      ? snapshotLabel(ageIndex * spec.step / HOUR)
      : null;
    return points.some(Boolean) ? [{ ts, ageIndex, points, highlightLabel }] : [];
  });
}

export function buildSpotVolSnapshots(history, expiries, asOf) {
  if (expiries.length < 2) return [];
  const snapshots = buildTermSnapshots(history, expiries, asOf, "weekly");
  return snapshots.flatMap(({ ts, points }) => {
    const front = points[0];
    const back = points.at(-1);
    if (!front || !back) return [];
    const observed = points.filter(Boolean);
    const spot = observed.find(point => Number.isFinite(point.spot) && point.spot > 0)?.spot;
    if (spot === undefined) return [];
    const ivs = observed.map(point => point.iv);
    return [{ ts, spot, front, back, lowIv: Math.min(...ivs), highIv: Math.max(...ivs) }];
  });
}
