import { extent, sum } from "d3";

const HOUR = 3600;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;
const usable = ({ spot, iv }) => Number.isFinite(spot) && spot > 0 && Number.isFinite(iv);

export function spotVolChanges(points, asOf) {
  const end = Math.floor(asOf / HOUR) * HOUR;
  const byTime = new Map(points.filter(usable).map(point => [point.ts, point]));
  return points.flatMap(point => {
    const { ts, spot, iv } = point;
    const prior = byTime.get(ts - DAY);
    if (!prior || !usable(point) || !(ts > end - WEEK && ts <= end)) return [];
    return [{ ts, spotReturn: (spot - prior.spot) / prior.spot, ivChange: iv - prior.iv }];
  });
}

export function fitSpotVolChanges(points) {
  const squares = sum(points, ({ spotReturn }) => spotReturn ** 2);
  if (points.length < 2 || !squares) return null;
  return sum(points, ({ spotReturn, ivChange }) => spotReturn * ivChange) / squares;
}

export function changeDomain(values, minPadding) {
  const [low, high] = extent([0, ...values]);
  const pad = Math.max((high - low) * 0.06, minPadding);
  return [low - pad, high + pad];
}
