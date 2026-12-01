import { test } from 'node:test';
import assert from 'node:assert/strict';
import { durationMinutes, autoTimeRange, effectiveTimeRange, durationLineText } from '../js/lib/timerange.js';

test('durationMinutes computes minute difference', () => {
  assert.equal(durationMinutes('09:00', '10:30'), 90);
  assert.equal(durationMinutes('18:15', '19:00'), 45);
});

test('durationMinutes returns 0 for end <= start or empty', () => {
  assert.equal(durationMinutes('10:00', '09:00'), 0);
  assert.equal(durationMinutes('10:00', '10:00'), 0);
  assert.equal(durationMinutes('', '10:00'), 0);
  assert.equal(durationMinutes('10:00', ''), 0);
});

const at = (h, m, s = 0) => new Date(2026, 11, 1, h, m, s).getTime();

test('autoTimeRange uses first and last set times', () => {
  const r = autoTimeRange([{ createdAt: at(7, 21, 40) }, { createdAt: at(7, 2, 10) }, { createdAt: at(7, 10) }]);
  assert.deepEqual(r, { startTime: '07:02', endTime: '07:21', durationSec: 19 * 60 });
  assert.equal(autoTimeRange([]), null);
  assert.equal(autoTimeRange(undefined), null);
  assert.deepEqual(autoTimeRange([{ createdAt: at(9, 5) }]), { startTime: '09:05', endTime: '09:05', durationSec: 0 });
});

test('effectiveTimeRange prefers manual input', () => {
  const sets = [{ createdAt: at(7, 0) }, { createdAt: at(7, 15) }];
  assert.deepEqual(effectiveTimeRange({ startTime: '06:50', endTime: '07:30', durationSec: 2400 }, sets),
    { startTime: '06:50', endTime: '07:30', durationSec: 2400, manual: true });
  assert.deepEqual(effectiveTimeRange({ startTime: '', endTime: '', durationSec: 0 }, sets),
    { startTime: '07:00', endTime: '07:15', durationSec: 900, manual: false });
  assert.equal(effectiveTimeRange(null, []), null);
});

test('durationLineText: 自動・手入力・なし', () => {
  const f = (s) => `${Math.round(s / 60)}分`;
  assert.equal(durationLineText({ durationSec: 1140, manual: false }, f), '所要: 19分（記録から自動）');
  assert.equal(durationLineText({ durationSec: 2400, manual: true }, f), '所要: 40分（手入力）');
  assert.equal(durationLineText(null, f), '所要: —');
  assert.equal(durationLineText({ durationSec: 0, manual: false }, f), '所要: —');
});

test('autoTimeRange: 所要は表示される分（HH:MM）の差と一致する', () => {
  assert.deepEqual(autoTimeRange([{ createdAt: at(22, 23, 50) }, { createdAt: at(22, 41, 10) }]),
    { startTime: '22:23', endTime: '22:41', durationSec: 18 * 60 });
  assert.deepEqual(autoTimeRange([{ createdAt: at(22, 23, 50) }, { createdAt: at(22, 24, 10) }]),
    { startTime: '22:23', endTime: '22:24', durationSec: 60 });
});

test('autoTimeRange: 数値でない・0 の createdAt は無視する', () => {
  const r = autoTimeRange([{ createdAt: 'x' }, { createdAt: NaN }, { createdAt: 0 }, { createdAt: at(8, 0) }]);
  assert.deepEqual(r, { startTime: '08:00', endTime: '08:00', durationSec: 0 });
});
