import { extent } from "d3";

export function scatterVolDomain(sortedHistory, referenceVols = []) {
  let historyBounds = [];
  // Use observed ranks so an isolated spike cannot pull up the scale through interpolation.
  if (sortedHistory.length >= 3) {
    const trim = Math.max(1, Math.floor(sortedHistory.length * 0.05));
    historyBounds = [sortedHistory[trim], sortedHistory[sortedHistory.length - 1 - trim]];
  } else if (!referenceVols.length) {
    historyBounds = sortedHistory;
  }
  const [low, high] = extent([...referenceVols, ...historyBounds]);
  const pad = Math.max((high - low) * 0.12, 0.015);
  return [Math.max(0, low * 0.95 - pad), high * 1.05 + pad];
}
