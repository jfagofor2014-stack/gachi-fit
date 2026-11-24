// トレーニング環境（自宅／ジム）。種目・コースの「選択・提案」を環境で絞り込む。
// 履歴や集計は絞り込まない（呼び出し側で全種目を使う）。
export const ENV_HOME = 'home';
export const ENV_GYM = 'gym';

// 自宅では homeOk が false の種目を除く。未設定は隠さない。ジムは全種目
export function visibleExercises(exercises, env) {
  if (env !== ENV_HOME) return exercises;
  return exercises.filter((e) => e.homeOk !== false);
}

// 自宅では、コースに含まれる実在の種目がすべて使えるときだけ出す。削除済みのIDは判定から除く
export function courseAvailable(course, exercises, env) {
  if (env !== ENV_HOME) return true;
  const byId = new Map(exercises.map((e) => [e.id, e]));
  for (const id of course.exerciseIds || []) {
    const ex = byId.get(id);
    if (ex && ex.homeOk === false) return false;
  }
  return true;
}

export function visibleCoursePresets(presets, env) {
  return presets.filter((p) => p.env === env);
}

// ジムをやめたので、環境は常に自宅
export function getEnv() {
  return ENV_HOME;
}
