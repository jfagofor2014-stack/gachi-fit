# 毎日の自宅トレ・部位ローテーション対応 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** ホームに「今日は◯◯の日」（胸→肩→背中→腕のローテーション）を出して1タップで記録を始められるようにし、キャラを「週5日」の毎日の積み重ねで育つルールに変え、ジム時代の名残（自宅/ジム切替・場所）を外す。

**Architecture:** ローテーションの判定は純粋関数（`js/lib/rotation.js`）、キャラの新ルールは `js/lib/creature.js` の週ごとの切り替え（2026-11-23の週から新ルール）で実装し、どちらも単体テストする。画面はホームのカード追加、記録タブの `initialPart` 受け取り、設定のローテーション編集、キャラのカードの表示変更。データの形とDBは変えない。

**Tech Stack:** Vanilla JS（ES modules・ビルドなし）、IndexedDB、Service Worker、`node --test`

**Spec:** `docs/superpowers/specs/2026-11-24-daily-home-rotation-design.md`

## Global Constraints

- ビルドなし・ES modules。純粋関数は `node:test` で単体テストし、`npm test` が全件PASS（開始時219件）
- IndexedDB のストア構成・`DB_VERSION`（4）・セットの保存形式は変えない。過去のデータ（ジムの種目・場所・記録）は消さない
- 部位は `categoryKey(exercise)`（`js/lib/volume.js`）。ローテーションに入れられる部位は `BODY_PARTS` のうち「その他」以外
- ローテーションの初期値 `['胸','肩','背中','腕']`、localStorage キー `rotation_parts`、最低2部位
- キャラの新ルールは `DAILY_RULE_FROM = '2026-11-23'` 以降の週だけ。やった日 = 1日 `DAY_SETS = 4` セット以上。週の増減は 5日以上 ＋10＋ボーナス／3〜4日 0（ボーナスなし）／1〜2日 −5／0日 −15。それより前の週は今のルール（1日8セット以上の日が週2日で成長）のまま
- 自宅/ジムの切替をなくし、常に自宅として動く（`getEnv()` は常に `'home'`）。履歴・集計は全種目のまま
- タップ対象は44px以上、375px幅で横スクロールを出さない。UI文言は日本語
- コミットの末尾に `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`
- 最終タスクで `sw.js` を `gachi-fit-v32` にし、新規ファイルを `ASSETS` に入れる

## Review Focus

1. **一度もやっていない部位**（例: 腕を一度も記録していない）が、ローテーションで最初に出る（Task 1 のテスト）
2. **ローテーション外の部位の記録**（脚・「その他」）は今日の部位の判定に影響しない（Task 1 のテスト）
3. **ルール切替の週の境目**: 2026-11-16 の週は旧ルール、2026-11-23 の週は新ルール（Task 2 のテスト）
4. **連続日数がお休み週をまたぐ**／今日まだやっていない（Task 2 のテスト）
5. **ローテーション設定の壊れた値**（JSON不正・部位名でない・重複・1部位）で初期値に戻る（Task 1 のテスト）

---

### Task 1: ローテーションの判定と設定（純粋関数）

**Files:**
- Create: `js/lib/rotation.js`
- Test: `test/rotation.test.js`

**Interfaces:**
- Consumes: `categoryKey`（`js/lib/volume.js`）、`BODY_PARTS`（`js/lib/constants.js`）
- Produces:
  - `DEFAULT_ROTATION = ['胸', '肩', '背中', '腕']`、`ROTATION_CHOICES`（`BODY_PARTS` から「その他」を除いた配列）
  - `lastTrainedByPart(sets, workouts, exercises): Map<string, string>` — 部位 → その部位の種目を1セット以上記録した最後の日付
  - `todaysPart({ rotation, sets, workouts, exercises, today }): { part: string, done: boolean }`
  - `normalizeRotation(value): string[]` — 部位名の配列として正しければそれ、そうでなければ `DEFAULT_ROTATION`（正しい = 配列、要素がすべて `ROTATION_CHOICES` に含まれる、重複なし、2要素以上）
  - `getRotation(): string[]`（localStorage `rotation_parts` を JSON として読み `normalizeRotation`。読めなければ初期値）、`setRotation(parts): void`（`normalizeRotation` を通った値だけ保存、例外は握りつぶす）
  - `partCourse(courses, exercises, part): Course | null` — 含む種目（実在するもの）がすべて `part` の部位で、1つ以上あるコースのうち、名前の `localeCompare(…, 'ja')` 順で最初のもの

- [ ] **Step 1: 失敗するテストを書く**（`test/rotation.test.js`。`localStorage` の差し替えは `test/env.test.js` の `withLocalStorage` と同じ書き方）

ヘルパー: 種目 `EX = [{id:'c',bodyPart:'胸/上部'},{id:'s',bodyPart:'肩/前部'},{id:'b',bodyPart:'背中/広背筋'},{id:'a',bodyPart:'腕/三頭'},{id:'l',bodyPart:'脚/大腿四頭筋'},{id:'o',bodyPart:'体幹/腹筋',category:'その他'}]`、`day(date, exId)` は workout `{id: 'w'+date, date}` とそのセット1件を返す。

テストと期待値:
- `todaysPart follows the cycle`: 11/20 胸, 11/21 肩, 11/22 背中, 11/23 腕 → today 11/24 → `{ part: '胸', done: false }`
- `todaysPart brings back a skipped part the next day`: 11/20 胸, 11/21 肩, 11/22 背中, 11/23 胸（腕を飛ばした）→ today 11/24 → `'腕'`
- `todaysPart puts a never-trained part first`: 腕の記録なし、11/22 胸, 11/23 肩, 11/21 背中 → `'腕'`
- `todaysPart breaks ties by rotation order`: 4部位とも記録なし → `'胸'`
- `todaysPart reports a part already trained today`: 11/24 に 肩 を記録 → today 11/24 → `{ part: '肩', done: true }`。11/24 に 胸 と 背中（背中が後の時刻）→ `{ part: '背中', done: true }`
- `todaysPart ignores parts outside the rotation`: 11/24 に 脚 と 「その他」だけ記録 → `done: false`、part はローテーションで決まる
- `lastTrainedByPart keeps the latest date per part`: 胸 11/20 と 11/22 → `get('胸') === '2026-11-22'`
- `normalizeRotation rejects bad values`: `null`、`'x'`、`['胸']`、`['胸','胸']`、`['胸','足']`、`['胸','その他']` → すべて `DEFAULT_ROTATION`。`['背中','胸']` → そのまま
- `getRotation/setRotation round-trip and fall back`: 未保存→初期値、`setRotation(['肩','背中'])` → `['肩','背中']`、壊れたJSON→初期値、getItem 例外→初期値、`setRotation(['胸'])` は保存されない、setItem 例外でも投げない
- `partCourse picks a course made only of that part`: コース `{name:'自宅 胸', exerciseIds:['c']}`、`{name:'全身', exerciseIds:['c','b']}`、`{name:'自宅 背中', exerciseIds:['b','gone']}` → 胸→`'自宅 胸'`、背中→`'自宅 背中'`（消えたIDは無視）、腕→`null`

- [ ] **Step 2: 失敗を確認する** — `node --test test/rotation.test.js` → モジュールが見つからず FAIL
- [ ] **Step 3: `js/lib/rotation.js` を実装する**（日付は `'YYYY-MM-DD'` の文字列比較。`workoutId` から日付を引けないセットは無視）
- [ ] **Step 4: `node --test test/rotation.test.js` と `npm test` が `fail 0`**
- [ ] **Step 5: コミット** — `feat: decide today's body part from a rotation`

---

### Task 2: キャラの毎日ルール（純粋関数）

**Files:**
- Modify: `js/lib/creature.js`
- Test: `test/creature.test.js`（追記。既存テストは変えない — 既存テストの日付はすべて切替日より前なので旧ルールのまま通ること）

**Interfaces:**
- Produces:
  - 定数 `DAILY_RULE_FROM = '2026-11-23'`、`DAY_SETS = 4`、`DAILY_GOAL_DAYS = 5`、`DAILY_KEEP_DAYS = 3`
  - `computeCreature(...)` の `Week` に `rule: 'weekly' | 'daily'` と `goal: number`（旧 2、新 5）を足す。`Week.qualified` はその週のルールでの「やった日」の数、`Week.sessions[i].qualifies` もその週のルールで判定し直したもの
  - `computeCreature(...)` の返り値に `streak: number` を足す
  - `streakDays({ sessions, today, restWeeks }): number` — `sessions` は `buildSessions` の返り値。`today` に `DAY_SETS` 以上の日があれば今日から、なければ昨日から、1日ずつさかのぼって数える。お休み週（`restWeeks` の月曜〜日曜）の日は数えずに飛ばす。`DAY_SETS` 未満の日（記録なしを含む）で止まる

週の増減（新ルールの週）: やった日 d が `>= 5` なら `GAIN_FULL + bonus`、`3〜4` なら `0`、`1〜2` なら `-LOSS_ONE`、`0` なら `-LOSS_ZERO`（ボーナスは5日以上のときだけ）。気分: 今週が `goal` 以上なら元気、そうでなければ直近の終了した非お休み週で、新ルールの週は 5以上 元気／3〜4 ふつう／2以下 しょんぼり、旧ルールの週は今までどおり。

- [ ] **Step 1: 失敗するテストを書く**（既存の `mk(date, count, extra)` と `run(items, args)` を使う）
- `computeCreature uses the old rule before 2026-11-23 and the daily rule after`: startWeek '2026-11-16'、11/17 と 11/19 に8セット（旧ルールで2日）、11/23〜11/27 に4セットずつ（新ルールで5日）、today '2026-11-30' → `weeks[0].rule === 'weekly'`、`weeks[0].delta === 10`、`weeks[1].rule === 'daily'`、`weeks[1].goal === 5`、`weeks[1].qualified === 5`、`weeks[1].delta === 10`、power 30
- `the daily rule counts a day with 4 sets but not 3`: startWeek '2026-11-23'、11/23〜11/26 に4セット、11/27 に3セット、today '2026-11-30' → `qualified === 4`、`delta === 0`
- `the daily rule gives no bonus for 3-4 days and a bonus for 5`: 11/16 の週に e2 50×10 の基準（旧ルールの週）、11/23 の週に e2 50×12 を含めて4日 → delta 0。同じ条件で5日 → delta 12
- `the daily rule loses 5 for 1-2 days and 15 for none`: 2日 → −5、0日 → −15
- `mood under the daily rule`: 直近の終了した週が4日 → 'normal'、5日 → 'genki'、2日 → 'shobori'、今週すでに5日 → 'genki'
- `streakDays counts back from today or yesterday`: 11/22〜11/24 に4セット、today 11/24 → 3。today 11/25（11/25 は記録なし）→ 3。11/23 が3セット → today 11/24 で 1
- `streakDays skips rest weeks`: 11/14〜11/15 に4セット、11/16 の週はお休み（記録なし）、11/23〜11/24 に4セット、today 11/24 → 4
- `computeCreature returns the streak`: 上と同じ条件で `c.streak === 4`
- [ ] **Step 2: 失敗を確認する**
- [ ] **Step 3: 実装する**
- [ ] **Step 4: `npm test` が `fail 0`（既存のキャラのテストも全件通る）**
- [ ] **Step 5: コミット** — `feat: grow the creature from five training days a week from 2026-11-23`

---

### Task 3: キャラのカードを毎日ルールに合わせる

**Files:**
- Modify: `js/views/creature.js`、`css/style.css`

**Interfaces:**
- Consumes: Task 2 の `Week.rule` / `Week.goal` / `c.streak`、`DAY_SETS` / `DAILY_GOAL_DAYS` / `DAILY_KEEP_DAYS`

**表示**（仕様書「2」）:
- 今週の丸: 新ルールの週は月〜日の7つ。その日に `DAY_SETS` 以上なら ●、それ以外は ○、今日は枠付き（例: `.creature-day.today`）。旧ルールの週（切替前）は今までどおり `goal` 個
- 文言: 今週 `qualified >= goal` なら「今週の目標達成！」、そうでなければ「あと{goal − qualified}日で今週達成（残り{n}日）」（旧ルールの週は「回」のまま）
- 連続日数: `c.streak > 0` なら「🔥 {n}日連続」
- 「くわしく」の週の一覧: 新ルールの週の結果アイコンは 5日以上 ✔／3〜4日 △／2日以下 ✕、旧ルールは今までどおり。各日は「11/24 6セット ✔」の形（✔ はその週のルールで判定）
- ルールの説明: 新ルール（1日{DAY_SETS}セット以上の日が「やった日」、週{DAILY_GOAL_DAYS}日以上で＋10・{DAILY_KEEP_DAYS}〜4日で現状維持・1〜2日で−5・0日で−15・自己ベストのボーナスは週5日以上のとき）を主に書き、「2026/11/23より前の週はジム時代のルール（週2回×8セット）で計算」と添える

- [ ] **Step 1: 実装する**
- [ ] **Step 2: `node --check js/views/creature.js`、`npm test` が `fail 0`**
- [ ] **Step 3: ブラウザで確認する**（375×812、DB初期化。`goals` に `{ id:'creature', startWeek:'2026-11-16', restWeeks:[], lastSeenStage:1 }`、11/23〜今日まで毎日4セットずつ投入）: 7つの丸が月〜日で並び今日が枠付き・やった日が●／「🔥 n日連続」／「くわしく」で今週が新ルール、11/16 の週が旧ルールの表示／横スクロールなし
- [ ] **Step 4: コミット** — `feat: show seven daily dots and the streak on the creature card`

---

### Task 4: ジム時代の名残を外す（切替・場所）

**Files:**
- Modify: `js/lib/env.js`（`getEnv()` は常に `'home'`。`setEnv` は削除）、`test/env.test.js`（`getEnv`/`setEnv` の localStorage テストを「常に home」のテストに置き換え）、`index.html`（`#env-seg` を削除）、`js/app.js`（切替の処理を削除）、`css/style.css`（`.env-seg` を削除）、`js/views/workout.js`（場所のセレクトとその処理を削除し、折りたたみの見出しを「時間」に。`places` の読み込みも削除）、`js/views/manage.js`（「場所」タブを削除）
- 削除しない: `js/views/places.js`（`sw.js` の ASSETS からは Task 6 で外す。ファイル自体も削除してよい — 使われなくなるなら削除し、ASSETS から外す）

- [ ] **Step 1: `test/env.test.js` を先に直す**: `getEnv returns home even when gym was stored`（`training_env='gym'` を入れても `'home'`）、`getEnv returns home when localStorage throws`。`setEnv` のテストは削除。実行して FAIL を確認
- [ ] **Step 2: 実装する**（`visibleExercises` などの絞り込み関数はそのまま）
- [ ] **Step 3: `grep -rn "setEnv\|env-seg\|w-place\|renderPlaces" js index.html css` が空、`npm test` が `fail 0`**
- [ ] **Step 4: ブラウザで確認する**: ヘッダーに切替がない／`training_env` が `'gym'` でもジム専用の種目が種目選択に出ない／記録タブの折りたたみが「時間」で場所の選択がない／管理に「場所」タブがない／履歴（分析）にジム専用の種目の記録が名前つきで出る
- [ ] **Step 5: コミット** — `refactor: drop the home/gym switch and places now that training is home-only`

---

### Task 5: ホームの「今日の部位」と、ローテーションの設定

**Files:**
- Create: `js/views/todays-part.js`（カードの描画）
- Modify: `js/views/home.js`（最上部に `#today-part-card`、キャラのカードはその下）、`js/views/workout.js`（`opts.initialPart`）、`js/views/settings.js`（「部位のローテーション」カード）、`css/style.css`

**Interfaces:**
- Consumes: `todaysPart`、`lastTrainedByPart`、`getRotation`/`setRotation`、`ROTATION_CHOICES`、`partCourse`（Task 1）、`visibleExercises`、`courseAvailable`
- Produces: `renderTodaysPartCard(box, { sets, workouts, exercises, navigate }): void`

**動き**（仕様書「1」）:
- カード: 大きく「今日は **{part}** の日」（`done` なら「今日は **{part}** をやりました」）。その下にローテーションの各部位の最後にやった日を「胸 今日・肩 3日前・背中 2日前・腕 まだ」の形で（今日の部位は強調）
- ボタン: 「始める」（`done` なら「続きを記録する」）→ `navigate('workout', { initialPart: part })`
- 記録タブ（`workout.js`）: `opts.initialPart` があれば、`partCourse(自宅で使えるコース, 全種目, part)` が見つかればそのコースを `setCourse` して最初の未実施の種目で開く（今の `initialCourseId` と同じ扱い）。見つからなければ、その部位でよく使う種目で開き、種目選択シートをその部位のタブで開く。その部位の種目が1つもなければ、記録タブを普通に開き、シートを「その部位」タブなしで開く（エラーにしない）
- 設定: 「部位のローテーション」カード。`ROTATION_CHOICES` をチップで並べてタップで出し入れ、入っている部位は順番どおりに並べて ↑↓ ボタンで入れ替え。保存は変更のたびに `setRotation`。2部位未満にする操作はできない（最後の2つは外せない）
- 種目選択シートを特定の部位タブで開けるよう、`openExerciseSheet` に `initialTab`（部位名）を足してよい

- [ ] **Step 1: 実装する**
- [ ] **Step 2: `node --check`、`npm test` が `fail 0`**
- [ ] **Step 3: ブラウザで確認する**（375×812、DB初期化、胸・肩・背中・腕の種目と「自宅 胸」コースを投入）: 記録なしで「今日は胸の日」／「始める」で「自宅 胸」コースの最初の種目で記録タブが開く／胸を記録してホームに戻ると「今日は胸をやりました」「続きを記録する」／日付を変えた想定（11/20 胸・11/21 肩・11/22 背中・11/23 胸の記録を投入し today=11/24 相当）で「今日は腕の日」、腕のコースがないので種目選択シートが腕のタブで開く／設定で腕を外すと腕が出なくなり、順番を入れ替えると反映／横スクロールなし・ボタン44px以上
- [ ] **Step 4: コミット** — `feat: show today's body part on home and edit the rotation in settings`

---

### Task 6: 仕上げとキャッシュ更新

**Files:**
- Modify: `sw.js`（`gachi-fit-v32`、`js/lib/rotation.js`・`js/views/todays-part.js` を追加、削除したファイルを外す）

- [ ] **Step 1: `find js -name '*.js'` の全ファイルが `ASSETS` にあり、`ASSETS` に存在しないファイルがないことを確かめる**
- [ ] **Step 2: `npm test` が `fail 0`**
- [ ] **Step 3: 通しで確認する**（375×812）: ホームの今日の部位 → 始める → 1セットずつ記録 → ホームに戻ってキャラのカードの今日の丸が●、連続日数が出る。コンソールのエラーは Service Worker の登録失敗（ペインの制約）だけ
- [ ] **Step 4: コミット** — `chore: PWA cache v32 for daily home rotation`

---

## Self-Review

- **仕様の網羅**: 今日の部位の決め方・カード・始める・記録タブの受け取り・設定（Task 1・5）、キャラの新ルール・切替日・やった日・増減・気分・連続日数（Task 2）とカード表示（Task 3）、ジムの名残（Task 4）、確認事項（各 Task と Task 6）
- **名前の一致**: `todaysPart`・`lastTrainedByPart`・`normalizeRotation`・`getRotation`/`setRotation`・`partCourse`・`ROTATION_CHOICES`・`DEFAULT_ROTATION`（Task 1→5）、`DAILY_RULE_FROM`・`DAY_SETS`・`DAILY_GOAL_DAYS`・`DAILY_KEEP_DAYS`・`streakDays`・`Week.rule`/`goal`・`c.streak`（Task 2→3）、`renderTodaysPartCard`（Task 5）
- **Review Focus**: 1・2・5→Task 1 のテスト、3・4→Task 2 のテスト
