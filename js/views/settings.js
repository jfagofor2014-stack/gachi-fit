import { exportAll, importAll, getAll, put, remove, uid, get } from '../db.js';
import { localDateStr } from '../lib/localdate.js';
import { escapeHtml } from '../lib/html.js';
import { isCrewConfigured, watchAuth, signIn, signOutCrew } from '../lib/crew.js';
import { WEIGHT_STEPS, getWeightStep, setWeightStep } from '../lib/prefs.js';
import { ROTATION_CHOICES, getRotation, setRotation } from '../lib/rotation.js';

// 管理タブのセグメント切替で renderSettings が呼び直されるため、
// 世代カウンタで古い購読を確実に破棄する
let settingsCrewGen = 0;
let unsubSettingsAuth = null;

export async function renderSettings(el) {
  const key = localStorage.getItem('gemini_api_key') || '';
  const goal = (await get('goals', 'main')) || { id: 'main', competitionDate: '', targetWeight: '' };
  const patterns = await getAll('setPatterns');

  el.innerHTML = `
    <div class="card">
      <strong>メンバー共有</strong>
      <p class="muted">サインインすると、ホームでメンバーのジム予定を共有できます。</p>
      <div id="s-crew"></div>
    </div>

    <div class="card">
      <strong>既定インターバル秒数</strong>
      <p class="muted">記録タブのインターバルの初期値。</p>
      <input id="s-int" type="number" class="input" value="${localStorage.getItem('default_interval_sec') || '120'}" min="1" max="600" />
      <button id="s-int-save" class="btn btn-primary btn-block" style="margin-top:10px">秒数を保存</button>
    </div>

    <div class="card">
      <strong>重量の刻み（kg）</strong>
      <p class="muted">記録タブの重量の −／＋ で変わる量。</p>
      <div class="seg" id="s-step">
        ${WEIGHT_STEPS.map((v) => `<button type="button" data-step="${v}" class="${v === getWeightStep() ? 'sel' : ''}">${v}</button>`).join('')}
      </div>
    </div>

    <div class="card">
      <strong>部位のローテーション</strong>
      <p class="muted">タップで出し入れ（2部位以上）。上から順に回ります。</p>
      <div id="s-rot-chips" class="rot-chips"></div>
      <div id="s-rot-order"></div>
      <div id="s-rot-msg" class="muted" aria-live="polite"></div>
    </div>

    <div class="card">
      <strong>Gemini APIキー</strong>
      <p class="muted">AI分析に使用。キーはこの端末内のみに保存されます。</p>
      <input id="s-key" type="password" class="input" value="${key}" placeholder="AIza..." />
      <button id="s-key-save" class="btn btn-primary btn-block" style="margin-top:10px">キーを保存</button>
    </div>

    <div class="card">
      <strong>Obsidian vault名</strong>
      <p class="muted">「Obsidianに送る」で使用します。</p>
      <input id="s-vault" type="text" class="input" value="${(localStorage.getItem('obsidian_vault') || '').replace(/"/g, '&quot;')}" placeholder="例: MyVault" />
      <div class="field" style="margin-top:8px"><label>フォルダ（任意）</label>
        <input id="s-folder" type="text" class="input" value="${(localStorage.getItem('obsidian_folder') || '').replace(/"/g, '&quot;')}" placeholder="例: Training/GACHI-FIT" /></div>
      <button id="s-vault-save" class="btn btn-primary btn-block" style="margin-top:10px">vault名を保存</button>
    </div>

    <div class="card">
      <strong>大会・目標</strong>
      <div class="field" style="margin-top:8px"><label>大会日</label>
        <input id="s-comp" type="date" class="input" value="${goal.competitionDate || ''}" /></div>
      <div class="field"><label>目標体重(kg)</label>
        <input id="s-target" type="number" class="input" value="${goal.targetWeight || ''}" /></div>
      <button id="s-goal-save" class="btn btn-primary btn-block">目標を保存</button>
    </div>

    <div class="card">
      <strong>セットパターン管理</strong>
      <div class="row" style="margin-top:8px">
        <input id="s-pat" class="input" placeholder="新しいパターン名" />
        <button id="s-pat-add" class="btn btn-primary" style="flex:0 0 auto">追加</button>
      </div>
      <div id="s-pat-list"></div>
    </div>

    <div class="card">
      <strong>データのバックアップ</strong>
      <p class="muted">全データをJSONで書き出し・読み込みします。</p>
      <button id="s-export" class="btn btn-primary btn-block" style="margin-bottom:10px">エクスポート</button>
      <input id="s-file" type="file" accept="application/json" style="display:none" />
      <button id="s-import" class="btn btn-block">インポート</button>
      <div id="s-msg" class="muted" style="margin-top:10px"></div>
    </div>`;

  el.querySelectorAll('#s-step button').forEach((b) =>
    b.addEventListener('click', () => {
      setWeightStep(Number(b.dataset.step));
      el.querySelectorAll('#s-step button').forEach((x) => x.classList.toggle('sel', Number(x.dataset.step) === getWeightStep()));
    }));

  function renderRotation() {
    const rot = getRotation();
    el.querySelector('#s-rot-msg').textContent = '';
    el.querySelector('#s-rot-chips').innerHTML = ROTATION_CHOICES.map((p) =>
      `<button type="button" class="chip-tag rot-chip${rot.includes(p) ? ' sel' : ''}" data-rot="${p}" aria-pressed="${rot.includes(p)}">${p}</button>`).join('');
    el.querySelector('#s-rot-order').innerHTML = rot.map((p, i) => `
      <div class="list-item">
        <span>${i + 1}. ${p}</span>
        <span>
          <button type="button" class="btn rot-move" data-up="${i}" aria-label="${p}を上へ" ${i === 0 ? 'disabled' : ''}>↑</button>
          <button type="button" class="btn rot-move" data-down="${i}" aria-label="${p}を下へ" ${i === rot.length - 1 ? 'disabled' : ''}>↓</button>
        </span>
      </div>`).join('');
    el.querySelectorAll('#s-rot-chips [data-rot]').forEach((b) => b.addEventListener('click', () => {
      const cur = getRotation();
      const p = b.dataset.rot;
      if (cur.includes(p)) { if (cur.length <= 2) { el.querySelector('#s-rot-msg').textContent = 'ローテーションは2部位以上にしてください'; return; }
        setRotation(cur.filter((x) => x !== p)); }
      else setRotation([...cur, p]);
      renderRotation();
    }));
    const move = (i, d) => {
      const cur = getRotation();
      const j = i + d;
      if (j < 0 || j >= cur.length) return;
      [cur[i], cur[j]] = [cur[j], cur[i]];
      setRotation(cur);
      renderRotation();
    };
    el.querySelectorAll('#s-rot-order [data-up]').forEach((b) => b.addEventListener('click', () => move(Number(b.dataset.up), -1)));
    el.querySelectorAll('#s-rot-order [data-down]').forEach((b) => b.addEventListener('click', () => move(Number(b.dataset.down), 1)));
  }
  renderRotation();

  el.querySelector('#s-int-save').addEventListener('click', () => {
    const v = parseInt(el.querySelector('#s-int').value, 10);
    if (v >= 1 && v <= 600) {
      localStorage.setItem('default_interval_sec', String(v));
      el.querySelector('#s-msg').textContent = '既定インターバル秒数を保存しました。';
    } else {
      el.querySelector('#s-msg').textContent = '1〜600の範囲で入力してください。';
    }
  });

  el.querySelector('#s-key-save').addEventListener('click', () => {
    localStorage.setItem('gemini_api_key', el.querySelector('#s-key').value.trim());
    el.querySelector('#s-msg').textContent = 'APIキーを保存しました。';
  });

  el.querySelector('#s-vault-save').addEventListener('click', () => {
    localStorage.setItem('obsidian_vault', el.querySelector('#s-vault').value.trim());
    localStorage.setItem('obsidian_folder', el.querySelector('#s-folder').value.trim().replace(/^\/+|\/+$/g, ''));
    el.querySelector('#s-msg').textContent = 'Obsidian設定を保存しました。';
  });

  el.querySelector('#s-goal-save').addEventListener('click', async () => {
    await put('goals', { id: 'main',
      competitionDate: el.querySelector('#s-comp').value,
      targetWeight: parseFloat(el.querySelector('#s-target').value) || '' });
    el.querySelector('#s-msg').textContent = '目標を保存しました。';
  });

  function renderPatterns(list) {
    el.querySelector('#s-pat-list').innerHTML = list.map((p) => `
      <div class="list-item">
        <span class="pat-name" data-id="${p.id}">${p.name}</span>
        <span>
          <button class="btn btn-edit" data-edit="${p.id}" style="min-height:40px;padding:0 12px">編集</button>
          <button class="btn btn-danger" data-del="${p.id}" style="min-height:40px;padding:0 12px">削除</button>
        </span>
      </div>`).join('') || '<p class="muted">パターンがありません。</p>';
    el.querySelectorAll('#s-pat-list [data-del]').forEach((b) =>
      b.addEventListener('click', async () => { await remove('setPatterns', b.dataset.del); renderPatterns(await getAll('setPatterns')); }));
    el.querySelectorAll('#s-pat-list [data-edit]').forEach((b) =>
      b.addEventListener('click', async () => {
        const p = (await getAll('setPatterns')).find((x) => x.id === b.dataset.edit);
        const name = prompt('パターン名を編集', p.name);
        if (name && name.trim()) { p.name = name.trim(); await put('setPatterns', p); renderPatterns(await getAll('setPatterns')); }
      }));
  }

  el.querySelector('#s-pat-add').addEventListener('click', async () => {
    const name = el.querySelector('#s-pat').value.trim();
    if (!name) return;
    await put('setPatterns', { id: uid(), name });
    el.querySelector('#s-pat').value = '';
    renderPatterns(await getAll('setPatterns'));
  });

  renderPatterns(patterns);

  el.querySelector('#s-export').addEventListener('click', async () => {
    const obj = await exportAll();
    const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `gachi-fit-${localDateStr()}.json`;
    a.click(); URL.revokeObjectURL(url);
    el.querySelector('#s-msg').textContent = 'エクスポートしました。';
  });

  const fileInput = el.querySelector('#s-file');
  el.querySelector('#s-import').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    if (!file) return;
    const msg = el.querySelector('#s-msg');
    try {
      const obj = JSON.parse(await file.text());
      await importAll(obj);
      msg.textContent = 'インポートが完了しました。';
    } catch (e) { msg.textContent = 'インポート失敗: ' + e.message; }
    fileInput.value = '';
  });

  const gen = ++settingsCrewGen;
  if (unsubSettingsAuth) { unsubSettingsAuth(); unsubSettingsAuth = null; }
  const crewBox = el.querySelector('#s-crew');
  if (!isCrewConfigured()) {
    crewBox.innerHTML = '<p class="muted">共有機能は未設定です。</p>';
    return;
  }

  // エラーはボタンを消さずに下へ添える（その場で再試行できるようにする）
  function renderCrew(user, errorMsg) {
    crewBox.innerHTML = user
      ? `<p class="muted">${escapeHtml(user.displayName)}（${escapeHtml(user.email)}）でサインイン中</p>
         <button id="s-signout" class="btn btn-block mt-2">サインアウト</button>`
      : '<button id="s-signin" class="btn btn-primary btn-block mt-2">Googleでサインイン</button>';
    if (errorMsg) {
      const p = document.createElement('p');
      p.className = 'error';
      p.textContent = errorMsg;
      crewBox.appendChild(p);
    }
    const inBtn = crewBox.querySelector('#s-signin');
    if (inBtn) inBtn.addEventListener('click', async () => {
      try { await signIn(); }
      catch (e) { renderCrew(null, 'サインインできませんでした: ' + e.message); }
    });
    const outBtn = crewBox.querySelector('#s-signout');
    if (outBtn) outBtn.addEventListener('click', async () => {
      try { await signOutCrew(); }
      catch (e) { renderCrew(user, 'サインアウトできませんでした: ' + e.message); }
    });
  }

  const unsubAuth = await watchAuth((user) => {
    if (gen !== settingsCrewGen) return;
    renderCrew(user, '');
  });
  if (gen !== settingsCrewGen) { unsubAuth(); return; }
  unsubSettingsAuth = unsubAuth;
}
