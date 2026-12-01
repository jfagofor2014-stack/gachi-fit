import { get, put } from '../db.js';
import { escapeHtml } from '../lib/html.js';
import { localDateStr } from '../lib/localdate.js';
import {
  computeCreature, weekStart, addDays, daysLeftInWeek, nextEvolutionIn, STAGE_NAMES,
  WEEKLY_GOAL, SESSION_SETS, DAY_SETS, DAILY_GOAL_DAYS, DAILY_KEEP_DAYS, DAILY_RULE_FROM, GAIN_FULL, LOSS_ONE, LOSS_ZERO, BONUS_PER_EVENT, MAX_EVENTS,
} from '../lib/creature.js';
import { monsterSvg } from '../lib/creatureArt.js';

const DOC_ID = 'creature';
const MOOD_LABEL = { genki: '元気', normal: 'ふつう', shobori: 'しょんぼり' };
const HISTORY_WEEKS = 8;

const md = (dateStr) => {
  const [, m, d] = dateStr.split('-');
  return `${Number(m)}/${Number(d)}`;
};

function weekIcon(w) {
  if (w.rest) return '休';
  if (!w.closed) return '進行中';
  if (w.rule === 'daily') {
    if (w.qualified >= DAILY_GOAL_DAYS) return '✔';
    return w.qualified >= DAILY_KEEP_DAYS ? '△' : '✕';
  }
  if (w.qualified >= WEEKLY_GOAL) return '✔';
  return w.qualified === 1 ? '△' : '✕';
}

function deltaText(w) {
  if (w.rest) return '±0';
  if (!w.closed) return '集計中';
  return `${w.delta > 0 ? '+' : ''}${w.delta}`;
}

function weekMessage(c, today) {
  const w = c.current;
  if (w.rest) return '今週はお休み';
  const goal = w.goal;
  if (w.qualified >= goal) return '今週の目標達成！';
  const unit = w.rule === 'daily' ? '日' : '回';
  return `あと${goal - w.qualified}${unit}で今週達成（残り${daysLeftInWeek(today)}日）`;
}

function weekRowHtml(w) {
  const sessions = w.sessions.length
    ? w.sessions.map((s) => `${md(s.date)} ${s.sets}セット${s.qualifies ? ' ✔' : ''}`).join('　')
    : '記録なし';
  return `<div class="creature-week-row">
    <div class="list-item" style="border:none;padding:0">
      <span><strong>${md(w.weekStart)}〜${md(addDays(w.weekStart, 6))}</strong>${w.rule === 'daily' ? '' : ' <span class="muted">（旧ルール）</span>'} ${weekIcon(w)}</span>
      <span class="muted">${deltaText(w)}</span>
    </div>
    <div class="muted">${escapeHtml(sessions)}</div>
    <button type="button" class="btn creature-rest" data-rest-week="${w.weekStart}">${w.rest ? 'お休みを戻す' : 'お休みにする'}</button>
  </div>`;
}

const RULES_HTML = `<div class="muted" style="margin-top:10px;font-size:13px;line-height:1.7">
  <div>・週は月曜〜日曜。週が終わってから強さが増減します</div>
  <div>・1日に${DAY_SETS}セット以上記録した日が「やった日」</div>
  <div>・週${DAILY_GOAL_DAYS}日以上で＋${GAIN_FULL}、${DAILY_KEEP_DAYS}〜${DAILY_GOAL_DAYS - 1}日で現状維持、1〜${DAILY_KEEP_DAYS - 1}日で−${LOSS_ONE}、0日で−${LOSS_ZERO}。お休みの週は増減なし</div>
  <div>・自己ベスト（推定1RMか、同じ重量以上での最大回数）を更新した種目1つにつき＋${BONUS_PER_EVENT}（週${MAX_EVENTS}種目まで。週${DAILY_GOAL_DAYS}日以上のときのみ）</div>
  <div>・${DAILY_RULE_FROM.replaceAll('-', '/')}より前の週はジム時代のルール（週${WEEKLY_GOAL}回×${SESSION_SETS}セット）で計算</div>
</div>`;

// ホームの最上部にキャラのカードを描く。状態は保存せず、履歴から毎回計算する
export async function renderCreatureCard(box, { workouts, sets, exercises, silent = false }) {
  const wasOpen = Boolean(box.querySelector('#creature-details')?.open);
  const today = localDateStr();

  let doc = await get('goals', DOC_ID);
  if (!doc) {
    doc = { id: DOC_ID, startWeek: weekStart(today), restWeeks: [], lastSeenStage: null };
    await put('goals', doc);
  }
  const c = computeCreature({
    workouts, sets, exercises, startWeek: doc.startWeek, restWeeks: doc.restWeeks || [], today,
  });

  // 段階が変わっていたら、一度だけお知らせする（初回は黙って保存）
  let notice = '';
  if (doc.lastSeenStage !== c.stage) {
    if (!silent && typeof doc.lastSeenStage === 'number') {
      notice = c.stage > doc.lastSeenStage
        ? `進化した！ ${STAGE_NAMES[doc.lastSeenStage]} → ${STAGE_NAMES[c.stage]}`
        : `弱くなってしまった… ${STAGE_NAMES[c.stage]}に戻った`;
    }
    doc = { ...doc, lastSeenStage: c.stage };
    await put('goals', doc);
  }

  const next = nextEvolutionIn(c.power);
  const cur = c.current;
  let dotsHtml;
  if (cur.rule === 'daily') {
    const done = new Set(cur.sessions.filter((s) => s.qualifies).map((s) => s.date));
    dotsHtml = Array.from({ length: 7 }, (_, i) => {
      const d = addDays(cur.weekStart, i);
      return `<span class="creature-day${d === today ? ' today' : ''}"><span class="cd-dot">${done.has(d) ? '●' : '○'}</span><span class="cd-wd">${'月火水木金土日'[i]}</span></span>`;
    }).join('');
  } else {
    dotsHtml = Array.from({ length: cur.goal }, (_, i) => (i < Math.min(cur.qualified, cur.goal) ? '●' : '○')).join(' ');
  }
  const unitLabel = cur.rule === 'daily' ? '日' : '回';
  const dotsLabel = `今週 ${cur.qualified}${unitLabel}／${cur.goal}${unitLabel}`;
  const streakHtml = c.streak > 0 ? `<div class="creature-streak">🔥 ${c.streak}日連続</div>` : '';
  const weeks = c.weeks.slice(-HISTORY_WEEKS).reverse();

  box.innerHTML = `
    ${notice ? `<div class="creature-notice">${escapeHtml(notice)}</div>` : ''}
    <div class="card creature">
      <div class="creature-main">
        <div class="creature-art" role="img" aria-label="${STAGE_NAMES[c.stage]}（${MOOD_LABEL[c.mood]}）">${monsterSvg(c.stage, c.mood)}</div>
        <div class="creature-info">
          <div class="creature-stage">${STAGE_NAMES[c.stage]} <span class="muted" style="font-size:14px;font-weight:600">${MOOD_LABEL[c.mood]}</span></div>
          <div class="creature-power"><div class="creature-power-fill" style="width:${c.power}%"></div></div>
          <div class="muted">強さ ${c.power}・${next === null ? '最高の姿' : `次の進化まであと${next}`}</div>
        </div>
      </div>
      <div class="creature-week">
        <span>今週</span><span class="creature-dots" role="img" aria-label="${dotsLabel}">${dotsHtml}</span><span>${escapeHtml(weekMessage(c, today))}</span>
      </div>
      ${streakHtml}
      <details id="creature-details" class="fold">
        <summary>くわしく</summary>
        ${weeks.map(weekRowHtml).join('')}
        ${RULES_HTML}
      </details>
    </div>`;
  box.querySelector('#creature-details').open = wasOpen;

  box.querySelectorAll('[data-rest-week]').forEach((btn) =>
    btn.addEventListener('click', async () => {
      box.querySelectorAll('[data-rest-week]').forEach((b) => { b.disabled = true; });
      const ws = btn.dataset.restWeek;
      const cur = (await get('goals', DOC_ID)) || doc;
      const rest = new Set(cur.restWeeks || []);
      if (rest.has(ws)) rest.delete(ws); else rest.add(ws);
      await put('goals', { ...cur, restWeeks: [...rest].sort() });
      await renderCreatureCard(box, { workouts, sets, exercises, silent: true });
    }));
}
