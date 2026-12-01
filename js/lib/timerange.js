// 'HH:MM' 2つから所要分を返す。終了≤開始・空は0。
export function durationMinutes(start, end) {
  if (!start || !end) return 0;
  const [sh, sm] = String(start).split(':').map(Number);
  const [eh, em] = String(end).split(':').map(Number);
  if ([sh, sm, eh, em].some((n) => !Number.isFinite(n))) return 0;
  const diff = (eh * 60 + em) - (sh * 60 + sm);
  return diff > 0 ? diff : 0;
}

// その日のセット（createdAt はミリ秒）から自動の開始・終了（端末のローカル時刻 'HH:MM'）と所要秒を返す。
// セットがなければ null
export function autoTimeRange(sets) {
  const times = (sets || []).map((s) => Number(s.createdAt)).filter((t) => Number.isFinite(t) && t > 0);
  if (!times.length) return null;
  const first = Math.min(...times);
  const last = Math.max(...times);
  // 所要は表示する HH:MM（端末のローカル時刻）の差にそろえる
  const parts = (t) => { const d = new Date(t); return [d.getHours(), d.getMinutes()]; };
  const hm = ([h, m]) => `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  const a = parts(first);
  const b = parts(last);
  const diffMin = (b[0] * 60 + b[1]) - (a[0] * 60 + a[1]);
  return { startTime: hm(a), endTime: hm(b), durationSec: diffMin > 0 ? diffMin * 60 : 0 };
}

// 手入力（durationSec > 0）があればそれを、なければ自動の値を返す。どちらもなければ null
export function effectiveTimeRange(workout, sets) {
  if (workout && Number(workout.durationSec) > 0) {
    return { startTime: workout.startTime || '', endTime: workout.endTime || '', durationSec: Number(workout.durationSec), manual: true };
  }
  const auto = autoTimeRange(sets);
  return auto ? { ...auto, manual: false } : null;
}

// 「所要」の行の文言。range は effectiveTimeRange の結果（null可）。formatMin は秒→文字列
export function durationLineText(range, formatMin) {
  if (!range || !(range.durationSec > 0)) return '所要: —';
  return `所要: ${formatMin(range.durationSec)}（${range.manual ? '手入力' : '記録から自動'}）`;
}
