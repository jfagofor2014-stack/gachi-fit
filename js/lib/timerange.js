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
  const hm = (t) => {
    const d = new Date(t);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };
  return { startTime: hm(first), endTime: hm(last), durationSec: Math.floor((last - first) / 60000) * 60 };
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
