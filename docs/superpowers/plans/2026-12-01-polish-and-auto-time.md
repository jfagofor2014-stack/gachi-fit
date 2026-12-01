# 後回しの小さな点の修正と、トレーニング時間の自動記録 実装計画

**目的:** v32（毎日の自宅トレ・部位ローテーション）で後回しにした小さな点を直す。あわせて、手入力していた開始・終了時刻を、その日のセットを記録した時刻から自動で出す（ユーザー依頼 2026-12-01「記録をつけた時間と終わった時間などで省力できるようにしてください」）。

**元の仕様:** `docs/superpowers/specs/2026-11-24-daily-home-rotation-design.md`（ローテーション・キャラ）。時間の自動化は下の「決めたこと」が仕様。

**作り:** Vanilla JS（ES modules、ビルドなし）、IndexedDB、Service Worker（`sw.js` の `CACHE`）。テストは `node --test`（今は238件すべて通る）。

## 全体の約束（Global Constraints）

- UI の文言は日本語。タップ対象は44px以上。375px幅で横スクロールが出ないこと
- 過去の記録は書き換えない（自動の時刻は表示のたびに計算し、DBに書かない）
- 1セットずつ記録する流れのタップ数を増やさない
- 純粋関数には単体テストを付ける。テストは `node --test` で全件通すこと
- コミットは小さく、メッセージは英語の `fix:` / `feat:` / `chore:` / `test:` で始める。末尾に `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`

## 決めたこと（ルール）

1. **ジム専用の種目しかない部位**（自宅で使える種目が0件の部位）が今日の部位になったとき: ホームの「今日の部位」カードに「自宅でできる◯◯の種目がまだありません」と出し、ボタンを「種目を登録する」にする。押すと `navigate('manage', { section: 'exercises' })`。自宅で使える種目は `visibleExercises(exercises, getEnv())`（`js/lib/env.js`）で求める
2. **`getRotation` / `normalizeRotation` は毎回新しい配列を返す**。`DEFAULT_ROTATION` は `Object.freeze` する。`setRotation` は値が正しいかを同一性（`!==`）ではなく判定関数で調べる
3. **ローテーションが2部位のときに外そうとしたら**、設定に「ローテーションは2部位以上にしてください」と出す（`aria-live="polite"`）。次に出し入れ・並べ替えが成功したら消す
4. **「続きを記録する」**: その部位のコースがなく、今日その部位をすでに記録していれば、今日その部位で最後に記録した種目で開き、種目選択シートは開かない。コースがある部位は今のまま（最初の未実施の種目）。今日まだその部位を記録していなければ今のまま（よく使う種目で開いてシートを出す）
5. **`relativeDayLabel` の未来の日付**（端末の時計ずれなど）は「今日」。今の挙動のまま、テストを足す
6. **連続日数はキャラの開始週より前を数えない**。`streakDays` に `from`（月曜の 'YYYY-MM-DD'）を足し、`computeCreature` は計算に使う最初の週（`first`）を渡す
7. **今週の7つの丸の下に曜日**（月〜日）を小さく出す。今日の枠は今のまま
8. **トレーニング時間の自動化**
   - 自動の開始 = その日の最初のセットを記録した時刻、自動の終了 = 最後のセットを記録した時刻（端末のローカル時刻、'HH:MM'）。所要 = 終了 − 開始（分、切り捨て）。セットが0件なら自動の時刻はない
   - 手入力がある日（`workout.durationSec > 0`）は手入力を優先する
   - 記録タブの「時間」: 開始・終了の入力欄に、手入力があればその値、なければ自動の値を入れて表示する。所要の行に、自動のときは「（記録から自動）」、手入力のときは「（手入力）」と「自動に戻す」ボタンを出す。入力欄を変えたら今までどおり手入力として保存する。「自動に戻す」は `startTime: '', endTime: '', durationSec: 0` を保存して自動表示に戻す
   - セットを記録・編集・削除したら、自動のときは「時間」の表示を更新する
   - 履歴の日の詳細の「時間: ◯分」と、書き出し（`buildDayData` の `durationMin`）は、手入力がなければ自動の所要を使う
   - キャラの計算（`sessionMinutes`）は変えない
9. **やらないこと**: 休眠中の「みんなの予定」（`plan-editor.js`）はジム向けの文言のまま触らない

---

## Task 1: 純粋関数（ローテーション・連続日数・自動の時刻）

**ファイル:** `js/lib/rotation.js`, `js/lib/creature.js`, `js/lib/timerange.js`, `test/rotation.test.js`, `test/creature.test.js`, `test/timerange.test.js`

### 1-1. rotation.js（ルール2）

```js
export const DEFAULT_ROTATION = Object.freeze(['胸', '肩', '背中', '腕']);

export function isValidRotation(value) {
  return Array.isArray(value)
    && value.length >= 2
    && value.every((p) => ROTATION_CHOICES.includes(p))
    && new Set(value).size === value.length;
}

export function normalizeRotation(value) {
  return isValidRotation(value) ? [...value] : [...DEFAULT_ROTATION];
}
```

- `getRotation` の catch も `[...DEFAULT_ROTATION]` を返す
- `setRotation(parts)`: `if (!isValidRotation(parts)) return;` のあと `localStorage.setItem(KEY, JSON.stringify(parts))`
- 既存テスト `normalizeRotation rejects bad values` は `deepEqual` なのでそのまま通る

テストを足す:

```js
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
```

（`withLocalStorage` と `memStorage` は `test/rotation.test.js` にすでにある。import に `isValidRotation` を足す）

### 1-2. relativeDayLabel の未来日（ルール5）

`test/rotation.test.js` の `relativeDayLabel` のテストに足す:

```js
  assert.equal(relativeDayLabel('2026-11-25', '2026-11-24'), '今日');
```

### 1-3. 連続日数と開始週（ルール6）

`streakDays({ sessions, today, restWeeks = [], from = null })`。数える下限は `from` があれば `max(earliest, from)`:

```js
  const floor = from && from > earliest ? from : earliest;
  ...
  while (day >= floor) {
```

`computeCreature` の最後: `streakDays({ sessions: sessionsAll, today, restWeeks, from: first })`

テストを足す:

```js
test('streakDays does not count days before the start week', () => {
  const c = run(days(['2026-11-20', '2026-11-21', '2026-11-22', '2026-11-23', '2026-11-24'], 4),
    { startWeek: '2026-11-23', today: '2026-11-24' });
  assert.equal(c.streak, 2);
  const sessions = c.weeks.flatMap((w) => w.sessions);
  assert.equal(streakDays({ sessions, today: '2026-11-24', restWeeks: [], from: '2026-11-23' }), 2);
});
```

（`run`, `days` は `test/creature.test.js` にすでにある。`run` の週一覧は startWeek からなので、`sessions` には startWeek より前の日が入らないことがある。その場合でも `c.streak` の確認が本体。`buildSessions` を直接使ってもよい）

### 1-4. 自動の時刻（ルール8）

`js/lib/timerange.js` に足す:

```js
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
```

テスト（ローカル時刻で組み立てるので、どのタイムゾーンでも通る）:

```js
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
```

**終わったら:** `node --test` で全件通ること。コミットは1〜3個。

---

## Task 2: 画面の小さな修正（ルール1・3・4・7）

**ファイル:** `js/views/todays-part.js`, `js/views/home.js`（必要なら）, `js/views/settings.js`, `js/views/workout.js`, `js/views/creature.js`, `css/` のスタイル

- **ルール1** `todays-part.js`: 自宅で使える種目のうち `categoryKey(e) === part` が0件なら、タイトルの下に「自宅でできる◯◯の種目がまだありません」（muted）を出し、ボタンを「種目を登録する」にして `navigate('manage', { section: 'exercises' })`。`exercises` は全件が渡ってくる（`home.js` の `allExercises`）ので、カードの中で `visibleExercises(exercises, getEnv())` で絞る
- **ルール3** `settings.js`: ローテーションのカードに `<div id="s-rot-msg" class="muted" aria-live="polite"></div>` を置く。2部位で外そうとしたら「ローテーションは2部位以上にしてください」を入れる。出し入れ・並べ替えが成功したら空にする。並べ替えは `getRotation()` が新しい配列を返すので今のコードのままでよい
- **ルール4** `workout.js`（`homePart` まわり、今の 344〜372行あたり）: `homePart` があり `homePartCourse` がないとき、今日のセットのうち `categoryKey(exById(s.exerciseId)) === homePart` かつ選べる種目（`visibleIds()` に入る）で一番新しいものを探す。見つかれば、開く種目をその種目にし、`openSheet(homePart)` は呼ばない。見つからなければ今のまま。ドロップ・スーパーセットが続いているときの優先順位は変えない
- **ルール7** `creature.js` の今週の丸: 各日の `<span class="creature-day">` の中を「丸」と「曜日（月火水木金土日）」の縦2段にする（例: `<span class="creature-day today"><span class="cd-dot">●</span><span class="cd-wd">月</span></span>`）。曜日は小さく（12px前後、muted）。`role="img"` と `aria-label` は外側のまま。375px幅で横にはみ出さないこと

**終わったら:** `node --test` で全件通ること（画面のコードにテストはなくてよい）。

---

## Task 3: トレーニング時間の自動化（ルール8）と PWA キャッシュ

**ファイル:** `js/views/workout.js`, `js/views/home.js`, `sw.js`

- `workout.js` の「時間」（今の 81〜104行あたり）:
  - `effectiveTimeRange(todayWorkout, 今日のセット)` で開始・終了の入力欄の値と所要の行を出す
  - 所要の行: `所要: 19分（記録から自動）` / `所要: 40分（手入力）` ＋「自動に戻す」ボタン（手入力のときだけ。`class="btn"`、44px以上）。どちらの値もなければ `所要: —`
  - 入力欄の change は今までどおり手入力として保存（`patchTodayWorkout({ startTime, endTime, durationSec })`）。保存後の表示も上の形に合わせる
  - 「自動に戻す」: `patchTodayWorkout({ startTime: '', endTime: '', durationSec: 0 })` のあと表示を自動に戻す
  - セットの記録（`record` の `renderToday` の前後）と編集・削除（`reloadAfterEdit`）のあと、表示を更新する関数を呼ぶ。手入力のときは入力欄を書き換えない。ユーザーが入力欄を操作中（`document.activeElement` がその欄）のときも書き換えない
  - 今日の workout の最新の値は、`patchTodayWorkout` の返り値や `workouts` から取る（画面を開いたときの `todayWorkout` は古くなる）。日付が変わったとき（`rollDayIfNeeded`）にも破綻しないこと
- `home.js`:
  - 日の詳細（`renderDayDetail`）の `時間: ◯` は `effectiveTimeRange(workout, sets)` の `durationSec` が0より大きければ出す
  - `buildDayData` の `durationMin` も同じく（`Math.round(durationSec / 60)`）
- `sw.js`: `CACHE` を `'gachi-fit-v33'` に。新しいファイルは作らないので ASSETS の変更はいらない（作ったなら足す）

**終わったら:** `node --test` で全件通ること。
