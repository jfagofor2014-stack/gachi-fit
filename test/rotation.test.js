import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_ROTATION, ROTATION_CHOICES, lastTrainedByPart, todaysPart,
  normalizeRotation, isValidRotation, getRotation, setRotation, partCourse, relativeDayLabel, courseHasOtherPart,
} from '../js/lib/rotation.js';

const EX = [
  { id: 'c', bodyPart: '胸/上部' },
  { id: 's', bodyPart: '肩/前部' },
  { id: 'b', bodyPart: '背中/広背筋' },
  { id: 'a', bodyPart: '腕/三頭' },
  { id: 'l', bodyPart: '脚/大腿四頭筋' },
  { id: 'o', bodyPart: '体幹/腹筋', category: 'その他' },
];

let n = 0;
function day(date, exId, time = '00:00:00') {
  return {
    workout: { id: 'w' + date, date },
    set: { id: 'set' + (n++), workoutId: 'w' + date, exerciseId: exId, createdAt: `${date}T${time}.000Z` },
  };
}
function build(entries) {
  const workouts = [], sets = [];
  for (const e of entries) {
    if (!workouts.some((w) => w.id === e.workout.id)) workouts.push(e.workout);
    sets.push(e.set);
  }
  return { workouts, sets };
}
function part(entries, today = '2026-11-24') {
  const { workouts, sets } = build(entries);
  return todaysPart({ rotation: DEFAULT_ROTATION, sets, workouts, exercises: EX, today });
}

function withLocalStorage(stub, fn) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { value: stub, configurable: true, writable: true });
  try { fn(); } finally {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else delete globalThis.localStorage;
  }
}
function memStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
  };
}

test('todaysPart follows the cycle', () => {
  const r = part([day('2026-11-20', 'c'), day('2026-11-21', 's'), day('2026-11-22', 'b'), day('2026-11-23', 'a')]);
  assert.deepEqual(r, { part: '胸', done: false });
});

test('todaysPart brings back a skipped part the next day', () => {
  const r = part([day('2026-11-20', 'c'), day('2026-11-21', 's'), day('2026-11-22', 'b'), day('2026-11-23', 'c')]);
  assert.equal(r.part, '腕');
});

test('todaysPart puts a never-trained part first', () => {
  const r = part([day('2026-11-22', 'c'), day('2026-11-23', 's'), day('2026-11-21', 'b')]);
  assert.equal(r.part, '腕');
});

test('todaysPart breaks ties by rotation order', () => {
  assert.equal(part([]).part, '胸');
});

test('todaysPart reports a part already trained today', () => {
  assert.deepEqual(part([day('2026-11-24', 's')]), { part: '肩', done: true });
  const r = part([day('2026-11-24', 'c', '09:00:00'), day('2026-11-24', 'b', '10:00:00')]);
  assert.deepEqual(r, { part: '背中', done: true });
});

test('todaysPart ignores parts outside the rotation', () => {
  const r = part([day('2026-11-24', 'l'), day('2026-11-24', 'o')]);
  assert.equal(r.done, false);
  assert.equal(r.part, '胸');
});

test('lastTrainedByPart keeps the latest date per part', () => {
  const { workouts, sets } = build([day('2026-11-22', 'c'), day('2026-11-20', 'c')]);
  assert.equal(lastTrainedByPart(sets, workouts, EX).get('胸'), '2026-11-22');
});

test('ROTATION_CHOICES excludes その他', () => {
  assert.ok(!ROTATION_CHOICES.includes('その他'));
  assert.ok(ROTATION_CHOICES.includes('胸'));
});

test('normalizeRotation rejects bad values', () => {
  for (const bad of [null, 'x', ['胸'], ['胸', '胸'], ['胸', '足'], ['胸', 'その他']]) {
    assert.deepEqual(normalizeRotation(bad), DEFAULT_ROTATION);
  }
  assert.deepEqual(normalizeRotation(['背中', '胸']), ['背中', '胸']);
});

test('getRotation/setRotation round-trip and fall back', () => {
  withLocalStorage(memStorage(), () => {
    assert.deepEqual(getRotation(), DEFAULT_ROTATION);
    setRotation(['肩', '背中']);
    assert.deepEqual(getRotation(), ['肩', '背中']);
    setRotation(['胸']);
    assert.deepEqual(getRotation(), ['肩', '背中']);
    localStorage.setItem('rotation_parts', '{broken');
    assert.deepEqual(getRotation(), DEFAULT_ROTATION);
  });
  withLocalStorage({ getItem() { throw new Error('x'); }, setItem() { throw new Error('y'); } }, () => {
    assert.deepEqual(getRotation(), DEFAULT_ROTATION);
    assert.doesNotThrow(() => setRotation(['肩', '背中']));
  });
});

test('partCourse picks a course made only of that part', () => {
  const courses = [
    { name: '自宅 胸', exerciseIds: ['c'] },
    { name: '全身', exerciseIds: ['c', 'b'] },
    { name: '自宅 背中', exerciseIds: ['b', 'gone'] },
  ];
  assert.equal(partCourse(courses, EX, '胸').name, '自宅 胸');
  assert.equal(partCourse(courses, EX, '背中').name, '自宅 背中');
  assert.equal(partCourse(courses, EX, '腕'), null);
});

test('relativeDayLabel: 今日/昨日/N日前/まだ', () => {
  assert.equal(relativeDayLabel('2026-11-24', '2026-11-24'), '今日');
  assert.equal(relativeDayLabel('2026-11-23', '2026-11-24'), '昨日');
  assert.equal(relativeDayLabel('2026-11-21', '2026-11-24'), '3日前');
  assert.equal(relativeDayLabel('2026-10-31', '2026-11-24'), '24日前');
  assert.equal(relativeDayLabel('2026-11-25', '2026-11-24'), '今日');
  assert.equal(relativeDayLabel(undefined, '2026-11-24'), 'まだ');
  assert.equal(relativeDayLabel(null, '2026-11-24'), 'まだ');
});

test('courseHasOtherPart: 別の部位の種目を含むか', () => {
  assert.equal(courseHasOtherPart(['c'], EX, '腕'), true);
  assert.equal(courseHasOtherPart(['c', 'a'], EX, '腕'), true);
  assert.equal(courseHasOtherPart(['a'], EX, '腕'), false);
  assert.equal(courseHasOtherPart([], EX, '腕'), false);
  assert.equal(courseHasOtherPart(['zzz'], EX, '腕'), false);
});

test('getRotation returns a fresh array each time', () => {
  withLocalStorage(memStorage(), () => {
    const a = getRotation();
    a.reverse();
    assert.deepEqual(getRotation(), ['胸', '肩', '背中', '腕']);
    assert.deepEqual([...DEFAULT_ROTATION], ['胸', '肩', '背中', '腕']);
    assert.ok(Object.isFrozen(DEFAULT_ROTATION));
    const v = ['背中', '胸'];
    assert.notEqual(normalizeRotation(v), v);
  });
});

test('isValidRotation', () => {
  assert.equal(isValidRotation(['胸', '肩']), true);
  assert.equal(isValidRotation(['胸']), false);
  assert.equal(isValidRotation(['胸', '胸']), false);
  assert.equal(isValidRotation(['胸', 'その他']), false);
  assert.equal(isValidRotation(null), false);
});
