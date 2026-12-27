<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";

export type ForecastMode = "history" | "manual";

const LOOKBACK_WINDOWS = [7, 30, 90, 180, 365] as const;
const LOOKBACK_COMMIT_MS = 120;

const props = defineProps<{
  open: boolean;
  label: string;
  mode: ForecastMode;
  lookbackDays: number;
  skew: string;
  kurtosis: string;
  historyReady: boolean;
  historyMessage: string;
}>();

const emit = defineEmits<{
  "update:open": [open: boolean];
  "update:mode": [mode: ForecastMode];
  "update:lookbackDays": [days: number];
}>();

const root = ref<HTMLElement | null>(null);
const draftIndex = ref<number | null>(null);
const sliding = ref(false);
let commitTimer = 0;
const lookbackIndex = computed(() => {
  const index = LOOKBACK_WINDOWS.indexOf(props.lookbackDays as (typeof LOOKBACK_WINDOWS)[number]);
  return index >= 0 ? index : 1;
});
const activeIndex = computed(() => draftIndex.value ?? lookbackIndex.value);
const activeDays = computed(() => LOOKBACK_WINDOWS[activeIndex.value] ?? props.lookbackDays);
const sliderStyle = computed(() => ({
  "--range-start": "0%",
  "--range-end": `${100 * activeIndex.value / (LOOKBACK_WINDOWS.length - 1)}%`,
}));
const lookbackLabel = (days: number) => days === 365 ? "Last 1 year" : `Last ${days} days`;
const tickLabel = (days: number) => days === 365 ? "1y" : `${days}d`;
const statusNote = computed(() => {
  if (draftIndex.value !== null && draftIndex.value !== lookbackIndex.value) return "";
  if (props.historyReady) return "";
  return props.historyMessage || "Loading historical estimates…";
});

function setSliding(next: boolean) {
  sliding.value = next;
  document.documentElement.classList.toggle("lookback-sliding", next);
}

function commitLookback() {
  window.clearTimeout(commitTimer);
  commitTimer = 0;
  const days = LOOKBACK_WINDOWS[draftIndex.value ?? lookbackIndex.value];
  if (days && days !== props.lookbackDays) emit("update:lookbackDays", days);
}

function previewLookback(index: number) {
  if (!Number.isInteger(index) || index < 0 || index >= LOOKBACK_WINDOWS.length) return;
  draftIndex.value = index;
  window.clearTimeout(commitTimer);
  commitTimer = window.setTimeout(commitLookback, LOOKBACK_COMMIT_MS);
}

function close() {
  commitLookback();
  setSliding(false);
  emit("update:open", false);
}

function toggle() {
  emit("update:open", !props.open);
}

function onDocumentPointerdown(event: PointerEvent) {
  const target = event.target;
  if (!props.open || !(target instanceof Node) || root.value?.contains(target)) return;
  close();
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === "Escape" && props.open) {
    event.preventDefault();
    close();
  }
}

function onSliderInput(event: Event) {
  previewLookback(Number((event.target as HTMLInputElement).value));
}

function onSliderPointerDown() {
  setSliding(true);
}

function onSliderCommit() {
  commitLookback();
  setSliding(false);
}

function onWindowPointerUp() {
  if (sliding.value) onSliderCommit();
}

watch(() => props.lookbackDays, (days) => {
  if (LOOKBACK_WINDOWS[draftIndex.value ?? -1] === days) draftIndex.value = null;
});

watch(() => props.open, (open) => {
  if (!open) {
    commitLookback();
    setSliding(false);
  }
});

onMounted(() => {
  document.addEventListener("pointerdown", onDocumentPointerdown);
  document.addEventListener("keydown", onKeydown);
  window.addEventListener("pointerup", onWindowPointerUp);
  window.addEventListener("pointercancel", onWindowPointerUp);
});
onUnmounted(() => {
  window.clearTimeout(commitTimer);
  setSliding(false);
  document.removeEventListener("pointerdown", onDocumentPointerdown);
  document.removeEventListener("keydown", onKeydown);
  window.removeEventListener("pointerup", onWindowPointerUp);
  window.removeEventListener("pointercancel", onWindowPointerUp);
});
</script>

<template>
  <div ref="root" class="forecast-switch">
    <button
      type="button"
      class="forecast-tab"
      :aria-expanded="open"
      aria-haspopup="dialog"
      @click="toggle"
    >{{ label }}</button>
    <div v-if="open" class="forecast-dropdown" role="dialog" aria-label="Forecast">
      <div class="forecast-modes" role="tablist" aria-label="Forecast source">
        <button
          type="button"
          role="tab"
          :aria-selected="mode === 'history'"
          @click="emit('update:mode', 'history')"
        >History</button>
        <button
          type="button"
          role="tab"
          :aria-selected="mode === 'manual'"
          @click="emit('update:mode', 'manual')"
        >Manual</button>
      </div>

      <section class="forecast-panel" :aria-label="mode === 'history' ? 'Historical forecast' : 'Manual forecast'">
        <div class="lookback" :class="{ 'is-sliding': sliding }" :style="sliderStyle">
          <div class="lookback-head">
            <span>Look back</span>
            <strong>{{ lookbackLabel(activeDays) }}</strong>
          </div>
          <div class="periodSlider">
            <input
              type="range"
              min="0"
              :max="LOOKBACK_WINDOWS.length - 1"
              step="1"
              :value="activeIndex"
              aria-label="Lookback window"
              :aria-valuetext="lookbackLabel(activeDays)"
              @input="onSliderInput"
              @pointerdown="onSliderPointerDown"
              @pointerup="onSliderCommit"
              @pointercancel="onSliderCommit"
              @change="onSliderCommit"
            >
          </div>
          <div class="lookback-ticks" aria-hidden="true">
            <span v-for="days in LOOKBACK_WINDOWS" :key="days">{{ tickLabel(days) }}</span>
          </div>
        </div>

        <div v-if="skew || kurtosis" class="forecast-metrics">
          <div v-if="skew" class="forecast-metric">
            <span>Skew</span>
            <strong>{{ skew }}</strong>
          </div>
          <div v-if="kurtosis" class="forecast-metric" title="Excess kurtosis of hourly log returns">
            <span>Kurtosis</span>
            <strong>{{ kurtosis }}</strong>
          </div>
        </div>
        <p v-if="statusNote" class="forecast-note" role="status">{{ statusNote }}</p>
      </section>
    </div>
  </div>
</template>

<style scoped>
.forecast-switch {
  position: relative;
  display: flex;
  justify-content: center;
  align-items: center;
  min-height: var(--distribution-row-height, 28px);
}
.forecast-tab {
  min-height: var(--distribution-row-height, 28px);
  padding: 2px 0;
  color: #898e97;
  font-size: 11px;
  white-space: nowrap;
  border-bottom: 1px solid transparent;
}
.forecast-tab:hover,
.forecast-tab[aria-expanded="true"] {
  color: #f1f2f5;
}
.forecast-tab[aria-expanded="true"] {
  border-bottom-color: #727780;
}
.forecast-tab:focus-visible {
  outline: 1px solid #898e97;
  outline-offset: 3px;
}
.forecast-dropdown {
  position: absolute;
  top: calc(100% + 6px);
  left: 50%;
  z-index: 20;
  width: min(360px, calc(100vw - 32px));
  max-height: min(70dvh, calc(100dvh - 140px));
  overflow: auto;
  padding: 14px 16px 12px;
  border: 1px solid var(--color-border-strong, #353539);
  border-radius: 6px;
  background: #131316;
  box-shadow: 0 8px 24px rgb(0 0 0 / 48%);
  transform: translateX(-50%);
  color: #e8eaed;
}
.forecast-modes {
  display: flex;
  justify-content: center;
  gap: 18px;
}
.forecast-modes button {
  min-height: 22px;
  padding: 2px 0;
  color: #898e97;
  font-size: 11px;
  border-bottom: 1px solid transparent;
}
.forecast-modes button:hover,
.forecast-modes button[aria-selected="true"] {
  color: #f1f2f5;
}
.forecast-modes button[aria-selected="true"] {
  border-bottom-color: #727780;
}
.forecast-modes button:focus-visible {
  outline: 1px solid #898e97;
  outline-offset: 3px;
}
.forecast-panel { padding-top: 14px; }
.lookback-head {
  display: flex;
  justify-content: space-between;
  gap: 12px;
}
.lookback-head span,
.lookback-ticks,
.forecast-note,
.forecast-metric > span:first-child {
  color: #898e97;
  font-size: 11px;
}
.lookback-head strong,
.forecast-metric strong {
  font-variant-numeric: tabular-nums;
  font-weight: 500;
  font-size: 12px;
}
.lookback { margin-top: 2px; }
.lookback .periodSlider { margin-top: 8px; }
.lookback .periodSlider input {
  pointer-events: auto;
  cursor: pointer;
  touch-action: none;
}
.lookback .periodSlider input::-webkit-slider-thumb,
.lookback .periodSlider input::-moz-range-thumb {
  cursor: pointer;
}
.lookback.is-sliding .periodSlider input,
.lookback.is-sliding .periodSlider input::-webkit-slider-thumb,
.lookback.is-sliding .periodSlider input::-moz-range-thumb {
  cursor: grabbing;
}
.lookback-ticks {
  display: flex;
  justify-content: space-between;
  margin: 4px 0 12px;
}
.forecast-metrics {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 14px 18px;
  padding-top: 12px;
  border-top: 1px solid rgba(255, 255, 255, 0.06);
}
.forecast-metric {
  display: flex;
  flex-direction: column-reverse;
  gap: 3px;
  min-width: 0;
}
.forecast-note { margin: 10px 0 0; line-height: 1.45; }
</style>

<style scoped src="../../../../lib/components/periodSlider.css"></style>

<style>
html.lookback-sliding,
html.lookback-sliding * {
  cursor: grabbing !important;
}
</style>
