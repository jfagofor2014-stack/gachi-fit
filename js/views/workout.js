import { getAll, put, remove, uid } from '../db.js';
import { estimate1RM, computePRs } from '../lib/calc.js';
import { formatMinutes } from '../lib/duration.js';
import { durationMinutes, autoTimeRange, effectiveTimeRange, durationLineText } from '../lib/timerange.js';
import { localDateStr } from '../lib/localdate.js';
import { groupConsecutiveSets } from '../lib/groupSets.js';
import { escapeHtml } from '../lib/html.js';
import { openSetEditor } from './set-editor.js';
import { intervalSecsHtml, intervalBarHtml, initIntervalBar, startRest } from './workout/interval-bar.js';
import { exerciseHeaderHtml, createExercisePanel } from './workout/exercise-panel.js';
import { currentSetHtml, createCurrentSet } from './workout/current-set.js';
import { toSlots, lastSessionSlots, initialSetValues, previousForSet, lastDropChain, nextDropWeight,
  exerciseUsage, sortByUsage, suggestNext, openDropChain } from '../lib/logging.js';
import { openExerciseSheet } from './workout/exercise-sheet.js';
import { getWeightStep } from '../lib/prefs.js';
import { loadLogState, saveLogState } from '../lib/logState.js';
import { getEnv, visibleExercises, courseAvailable } from '../lib/env.js';
import { latestBodyWeight } from '../lib/bodyweight.js';
import { partCourse, courseHasOtherPart } from '../lib/rotation.js';
import { categoryKey } from '../lib/volume.js';

const todayStr = () => localDateStr();

// 連続呼び出しのread-modify-write競合を避けるため直列化する
let patchQueue = Promise.resolve();

function patchTodayWorkout(patch = {}) {
  const run = patchQueue.then(async () => {
    const today = todayStr();
    const workouts = await getAll('workouts');
    let w = workouts.find((x) => x.date === today);
    if (!w) w = { id: uid(), date: today, note: '' };
    Object.assign(w, patch);
    await put('workouts', w);
    return w;
  });
  patchQueue = run.catch(() => {});
  return run;
}

export async function renderWorkout(el, navigate, opts = {}) {
  const allExercises = await getAll('exercises');
  const env = getEnv();
  // 選択・提案には環境で絞った種目、名前の解決（本日のセットなど）には全種目を使う
  const exercises = visibleExercises(allExercises, env);
  const allSets = await getAll('sets');
  const prs = computePRs(allSets);
  const courses = (await getAll('courses')).filter((c) => courseAvailable(c, allExercises, env));
  const bodyWeightNow = latestBodyWeight(await getAll('bodyWeights'));
  const todayWorkout = (await getAll('workouts')).find((w) => w.date === todayStr());
  const defaultSec = parseInt(localStorage.getItem('default_interval_sec') || '120', 10);
  const intervalChoices = [60, 90, 120, 180];

  if (!exercises.length) {
    // 絞り込みで0件になった（登録はある）場合と、そもそも未登録の場合で案内を分ける
    const msg = allExercises.length
      ? '自宅でできる種目がありません。ホームの「自宅向けの種目とコースをまとめて追加」を押してください。'
      : '先に「管理」タブで種目を登録してください。';
    el.innerHTML = `<h2 class="view-title">記録</h2>
      <div class="card"><p class="muted">${msg}</p></div>`;
    return;
  }

  el.innerHTML = `
    <h2 class="view-title">記録</h2>
    ${exerciseHeaderHtml()}
    ${currentSetHtml()}

    <details class="card fold">
      <summary><strong>本日のセット</strong></summary>
      <div id="w-today" class="mt-2"></div>
    </details>

    <details class="card fold">
      <summary><strong>本日の感想</strong></summary>
      <p class="muted mt-2">AI分析の対象になります。</p>
      <textarea id="w-impression" class="input mt-2" rows="3" style="resize:vertical">${todayWorkout ? escapeHtml(todayWorkout.note || '') : ''}</textarea>
      <button id="w-impression-save" class="btn btn-block mt-2">感想を保存</button>
    </details>

    <details class="card fold">
      <summary><strong>時間</strong></summary>
      <div class="row">
        <div class="field"><label>開始</label>
          <input id="w-start" type="time" class="input" value="" /></div>
        <div class="field"><label>終了</label>
          <input id="w-end" type="time" class="input" value="" /></div>
      </div>
      <div id="w-dur" class="muted"></div>
      <div class="field mt-2"><label>インターバル秒数</label>
        ${intervalSecsHtml(intervalChoices, defaultSec)}</div>
    </details>

    ${intervalBarHtml(defaultSec)}`;

  // トレーニング時間。手入力があればそれ、なければ今日のセットの記録時刻から自動
  // 最新の今日の workout は patchTodayWorkout の返り値で持つ（画面を開いたときの todayWorkout は古くなる）
  let timeWorkout = todayWorkout || null;
  let todayWorkoutId = todayWorkout ? todayWorkout.id : null;
  const startInput = el.querySelector('#w-start');
  const endInput = el.querySelector('#w-end');
  const durBox = el.querySelector('#w-dur');

  // withInputs: 開始・終了の入力欄も書き換える（操作中の欄は触らない）
  function refreshTimeFold(withInputs = true, force = false) {
    const todaySets = todayWorkoutId ? allSets.filter((s) => s.workoutId === todayWorkoutId) : [];
    const range = effectiveTimeRange(timeWorkout, todaySets);
    if (withInputs) {
      if (force || document.activeElement !== startInput) startInput.value = range ? range.startTime : '';
      if (force || document.activeElement !== endInput) endInput.value = range ? range.endTime : '';
    }
    durBox.innerHTML = `<span>${escapeHtml(durationLineText(range, formatMinutes))}</span>`
      + (range && range.manual ? ' <button type="button" class="btn" data-time-reset>自動に戻す</button>' : '');
  }

  async function saveTimeRange() {
    const start = startInput.value;
    const end = endInput.value;
    const mins = durationMinutes(start, end);
    // 時刻ホイールを回して元の値に戻しただけなら、手入力として固定せず自動のままにする
    const todaySets = todayWorkoutId ? allSets.filter((s) => s.workoutId === todayWorkoutId) : [];
    const auto = autoTimeRange(todaySets);
    const sameAsAuto = auto && start === auto.startTime && end === auto.endTime;
    const w = await patchTodayWorkout(sameAsAuto
      ? { startTime: '', endTime: '', durationSec: 0 }
      : { startTime: start, endTime: end, durationSec: mins * 60 });
    if (w.date === todayStr()) timeWorkout = w;
    // 片方だけ入力中でも、入力欄は書き換えない
    refreshTimeFold(false);
  }
  startInput.addEventListener('change', saveTimeRange);
  endInput.addEventListener('change', saveTimeRange);
  durBox.addEventListener('click', async (e) => {
    if (!e.target.closest('[data-time-reset]')) return;
    const w = await patchTodayWorkout({ startTime: '', endTime: '', durationSec: 0 });
    if (w.date === todayStr()) timeWorkout = w;
    refreshTimeFold(true, true);
  });

  // 感想
  el.querySelector('#w-impression-save').addEventListener('click', async () => {
    await patchTodayWorkout({ note: el.querySelector('#w-impression').value });
    el.querySelector('#w-impression-save').textContent = '保存しました';
    setTimeout(() => { el.querySelector('#w-impression-save').textContent = '感想を保存'; }, 1500);
  });

  // ---- 1セットずつ記録する ----
  let today = todayStr();
  let workouts = await getAll('workouts');
  const logState = loadLogState(today);
  let currentExId = null;
  let busy = false;

  const exById = (id) => allExercises.find((e) => e.id === id);
  const todaySetsOf = (exId) => (todayWorkoutId
    ? allSets.filter((s) => s.workoutId === todayWorkoutId && s.exerciseId === exId) : []);
  const dropActiveFor = (exId) => Boolean(logState.drop && logState.drop.exerciseId === exId);
  // 組の種目がすべて選べるときだけスーパーセットとして扱う（削除・絞り込みで欠けたら組を解く）
  const supersetActive = () => Boolean(logState.superset
    && logState.superset.exerciseIds.every((id) => exercises.some((e) => e.id === id)));
  const closeDrop = () => { if (logState.drop) { logState.drop = null; saveLogState(logState); } };

  // 種目が決まったら、今日の札・前回の値・初期値でカードを作り直す
  function loadCard(exId) {
    currentExId = exId;
    const ex = exById(exId);
    const isBodyweight = Boolean(ex && ex.bodyweight);
    const todaySlots = toSlots(todaySetsOf(exId));
    const lastSlots = lastSessionSlots(allSets, workouts, exId, today);
    card.setChips(todaySlots);
    card.setError('');
    // 連なりのセットが消されていたら連なりを閉じ、残っていれば位置を数え直す
    const chain = dropActiveFor(exId) ? openDropChain(todaySetsOf(exId), logState.drop) : [];
    if (dropActiveFor(exId) && chain.length !== logState.drop.dropIndex) {
      if (chain.length) logState.drop.dropIndex = chain.length;
      else logState.drop = null;
      saveLogState(logState);
    }
    if (dropActiveFor(exId)) {
      const last = chain[chain.length - 1];
      card.setValues({
        weight: nextDropWeight({ currentWeight: last.weight, dropIndex: logState.drop.dropIndex,
          lastChain: lastDropChain(allSets, workouts, exId, today), step: getWeightStep() }),
        reps: last.reps,
      });
      card.setHeading(`セット${todaySlots.length}・ドロップ${logState.drop.dropIndex}`);
      card.setMode({ showDrop: true, showAssist: false });
    } else {
      if (dropActiveFor(exId)) closeDrop();
      card.setValues(initialSetValues({ todaySlots, lastSlots, bodyWeight: bodyWeightNow, isBodyweight }));
      const n = todaySlots.length + 1;
      const prev = previousForSet(lastSlots, n);
      card.setHeading(prev ? `セット${n}（前回 ${prev.weight}kg×${prev.reps}）` : `セット${n}`);
      card.setMode({ showDrop: !supersetActive(), showAssist: true });
    }
    card.setHint(isBodyweight && !bodyWeightNow ? '体重が未登録です。重量欄に体重を入力してください' : '');
  }

  // 画面を開いたまま日付が変わったら、その日の状態（組・連なり・コース）を新しい日のものにする
  function rollDayIfNeeded() {
    const now = todayStr();
    if (now === today) return false;
    today = now;
    todayWorkoutId = null;
    timeWorkout = null;
    refreshTimeFold(true);
    Object.assign(logState, loadLogState(today));
    return true;
  }

  async function record(isDrop) {
    if (busy || !currentExId) return;
    if (rollDayIfNeeded()) { showContext(); loadCard(currentExId); }
    const v = card.values();
    if (!(v.weight > 0) || !(v.reps > 0)) { card.setError('重量と回数を入れてください'); return; }
    // 保存を待つ間に種目や組が変わっても、押した時点の種目・組・連なりで保存する
    const exId = currentExId;
    const ss = supersetActive() ? logState.superset : null;
    const chainGroupId = !ss && dropActiveFor(exId) ? logState.drop.groupId : null;
    // 連なりの2件目以降は補助回数を持たない。最初の1件は入力どおり保存する
    const assisted = chainGroupId ? 0 : v.assistedReps;
    if (assisted > v.reps) { card.setError('補助回数は回数以下にしてください'); return; }
    busy = true;
    card.setBusy(true);
    card.setError('');
    let saved = false;
    try {
      const workout = await patchTodayWorkout();
      todayWorkoutId = workout.id;
      if (!workouts.some((w) => w.id === workout.id)) workouts = [...workouts, workout];
      const set = {
        id: uid(), workoutId: workout.id, exerciseId: exId, weight: v.weight, reps: v.reps,
        assistedReps: assisted, estimated1RM: estimate1RM(v.weight, v.reps - assisted),
        targetWeight: prs[exId] || null, createdAt: Date.now(),
      };
      let newChain = null;
      if (ss) {
        set.groupId = ss.groupId; set.groupType = 'superset';
      } else if (chainGroupId) {
        set.groupId = chainGroupId; set.groupType = 'dropset';
      } else if (isDrop) {
        newChain = { exerciseId: exId, groupId: uid(), dropIndex: 0 };
        set.groupId = newChain.groupId; set.groupType = 'dropset';
      }
      await put('sets', set);
      allSets.push(set);
      saved = true;
      // メモの保存や画面の更新で失敗しても、セットは保存済み。「保存できませんでした」とは出さない
      try { await put('sensoryLogs', { id: uid(), setId: set.id, note: v.note }); } catch { /* メモだけ失う */ }
      const est = set.estimated1RM;
      if (!(prs[exId] >= est)) prs[exId] = est;
      card.clearDetails();
      if (currentExId !== exId) {
        // 保存中に別の種目へ切り替えられた。状態は進めず、今の種目の表示だけ更新する
        loadCard(currentExId);
      } else if (ss) {
        // 組の次の種目へ。組の最後を記録したら休憩に入り、最初の種目へ戻る
        const next = (ss.index + 1) % ss.exerciseIds.length;
        if (next === 0) startRest();
        ss.index = next;
        saveLogState(logState);
        goTo(ss.exerciseIds[next]);
      } else if (isDrop) {
        if (newChain) logState.drop = newChain;
        logState.drop.dropIndex += 1;
        saveLogState(logState);
        loadCard(exId);
      } else {
        closeDrop();
        startRest();
        loadCard(exId);
      }
      timeWorkout = workout;
      refreshTimeFold(true);
      await renderToday(el, allExercises, reloadAfterEdit);
      await exPanel.refresh();
    } catch (e) {
      // 保存できなかったときだけ知らせる。札は増やさない
      if (!saved && el.isConnected) card.setError('保存できませんでした: ' + e.message);
    } finally {
      busy = false;
      card.setBusy(false);
    }
  }

  // 札や「本日のセット」で編集・削除したら、DBから読み直して描き直す
  async function reloadAfterEdit() {
    allSets.splice(0, allSets.length, ...(await getAll('sets')));
    // 消したセットのPRが残らないよう、作り直してから入れ替える
    for (const k of Object.keys(prs)) delete prs[k];
    Object.assign(prs, computePRs(allSets));
    loadCard(currentExId);
    refreshTimeFold(true);
    await renderToday(el, allExercises, reloadAfterEdit);
    await exPanel.refresh();
  }

  const card = createCurrentSet(el, {
    getStep: getWeightStep,
    onRecord: () => record(false),
    onDrop: () => record(true),
    onChipTap: (setId) => openSetEditor(setId, reloadAfterEdit),
  });

  const exPanel = createExercisePanel(el, { allExercises, prs, onOpen: () => openSheet() });

  // シート・コースから種目を切り替える
  function goTo(exId) {
    loadCard(exId);
    exPanel.setExercise(exId);
  }

  function switchExercise(exId) {
    if (!exId || exId === currentExId) return;
    if (logState.drop && logState.drop.exerciseId !== exId) closeDrop();
    if (logState.superset) {
      const i = logState.superset.exerciseIds.indexOf(exId);
      if (i === -1) dissolveSuperset(false);
      else { logState.superset.index = i; saveLogState(logState); }
    }
    goTo(exId);
  }

  function startSuperset(ids) {
    closeDrop();
    logState.superset = { exerciseIds: ids, index: 0, groupId: uid() };
    saveLogState(logState);
    showContext();
    goTo(ids[0]);
  }

  function dissolveSuperset(reload = true) {
    logState.superset = null;
    saveLogState(logState);
    showContext();
    if (reload && currentExId) loadCard(currentExId);
  }

  const visibleIds = () => exercises.map((e) => e.id);
  const doneTodayIds = () => [...new Set(todayWorkoutId
    ? allSets.filter((s) => s.workoutId === todayWorkoutId).map((s) => s.exerciseId) : [])];
  const firstCourseExercise = () => logState.courseIds.find((id) =>
    visibleIds().includes(id) && !doneTodayIds().includes(id)) || null;
  const showContext = () => exPanel.setContext({
    courseName: logState.courseIds.length ? logState.courseName : '',
    supersetNames: supersetActive() ? logState.superset.exerciseIds.map((id) => exById(id).name) : [],
    onDissolve: () => dissolveSuperset(),
  });

  function setCourse({ courseIds, courseName }) {
    logState.courseIds = courseIds;
    logState.courseName = courseName;
    saveLogState(logState);
    showContext();
  }

  function openSheet(initialTab) {
    openExerciseSheet({
      initialTab,
      exercises,
      usage: exerciseUsage(allSets, workouts, today),
      currentExerciseId: currentExId,
      suggest: (courseIds) => suggestNext({
        courseIds, currentExerciseId: currentExId, doneTodayIds: doneTodayIds(),
        sets: allSets, workouts, today, availableIds: visibleIds(),
      }),
      courses,
      logState,
      onPick: switchExercise,
      onCourse: setCourse,
      onStartSuperset: startSuperset,
    });
  }

  // ホームのコースボタンから来たら、今日だけのコースとして持つ
  if (opts.initialCourseId && courses.some((c) => c.id === opts.initialCourseId)) {
    const c = courses.find((x) => x.id === opts.initialCourseId);
    setCourse({ courseIds: c.exerciseIds, courseName: c.name });
  }
  // ホームの「今日の部位」から来たら、その部位のコースを今日だけのコースとして持つ。なければ部位の種目で開く
  const homePart = opts.initialPart || null;
  const homePartCourse = homePart ? partCourse(courses, allExercises, homePart) : null;
  if (homePartCourse) setCourse({ courseIds: homePartCourse.exerciseIds, courseName: homePartCourse.name });
  // コースのない部位を始めるときは、その日に持っていた別の部位のコースを外す
  if (homePart && !homePartCourse && courseHasOtherPart(logState.courseIds, allExercises, homePart)) {
    setCourse({ courseIds: [], courseName: '' });
  }
  const partExercises = homePart && !homePartCourse
    ? exercises.filter((e) => categoryKey(e) === homePart) : [];
  showContext();

  // 開いたときの種目: 続いているドロップの種目 → ホームから来たコースの最初の未実施 → 今日最後に記録した種目
  // → コースの最初の未実施 → よく使う種目。先頭の種目で開くと、続いていたドロップの連なりが途切れてしまう
  const lastToday = todayWorkoutId
    ? allSets.filter((s) => s.workoutId === todayWorkoutId && visibleIds().includes(s.exerciseId))
      .sort((a, b) => b.createdAt - a.createdAt)[0]
    : null;
  // 今日すでにその部位を記録していれば、その部位で最後に記録した種目で開く
  const lastTodayPart = homePart && !homePartCourse ? (lastToday && allSets
    .filter((s) => s.workoutId === todayWorkoutId && visibleIds().includes(s.exerciseId)
      && categoryKey(exById(s.exerciseId) || {}) === homePart)
    .sort((a, b) => b.createdAt - a.createdAt)[0]) || null : null;
  const fromHome = Boolean(opts.initialCourseId) || Boolean(homePartCourse);
  if (logState.superset && !supersetActive()) { logState.superset = null; saveLogState(logState); }
  const startExId =
    (supersetActive() ? logState.superset.exerciseIds[logState.superset.index] || logState.superset.exerciseIds[0] : null)
    || (logState.drop && visibleIds().includes(logState.drop.exerciseId) ? logState.drop.exerciseId : null)
    || (fromHome ? firstCourseExercise() : null)
    || (lastTodayPart ? lastTodayPart.exerciseId : null)
    || (partExercises.length ? sortByUsage(partExercises, exerciseUsage(allSets, workouts, today))[0].id : null)
    || (lastToday ? lastToday.exerciseId : null)
    || firstCourseExercise()
    || sortByUsage(exercises, exerciseUsage(allSets, workouts, today))[0].id;
  refreshTimeFold(true);
  initIntervalBar(el, defaultSec);
  switchExercise(startExId);
  if (partExercises.length && !lastTodayPart) openSheet(homePart);

  await renderToday(el, allExercises, reloadAfterEdit);
}

async function renderToday(el, exercises, onChanged) {
  const today = localDateStr();
  const workouts = await getAll('workouts');
  const workout = workouts.find((w) => w.date === today);
  const box = el.querySelector('#w-today');
  if (!workout) { box.innerHTML = '<p class="muted">まだ記録なし</p>'; return; }
  const sets = (await getAll('sets')).filter((s) => s.workoutId === workout.id)
    .sort((a, b) => b.createdAt - a.createdAt);
  const nameOf = (id) => exercises.find((e) => e.id === id)?.name || '?';
  const setRow = (s) => `<div class="list-item">
      <span>${escapeHtml(nameOf(s.exerciseId))} ${s.weight}kg × ${s.reps}${s.assistedReps ? `（補助${s.assistedReps}）` : ''}<br>
        <span class="muted" style="font-size:12px">1RM ${s.estimated1RM.toFixed(0)}</span></span>
      <span>
        <button class="btn btn-edit" data-edit="${s.id}" style="min-height:40px;padding:0 12px">編集</button>
        <button class="btn btn-danger" data-del="${s.id}" style="min-height:40px;padding:0 12px">削除</button>
      </span>
    </div>`;
  const groupLabel = { superset: '🔗 スーパーセット', dropset: '🔻 ドロップセット' };
  const groups = groupConsecutiveSets(sets);
  box.innerHTML = groups.map((g) => g.groupType
    ? `<div style="border:1px solid #333;border-radius:8px;padding:8px;margin-bottom:8px">
         <div class="muted" style="margin-bottom:4px">${groupLabel[g.groupType]}</div>
         ${g.sets.map(setRow).join('')}
       </div>`
    : setRow(g.sets[0])
  ).join('') || '<p class="muted">まだ記録なし</p>';

  box.querySelectorAll('[data-edit]').forEach((b) =>
    b.addEventListener('click', () => openSetEditor(b.dataset.edit, () => (onChanged ? onChanged() : renderToday(el, exercises)))));
  box.querySelectorAll('[data-del]').forEach((b) =>
    b.addEventListener('click', async () => {
      const setId = b.dataset.del;
      await remove('sets', setId);
      const allLogs = await getAll('sensoryLogs');
      for (const l of allLogs.filter((l) => l.setId === setId)) await remove('sensoryLogs', l.id);
      if (onChanged) onChanged(); else renderToday(el, exercises);
    }));
}
