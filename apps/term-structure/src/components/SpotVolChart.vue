<script setup>
import * as d3 from "d3";
import { computed, onMounted, onUnmounted, ref, useId } from "vue";
import ScreenshotActions from "../../../../lib/components/ScreenshotActions.vue";
import { copyRenderedChartToClipboard, exportChartToPng } from "../../../../lib/export-png.js";
import { scatterVolDomain } from "../scatter-vol-scale.js";
import { changeDomain, fitSpotVolChanges, spotVolChanges } from "../spot-vol-changes.js";
import { buildSpotVolSnapshots } from "../term-snapshots.js";

const props = defineProps({
  asset: { type: String, required: true },
  history: { type: Array, required: true },
  expiries: { type: Array, required: true },
  asOf: Number,
  sliceLabel: String,
  loading: Boolean,
  chartStyle: { type: String, default: "changes" },
});

const HOUR = 3600;
const WEEK = 7 * 24 * HOUR;
const date = seconds => new Date(seconds * 1000);
const formatExpiry = d3.utcFormat("%-d %b %Y");
const formatClose = d3.utcFormat("%-d %b %H:%M UTC");
const dollars = d3.format("$,.2f");
const volatility = d3.format(".1%");
const legendDate = d3.utcFormat("%-d %b %y");
const expiryShade = d3.interpolateRgb("#ededed", "#808080");
const formatSlope = d3.format("+.2f");
const formatReturn = d3.format("+.1%");
const signedPoints = d3.format("+.1~f");
const formatIvChange = value => signedPoints(value * 100);
const shortExpiry = d3.utcFormat("%-d %b");
const plotClipId = `spot-vol-fit-${useId()}`;

const host = ref(null);
const svg = ref(null);
const width = ref(1120);
const height = ref(560);
let observer;
onMounted(() => {
  const measure = () => {
    const { clientWidth, clientHeight } = host.value;
    if (clientWidth && clientHeight) {
      width.value = clientWidth;
      height.value = clientHeight;
    }
  };
  measure();
  observer = new ResizeObserver(measure);
  observer.observe(host.value);
});
onUnmounted(() => observer?.disconnect());

const changesMode = computed(() => props.chartStyle === "changes");
const maturities = computed(() => {
  if (!Number.isFinite(props.asOf)) return [];
  const end = Math.floor(props.asOf / HOUR) * HOUR;
  const lookback = WEEK + (changesMode.value ? 24 * HOUR : 0);
  const byExpiry = d3.group(props.history.filter(({ ts, spot, iv }) =>
    ts > end - lookback && ts <= end && Number.isFinite(spot) && spot > 0 && Number.isFinite(iv),
  ), point => point.expiry);
  return props.expiries.flatMap((expiry, index) => {
    const history = byExpiry.get(expiry) ?? [];
    const points = changesMode.value ? spotVolChanges(history, end) : history;
    const rank = index / Math.max(1, props.expiries.length - 1);
    return points.length ? [{
      expiry,
      label: formatExpiry(date(expiry)),
      color: expiryShade(rank),
      points,
      slope: changesMode.value ? fitSpotVolChanges(points) : null,
    }] : [];
  });
});
const requestedExpiries = ref(new Set());
const selected = computed(() => maturities.value.filter(({ expiry }) => requestedExpiries.value.has(expiry)));
const shown = computed(() => selected.value.length ? selected.value : maturities.value);
const changes = computed(() => shown.value.flatMap(({ points }) => points));
const largestDrop = computed(() => d3.least(shown.value[0]?.points.filter(point => point.spotReturn < 0) ?? [],
  point => point.spotReturn));
const ivDomain = computed(() => scatterVolDomain(d3.sort(shown.value.flatMap(({ points }) => points.map(point => point.iv)))));
const plotted = computed(() => {
  const [minIv, maxIv] = ivDomain.value;
  return shown.value.map(maturity => ({
    ...maturity,
    points: maturity.points.filter(({ iv }) => iv >= minIv && iv <= maxIv),
  }));
});
const observations = computed(() => plotted.value.flatMap(({ points }) => points));
const spotRange = computed(() => d3.extent(observations.value, point => point.spot));
const snapshotsMode = computed(() => props.chartStyle === "snapshots");
const snapshots = computed(() => buildSpotVolSnapshots(props.history, props.expiries, props.asOf));
const isInverted = ({ front, back }) => front.iv > back.iv;
const snapshotMarks = computed(() => d3.sort(snapshots.value, isInverted));
const hasData = computed(() => {
  if (snapshotsMode.value) return snapshots.value.length > 0;
  return changesMode.value ? changes.value.length > 0 : observations.value.length > 0;
});
const fit = computed(() => {
  const [low, high] = spotRange.value;
  if (!(high > low)) return null;
  const points = observations.value;
  const meanSpot = d3.mean(points, point => point.spot);
  const meanIv = d3.mean(points, point => point.iv);
  const variance = d3.sum(points, point => (point.spot - meanSpot) ** 2);
  const covariance = d3.sum(points, point => (point.spot - meanSpot) * (point.iv - meanIv));
  const slope = covariance / variance;
  const predict = spot => meanIv + slope * (spot - meanSpot);
  // A 1% move at mean spot, expressed in IV percentage points.
  return { low, high, lowIv: predict(low), highIv: predict(high), slopeLabel: formatSlope(slope * meanSpot) };
});
function toggleExpiry(expiry) {
  const next = new Set(selected.value.map(maturity => maturity.expiry));
  if (next.has(expiry)) next.delete(expiry);
  else next.add(expiry);
  requestedExpiries.value = next;
}

const left = 51;
const top = computed(() => changesMode.value ? 59 : 40);
const legendWidth = 91;
const legendRowHeight = 32;
const columns = computed(() => Math.max(1, Math.floor(width.value / legendWidth)));
const axisSpace = computed(() => changesMode.value ? 52 : 32);
const legendSpace = computed(() => snapshotsMode.value ? 64 : axisSpace.value + Math.ceil(maturities.value.length / columns.value) * legendRowHeight);
const minChartHeight = computed(() => 240 + legendSpace.value);
const layout = computed(() => {
  const [low, high] = changesMode.value ? [] : snapshotsMode.value
    ? d3.extent(snapshots.value, point => point.spot) : spotRange.value;
  const pricePad = Math.max((high - low) * 0.05, high * 0.001);
  const directLabels = changesMode.value && width.value >= 650;
  const right = width.value - (directLabels ? 124 : 28);
  const chartHeight = Math.max(height.value, minChartHeight.value);
  const bottom = chartHeight - legendSpace.value;
  const xDomain = changesMode.value
    ? changeDomain(changes.value.map(point => point.spotReturn), 0.0005)
    : [Math.max(0, low - pricePad), high + pricePad];
  const x = d3.scaleLinear(xDomain, [left, right]);
  const yDomain = snapshotsMode.value
    ? scatterVolDomain([], snapshots.value.flatMap(({ lowIv, highIv }) => [lowIv, highIv]))
    : changesMode.value ? changeDomain(changes.value.map(point => point.ivChange), 0.0025) : ivDomain.value;
  const y = d3.scaleLinear(yDomain, [bottom, top.value]);
  const xCount = Math.max(3, Math.min(6, Math.floor((right - left) / 80)));
  const yCount = 4;
  const legend = snapshotsMode.value ? [] : maturities.value.map((maturity, index) => {
    const row = Math.floor(index / columns.value);
    const entries = Math.min(columns.value, maturities.value.length - row * columns.value);
    return {
      expiry: maturity.expiry,
      color: maturity.color,
      selected: requestedExpiries.value.has(maturity.expiry),
      label: legendDate(date(maturity.expiry)),
      slopeLabel: maturity.slope === null ? null : formatSlope(maturity.slope),
      x: (width.value - entries * legendWidth) / 2 + (index % columns.value) * legendWidth + 8,
      y: bottom + axisSpace.value + 16 + row * legendRowHeight,
    };
  });
  const changeFits = changesMode.value ? shown.value.filter(({ slope }) => slope !== null).map(maturity => {
    const { slope } = maturity;
    const rightEdge = slope < 0 ? yDomain[0] : yDomain[1];
    const end = slope === 0 ? xDomain[1] : Math.min(xDomain[1], rightEdge / slope);
    return { ...maturity, endX: x(end), endY: y(end * slope) };
  }) : [];
  const labelIndices = new Set([0, Math.floor(changeFits.length / 2), changeFits.length - 1]);
  const fitLabels = directLabels ? d3.sort(changeFits.filter((_, index) => labelIndices.has(index)), item => item.endY) : [];
  fitLabels.forEach((item, index) => {
    const spacing = 15;
    item.labelY = Math.min(bottom - spacing * (fitLabels.length - 1 - index),
      Math.max(item.endY, index ? fitLabels[index - 1].labelY + spacing : top.value));
  });

  return {
    height: chartHeight,
    x, y, legend, bottom, right, changeFits, fitLabels,
    priceTicks: x.ticks(xCount),
    ivTicks: y.ticks(yCount),
    priceFormat: x.tickFormat(xCount, changesMode.value ? "+%" : low >= 10000 ? "$s" : "$,f"),
    ivFormat: changesMode.value ? formatIvChange : y.tickFormat(yCount, "%"),
  };
});

function describe(point) {
  return `${dollars(point.spot)} spot · ${volatility(point.iv)} IV · ${formatClose(date(point.ts))}`;
}

function describeSnapshot({ spot, ts, front, back }) {
  const regime = front.iv > back.iv ? "Inverted" : front.iv < back.iv ? "Contango" : "Flat";
  return `${dollars(spot)} spot · ${formatClose(date(ts))} · ${regime}\n`
    + `Front (${formatExpiry(date(front.expiry))}) ${volatility(front.iv)} IV · `
    + `Back (${formatExpiry(date(back.expiry))}) ${volatility(back.iv)} IV`;
}

function exportSpotVol(callbacks) {
  exportChartToPng({
    element: svg.value,
    filename: `${props.asset.toLowerCase()}-spot-vol.png`,
    scale: Math.min(3, 4096 / (Math.max(width.value, layout.value.height) + 32)),
    prepareSvgClone: clone => clone.querySelectorAll("title").forEach(node => node.remove()),
    ...callbacks,
  });
}
const copySpotVol = () => copyRenderedChartToClipboard(exportSpotVol);
</script>

<template>
  <section class="spotVol" aria-label="Spot price versus implied volatility" :aria-busy="loading">
    <Teleport defer to="#term-view-actions">
      <ScreenshotActions toolbar :disabled="!svg" :save="() => exportSpotVol()" :copy="copySpotVol" />
    </Teleport>
    <div ref="host" class="spotVolPlot" :style="{ minHeight: `${minChartHeight}px` }">
      <svg v-if="hasData" ref="svg" :viewBox="`0 0 ${width} ${layout.height}`" role="group"
        :aria-label="changesMode ? `${asset} 24-hour spot returns versus ${sliceLabel} IV changes by expiry` :
          `${asset} spot index versus ${sliceLabel} implied volatility ${snapshotsMode ? 'by hourly term structure snapshot' : 'by expiry'}`"
        font-family="Helvetica Neue, Helvetica, sans-serif" font-size="11" fill="#a8a8a8">
        <g class="spotVolAxes">
          <text v-for="tick in layout.ivTicks" :key="tick" :x="left - 10" :y="layout.y(tick)"
            text-anchor="end" dominant-baseline="middle">{{ layout.ivFormat(tick) }}</text>
          <text v-for="tick in layout.priceTicks" :key="tick" :x="layout.x(tick)" :y="layout.bottom + 18"
            text-anchor="middle">{{ layout.priceFormat(tick) }}</text>
        </g>
        <template v-if="snapshotsMode">
          <g v-for="snapshot in snapshotMarks" :key="snapshot.ts" class="spotVolSnapshot"
            :transform="`translate(${layout.x(snapshot.spot)},0)`">
            <title>{{ describeSnapshot(snapshot) }}</title>
            <line x1="0" x2="0" :y1="layout.y(snapshot.lowIv)" :y2="layout.y(snapshot.highIv)"
              :stroke="isInverted(snapshot) ? '#f1f1f1' : '#666'" :stroke-width="isInverted(snapshot) ? 1.6 : 1.2"
              stroke-linecap="round" />
            <circle :cy="layout.y(snapshot.back.iv)" r="2.8" fill="#838383" />
            <circle :cy="layout.y(snapshot.front.iv)" r="2" fill="#f1f1f1" />
          </g>
          <g :transform="`translate(${left},17)`" role="group" aria-label="Expiry markers">
            <circle r="2" fill="#f1f1f1" />
            <text x="8" dominant-baseline="middle">Front expiry</text>
            <circle cx="86" r="2.8" fill="#838383" />
            <text x="94" dominant-baseline="middle">Back expiry</text>
          </g>
          <g :transform="`translate(${left},${layout.bottom + 44})`" role="group" aria-label="Curve shape">
            <line y1="-5" y2="5" stroke="#f1f1f1" stroke-width="1.6" />
            <text x="8" dominant-baseline="middle">Inverted</text>
            <line x1="86" x2="86" y1="-5" y2="5" stroke="#666" stroke-width="1.2" />
            <text x="94" dominant-baseline="middle">Contango or flat</text>
          </g>
        </template>
        <template v-else>
          <template v-if="changesMode">
            <text :x="left" y="18" font-size="12">24h {{ sliceLabel }} IV change (pts)</text>
            <text :x="(left + layout.right) / 2" :y="layout.bottom + 37" text-anchor="middle">24h spot return</text>
            <g stroke="#414141" pointer-events="none" class="spotVolZero">
              <line :x1="left" :x2="layout.right" :y1="layout.y(0)" :y2="layout.y(0)" />
              <line :x1="layout.x(0)" :x2="layout.x(0)" :y1="top" :y2="layout.bottom" />
            </g>
            <g v-for="maturity in shown" :key="maturity.expiry" :fill="maturity.color" class="spotVolChangeSeries">
              <circle v-for="point in maturity.points" :key="point.ts" :cx="layout.x(point.spotReturn)"
                :cy="layout.y(point.ivChange)" r="1.55" fill-opacity="0.36">
                <title>{{ maturity.label }} expiry · {{ formatClose(date(point.ts)) }} · {{ formatReturn(point.spotReturn) }} spot · {{ formatIvChange(point.ivChange) }} IV pts</title>
              </circle>
            </g>
            <clipPath :id="plotClipId">
              <rect :x="left" :y="top" :width="layout.right - left" :height="layout.bottom - top" />
            </clipPath>
            <g class="spotVolChangeFits" :clip-path="`url(#${plotClipId})`" pointer-events="none">
              <line v-for="(line, index) in layout.changeFits" :key="line.expiry" :x1="left"
                :y1="layout.y(layout.x.invert(left) * line.slope)" :x2="line.endX" :y2="line.endY"
                :stroke="line.color" :stroke-width="index === 0 ? 2 : 1.2" />
            </g>
            <g v-for="item in layout.fitLabels" :key="item.expiry" pointer-events="none">
              <line :x1="item.endX" :y1="item.endY" :x2="layout.right + 5" :y2="item.labelY"
                :stroke="item.color" stroke-opacity="0.4" />
              <text :x="layout.right + 8" :y="item.labelY" :fill="item.color" dominant-baseline="middle">
                {{ shortExpiry(date(item.expiry)) }} · {{ formatSlope(item.slope) }} per 1%
              </text>
            </g>
            <g v-if="largestDrop" class="spotVolLargestDrop" pointer-events="none">
              <circle :cx="layout.x(largestDrop.spotReturn)" :cy="layout.y(largestDrop.ivChange)" r="3" fill="#f1f1f1" />
              <text :x="left" y="38" fill="#f1f1f1">
                Biggest drop {{ formatReturn(largestDrop.spotReturn) }} · {{ shortExpiry(date(shown[0].expiry)) }} IV {{ formatIvChange(largestDrop.ivChange) }} pts
              </text>
            </g>
          </template>
          <template v-else>
            <g v-for="maturity in plotted" :key="maturity.expiry" :fill="maturity.color" class="spotVolSeries">
              <circle v-for="point in maturity.points" :key="point.ts" :cx="layout.x(point.spot)" :cy="layout.y(point.iv)"
                r="2" fill-opacity="0.5">
                <title>{{ maturity.label }} expiry · {{ describe(point) }}</title>
              </circle>
            </g>
            <g v-if="fit" class="spotVolFit" pointer-events="none">
              <clipPath :id="plotClipId">
                <rect :x="left" :y="top" :width="layout.right - left" :height="layout.bottom - top" />
              </clipPath>
              <line :x1="layout.x(fit.low)" :y1="layout.y(fit.lowIv)"
                :x2="layout.x(fit.high)" :y2="layout.y(fit.highIv)"
                :clip-path="`url(#${plotClipId})`" stroke="#f1f1f1" stroke-width="2.5" stroke-linecap="round" />
              <text :x="left" y="21" fill="#f1f1f1" font-size="12" font-weight="600">
                Slope {{ fit.slopeLabel }} IV pts per 1% rise in spot
              </text>
            </g>
          </template>
          <g role="group" aria-label="Expiries">
            <g v-for="item in layout.legend" :key="item.expiry" :transform="`translate(${item.x},${item.y})`"
              :class="{ expiryKey: maturities.length > 1 }" :role="maturities.length > 1 ? 'button' : undefined"
              :tabindex="maturities.length > 1 ? 0 : undefined"
              :aria-label="item.slopeLabel ? `${item.label}, ${item.slopeLabel} IV points per 1% spot rise` : item.label"
              :aria-pressed="maturities.length > 1 ? item.selected : undefined"
              @click="toggleExpiry(item.expiry)" @keydown.enter.prevent="toggleExpiry(item.expiry)"
              @keydown.space.prevent="toggleExpiry(item.expiry)">
              <rect class="expiryHitArea" x="-7" y="-14" width="87" height="28" rx="4" fill="transparent" />
              <rect x="-1" y="-3" width="6" height="6" rx="3" :stroke="item.color"
                :fill="!selected.length || item.selected ? item.color : 'none'" />
              <text x="10" :y="changesMode ? -5 : 0" dominant-baseline="middle"
                :fill="item.selected ? '#f1f1f1' : '#a8a8a8'">{{ item.label }}</text>
              <text v-if="item.slopeLabel" x="10" y="7" dominant-baseline="middle" font-size="9" :fill="item.color">
                {{ item.slopeLabel }} per 1%
              </text>
            </g>
          </g>
        </template>
      </svg>
      <p v-else class="spotVolStatus" role="status">
        {{ loading ? 'Loading historical observations…' : snapshotsMode
          ? 'No hourly snapshots with both front and back expiries.' : changesMode
          ? 'No observations with a matching close 24 hours earlier.' : 'No hourly observations in this window.' }}
      </p>
    </div>
  </section>
</template>

<style scoped>
.spotVol {
  flex: 1;
  display: flex;
  flex-direction: column;
  margin-bottom: 12px;
  padding-inline: clamp(12px, 2.5vw, 36px);
}
.spotVolPlot { flex: 1; position: relative; }
.spotVol svg { position: absolute; inset: 0; display: block; width: 100%; height: 100%; }
.expiryKey { cursor: pointer; }
.expiryKey:hover > .expiryHitArea { fill: #ffffff10; }
.expiryKey:focus-visible { outline: none; }
.expiryKey:focus-visible > .expiryHitArea { stroke: #8e8e8e; }
.spotVolStatus { margin: 16px 0 0 43px; color: #8e8e8e; font-size: 12px; }
</style>
