import test from "node:test";
import assert from "node:assert/strict";
import { buildCalibrationProfile } from "./calibration.js";
import { validateCalibrationProfile } from "./profiles.js";
const rows = Array.from({ length: 120 * 24 }, (_, i) => ({ ts: (i + 1) * 3600, close: 100 * Math.exp(.03 * Math.sin(i * .47) + .02 * Math.sin(i * .07)) }));
test("profiles use only available history and retain fitted realized correlation", () => {
  const asOf = 90 * 86400;
  const options = { asset: "ETH", lookbackDays: 90, asOf, sourceHash: "test" };
  const profile = buildCalibrationProfile(rows, options);
  assert.equal(profile.status, "ready");
  assert.ok(Math.abs(profile.variance.rho) <= .99);
  assert.ok(profile.training.end <= asOf);
  assert.deepEqual(profile, buildCalibrationProfile(rows.filter(row => row.ts <= asOf), options));
  assert.equal(validateCalibrationProfile(profile, options), profile);
  assert.throws(() => validateCalibrationProfile(profile, { ...options, asOf: asOf - 1 }), /as-of/);
  assert.throws(() => validateCalibrationProfile(profile, { ...options, asset: "BTC" }), /asset/);
});
test("insufficient history is disclosed instead of becoming a calibrated zero", () => {
  const profile = buildCalibrationProfile(rows.slice(0, 100), { asset: "BTC", lookbackDays: 90, asOf: 90 * 86400 });
  assert.equal(profile.status, "unavailable"); assert.equal(profile.variance, null);
});

test("annual spot drift reproduces the mean log return after the variance adjustment", () => {
  const asOf = 30 * 86400;
  const lookback = rows.filter(row => row.ts <= asOf);
  const options = { asset: "BTC", lookbackDays: 30, asOf };
  const profile = buildCalibrationProfile(rows, options);
  const years = (lookback.length - 1) / (365.25 * 24);
  const expectedLogDrift = Math.log(lookback.at(-1).close / lookback[0].close) / years;
  assert.ok(Math.abs(profile.annualDrift - .5 * profile.rv ** 2 - expectedLogDrift) < 1e-12);
  assert.throws(() => validateCalibrationProfile({ ...profile, annualDrift: null }, options), /annual drift/);
  const { annualDrift, ...legacyProfile } = profile;
  assert.equal(validateCalibrationProfile(legacyProfile, options), legacyProfile);
});

test("lookback profiles record measured return skew and excess kurtosis", () => {
  const asOf = 30 * 86400;
  const options = { asset: "BTC", lookbackDays: 30, asOf, sourceHash: "test" };
  const profile = buildCalibrationProfile(rows, options);
  const selected = rows.filter(row => row.ts > asOf - 30 * 86400 && row.ts <= asOf);
  const returns = selected.slice(1).map((row, i) => Math.log(row.close / selected[i].close));
  const mean = returns.reduce((sum, value) => sum + value, 0) / returns.length;
  const centered = returns.map(value => value - mean);
  const m2 = centered.reduce((sum, value) => sum + value ** 2, 0) / returns.length;
  const m3 = centered.reduce((sum, value) => sum + value ** 3, 0) / returns.length;
  const m4 = centered.reduce((sum, value) => sum + value ** 4, 0) / returns.length;
  assert.ok(Math.abs(profile.moments.skew - m3 / m2 ** 1.5) < 1e-12);
  assert.ok(Math.abs(profile.moments.kurtosis - (m4 / m2 ** 2 - 3)) < 1e-12);
  assert.equal(validateCalibrationProfile(profile, options), profile);
  assert.throws(() => validateCalibrationProfile({ ...profile, moments: { skew: NaN, kurtosis: 0 } }, options), /moments/);
});
