import { escapeHtml } from '../lib/html.js';
import { localDateStr } from '../lib/localdate.js';
import { getEnv, visibleExercises } from '../lib/env.js';
import { categoryKey } from '../lib/volume.js';
import { getRotation, todaysPart, lastTrainedByPart, relativeDayLabel } from '../lib/rotation.js';

// ホーム最上部の「今日の部位」カード
export function renderTodaysPartCard(box, { sets, workouts, exercises, navigate }) {
  const today = localDateStr();
  const rotation = getRotation();
  const { part, done } = todaysPart({ rotation, sets, workouts, exercises, today });
  const last = lastTrainedByPart(sets, workouts, exercises);
  const list = rotation.map((p) => {
    const label = relativeDayLabel(last.get(p), today);
    return `<span class="tp-item${p === part ? ' now' : ''}">${escapeHtml(p)} ${escapeHtml(label)}</span>`;
  }).join('');
  const noHome = !visibleExercises(exercises, getEnv()).some((e) => categoryKey(e) === part);
  box.innerHTML = `<div class="card today-part">
      <div class="tp-title">${done
        ? `今日は<b>${escapeHtml(part)}</b>をやりました`
        : `今日は<b>${escapeHtml(part)}</b>の日`}</div>
      ${noHome ? `<div class="muted">自宅でできる${escapeHtml(part)}の種目がまだありません</div>` : ''}
      <div class="tp-list">${list}</div>
      <button type="button" class="btn btn-primary btn-block" id="tp-start">${noHome ? '種目を登録する' : done ? '続きを記録する' : '始める'}</button>
    </div>`;
  box.querySelector('#tp-start').addEventListener('click', () => (noHome
    ? navigate('manage', { section: 'exercises' })
    : navigate('workout', { initialPart: part })));
}
