// 毎日自宅で鍛える「部位ローテーション」の判定と設定（純粋関数 + localStorage）
import { categoryKey } from './volume.js';
import { BODY_PARTS } from './constants.js';

export const DEFAULT_ROTATION = Object.freeze(['胸', '肩', '背中', '腕']);
export const ROTATION_CHOICES = BODY_PARTS.filter((p) => p !== 'その他');

const KEY = 'rotation_parts';

// 部位 → その部位の種目を1セット以上記録した最後の日付 ('YYYY-MM-DD')
export function lastTrainedByPart(sets, workouts, exercises) {
  const dateOf = new Map((workouts || []).map((w) => [w.id, w.date]));
  const exById = new Map((exercises || []).map((e) => [e.id, e]));
  const out = new Map();
  for (const s of sets || []) {
    const date = dateOf.get(s.workoutId);
    const ex = exById.get(s.exerciseId);
    if (!date || !ex) continue;
    const part = categoryKey(ex);
    if (!out.has(part) || date > out.get(part)) out.set(part, date);
  }
  return out;
}

// 今日やる部位。今日すでにローテーション内の部位を記録していればその部位(done: true)
export function todaysPart({ rotation, sets, workouts, exercises, today }) {
  const dateOf = new Map((workouts || []).map((w) => [w.id, w.date]));
  const exById = new Map((exercises || []).map((e) => [e.id, e]));
  let latest = null;
  for (const s of sets || []) {
    if (dateOf.get(s.workoutId) !== today) continue;
    const ex = exById.get(s.exerciseId);
    if (!ex) continue;
    const part = categoryKey(ex);
    if (!rotation.includes(part)) continue;
    if (!latest || String(s.createdAt) > String(latest.createdAt)) latest = { part, createdAt: s.createdAt };
  }
  if (latest) return { part: latest.part, done: true };

  const last = lastTrainedByPart(sets, workouts, exercises);
  let best = rotation[0];
  let bestDate = last.get(best) ?? '';
  for (const p of rotation.slice(1)) {
    const d = last.get(p) ?? '';
    if (d < bestDate) { best = p; bestDate = d; }
  }
  return { part: best, done: false };
}

export function isValidRotation(value) {
  return Array.isArray(value)
    && value.length >= 2
    && value.every((p) => ROTATION_CHOICES.includes(p))
    && new Set(value).size === value.length;
}

export function normalizeRotation(value) {
  return isValidRotation(value) ? [...value] : [...DEFAULT_ROTATION];
}

export function getRotation() {
  try {
    const raw = localStorage.getItem(KEY);
    return normalizeRotation(raw == null ? null : JSON.parse(raw));
  } catch {
    return [...DEFAULT_ROTATION];
  }
}

export function setRotation(parts) {
  try {
    if (!isValidRotation(parts)) return; // 不正な値は保存しない
    localStorage.setItem(KEY, JSON.stringify(parts));
  } catch { /* 保存できなくても動作は続ける */ }
}

// その部位の種目だけでできたコース（名前順で最初）。なければ null
export function partCourse(courses, exercises, part) {
  const exById = new Map((exercises || []).map((e) => [e.id, e]));
  const matches = (courses || []).filter((c) => {
    const exs = (c.exerciseIds || []).map((id) => exById.get(id)).filter(Boolean);
    return exs.length > 0 && exs.every((e) => categoryKey(e) === part);
  });
  matches.sort((a, b) => String(a.name).localeCompare(String(b.name), 'ja'));
  return matches[0] ?? null;
}

// 最後にやった日の相対表示（今日 / 昨日 / N日前 / まだ）。日付は端末のローカル日付
export function relativeDayLabel(date, today) {
  if (!date) return 'まだ';
  const [y1, m1, d1] = date.split('-').map(Number);
  const [y2, m2, d2] = today.split('-').map(Number);
  const diff = Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
  if (diff <= 0) return '今日';
  if (diff === 1) return '昨日';
  return `${diff}日前`;
}

// コースの種目に、指定の部位ではないものが1つでも含まれるか（見つからない種目は無視）
export function courseHasOtherPart(courseIds, exercises, part) {
  const exById = new Map((exercises || []).map((e) => [e.id, e]));
  return (courseIds || []).some((id) => {
    const e = exById.get(id);
    return e && categoryKey(e) !== part;
  });
}
