/**
 * 保存される入力項目の表と、その検証（純粋関数。DOM にも wcstack にも依存しない）。
 *
 * 入力項目はここに 1 回だけ書く。state の初期値・保存（state.js の snapshot）・復元・バックアップは
 * すべてこの表から導く。lint がパスの照合に使う wcstack.manifest.json の stateSchema も、この表から導いた型
 * （下の Inputs）から生成する（npm run schema。手では書かない）。型と実行時の値・index.html のバインドが
 * 一致することは test/inputs.test.mjs で確かめる（書き漏れは「保存されない」「復元されない」だけで、実行時には気づけないため）。
 */
import * as R from "./tax-rules-2026.js";

export const MAX_AMOUNT = 999_999_999_999;   // <yen-input> の上限と同じ
export const MAX_COUNT = 999;                 // <count-input> の上限と同じ
export const TAX_YEAR = R.TAX_YEAR;           // 保存キー（index.html の <wcs-storage key>）の年度

// 選択肢は、型としても読めるように書く（JSDoc の型から wcstack.manifest.json の enum が生成される。下の Inputs）
const FILING_TYPES = /** @type {(keyof typeof R.BLUE_DEDUCTION)[]} */ (Object.keys(R.BLUE_DEDUCTION));
const PERSONAL_STATUSES = /** @type {const} */ (["none", "singleParent", "widow"]);
const MEDICAL_MODES = /** @type {const} */ (["none", "medical", "selfMed"]);
/** @typedef {keyof typeof R.DEPENDENT_KINDS} DependentKind */
export const DEPENDENT_KIND_NAMES = /** @type {DependentKind[]} */ (Object.keys(R.DEPENDENT_KINDS));

/**
 * 入力のある画面（ルート名 → 画面の名前）。並びは画面の順で、計算の依存の順でもある
 * （後の画面の値は前の画面の値を使って計算する）。未採用の入力の一覧で「どこを直すか」を示し、
 * 結果のどこから先を「未確定」にするかを決める
 */
export const INPUT_STEPS = {
  type: "申告の種類", income: "収入金額", expenses: "必要経費", deductions: "所得控除", paid: "税額控除・納めた税金",
};
const TYPE = "type";
const EXPENSES = "expenses";
const DEDUCTIONS = "deductions";
const PAID = "paid";

/**
 * 1 つの値を持つ入力項目。
 *   type: amount（円。<yen-input> の欄）/ count（人数。<count-input> の欄）/ flag / enum。
 *         amount と count は、未採用の入力を drafts.<key> に持つ
 *   label: 未採用の入力・読み込み時に直した項目の一覧に出す名前
 *   step: その欄がある画面（INPUT_STEPS のキー。2 つの画面にある欄は早いほう）
 *   when: その欄が計算に使われる条件の getter 名。使われない間は、未採用の入力があっても一覧に出さず、
 *         結果を未確定にもしない（欄そのもののエラー表示は残る）。表示の条件より狭いことがある
 *         （配偶者の合計所得金額・OTC医薬品の金額は、表示したまま計算に使わない間がある）。
 *         規則: 条件は、その欄と同じかそれより前の画面の入力だけで決める。そうすれば、条件を決める値が未確定なのは
 *         その欄の画面から後ろがもともと未確定のときだけなので、条件の真偽で但し書きは変わらない（その欄より前の
 *         部分は、その欄の影響を受けない）。後ろの画面の値で決めると、その値を直したときにこの欄が計算に使われ始め、
 *         未確定にしていなかった部分が変わる。この規則と、when が偽の間はその欄の値を変えても結果が変わらないことは
 *         test/state.test.mjs で確かめる。
 *         金額で決まる条件（本人の所得 1,000万円超で配偶者の所得を使わないなど）は、規則の上では入れてよいが入れない。
 *         但し書きは変わらないが、金額が境界をまたぐたびに未採用の入力の一覧に出たり消えたりして分かりにくい
 */
export const SCALAR_FIELDS = /** @type {const} */ ({
  filingType:              { type: "enum", values: FILING_TYPES, initial: "white", label: "申告の種類", step: TYPE },
  hasOtherIncome:          { type: "flag", label: "事業所得以外の所得がある", step: TYPE },
  hasUnsupportedItems:     { type: "flag", label: "外国税額控除・災害減免・純損失の繰越控除などがある", step: TYPE },
  isHomeWorker:            { type: "flag", label: "家内労働者等の必要経費の特例", step: EXPENSES },
  otherFamilyEmployees:    { type: "count", label: "配偶者以外の事業専従者の人数", step: EXPENSES, when: "isWhite" },   // 白色の事業専従者控除
  socialInsurance:         { type: "amount", label: "社会保険料控除", step: DEDUCTIONS },
  smallBusinessMutual:     { type: "amount", label: "小規模企業共済等掛金控除", step: DEDUCTIONS },
  lifeNewGeneral:          { type: "amount", label: "一般生命保険料（新制度）", step: DEDUCTIONS },
  lifeOldGeneral:          { type: "amount", label: "一般生命保険料（旧制度）", step: DEDUCTIONS },
  lifeCare:                { type: "amount", label: "介護医療保険料", step: DEDUCTIONS },
  lifeNewPension:          { type: "amount", label: "個人年金保険料（新制度）", step: DEDUCTIONS },
  lifeOldPension:          { type: "amount", label: "個人年金保険料（旧制度）", step: DEDUCTIONS },
  earthquakePremium:       { type: "amount", label: "地震保険料", step: DEDUCTIONS },
  oldLongTermPremium:      { type: "amount", label: "旧長期損害保険料", step: DEDUCTIONS },
  hasSpouse:               { type: "flag", label: "生計を一にする配偶者がいる", step: DEDUCTIONS },
  spouseIncome:            { type: "amount", label: "配偶者の合計所得金額", step: DEDUCTIONS, when: "usesSpouseIncome" },   // 欄は常に表示
  spouseElderly:           { type: "flag", label: "配偶者は70歳以上", step: DEDUCTIONS },
  spouseFamilyEmployee:    { type: "flag", label: "配偶者は事業専従者", step: EXPENSES },   // 白色は必要経費の画面にもある
  personalStatus:          { type: "enum", values: PERSONAL_STATUSES, initial: "none", label: "寡婦・ひとり親", step: DEDUCTIONS },
  workingStudent:          { type: "flag", label: "勤労学生", step: DEDUCTIONS },
  disabilityGeneral:       { type: "count", label: "障害者の人数", step: DEDUCTIONS },
  disabilitySpecial:       { type: "count", label: "特別障害者の人数", step: DEDUCTIONS },
  disabilitySpecialLiving: { type: "count", label: "同居特別障害者の人数", step: DEDUCTIONS },
  medicalMode:             { type: "enum", values: MEDICAL_MODES, initial: "none", label: "医療費控除の種類", step: DEDUCTIONS },
  medicalPaid:             { type: "amount", label: "支払った医療費の合計", step: DEDUCTIONS, when: "isMedical" },
  medicalReimbursed:       { type: "amount", label: "医療費の補填額", step: DEDUCTIONS, when: "isMedical" },
  otcPaid:                 { type: "amount", label: "スイッチOTC医薬品の購入額", step: DEDUCTIONS, when: "usesOtcAmounts" },
  otcReimbursed:           { type: "amount", label: "OTC医薬品の補填額", step: DEDUCTIONS, when: "usesOtcAmounts" },
  otcQualified:            { type: "flag", label: "一定の取組を行った", step: DEDUCTIONS },
  donation:                { type: "amount", label: "特定寄附金の合計", step: DEDUCTIONS },
  otherDeductions:         { type: "amount", label: "その他の所得控除", step: DEDUCTIONS },
  taxCredits:              { type: "amount", label: "税額控除の合計", step: PAID },
  withholding:             { type: "amount", label: "源泉徴収税額", step: PAID },
  prepaidTax:              { type: "amount", label: "予定納税額", step: PAID },
});
export const SCALAR_KEYS = Object.keys(SCALAR_FIELDS);
export const AMOUNT_KEYS = SCALAR_KEYS.filter((k) => SCALAR_FIELDS[k].type === "amount");
export const COUNT_KEYS = SCALAR_KEYS.filter((k) => SCALAR_FIELDS[k].type === "count");
/** 未採用の入力（drafts.<key>）を持つ欄: 金額欄と人数欄 */
export const DRAFT_KEYS = [...AMOUNT_KEYS, ...COUNT_KEYS];

/**
 * 行を持つ入力項目と、各行のフィールド（draft は金額欄の未採用の入力）。
 * id は行の同一性（state.js の $listKeys）。復元・別タブとの同期で行が新しいオブジェクトとして届いても、
 * 同じ id の行は行の DOM（入力中の欄・フォーカス）を保つ
 */
export const ROW_FIELDS = {
  incomes: ["id", "label", "amount", "draft"],
  expenses: ["id", "label", "amount", "draft"],
  // claimedByOther: 配偶者など他の人がこの親族の扶養控除（特定親族特別控除）を受ける。既定は false
  // （以前の版の保存データにはない項目。false なら以前の版と同じ計算）
  dependents: ["id", "kind", "income", "familyEmployee", "claimedByOther", "draft"],
};
export const LIST_KEYS = Object.keys(ROW_FIELDS);
/** 保存されるキーの全体（snapshot のキー・sanitizeInputs の結果のキーと一致する） */
export const INPUT_KEYS = [...SCALAR_KEYS, ...LIST_KEYS, "drafts"];

// 同じ時刻に続けて作っても（既定の行）重ならないように連番を挟む
let idSeq = 0;
export const newId = () => Date.now().toString(36) + (++idSeq).toString(36) + Math.random().toString(36).slice(2, 6);
export const newRow = (label = "") => ({ id: newId(), label, amount: 0, draft: "" });
export const newDependent = () =>
  ({ id: newId(), kind: /** @type {DependentKind} */ ("general"), income: 0, familyEmployee: false, claimedByOther: false, draft: "" });

/**
 * 入力の値の型。入力項目の表と行の作り方（newRow・newDependent）から導くので、項目を足すときに書くのは表だけ。
 * state.js はこの型の値を展開して初期値にし（...sanitizeInputs({}).inputs）、wcstack.manifest.json の stateSchema は
 * state.js の型から生成する（npm run schema）。表の type と値の型の対応は、下の SANITIZE・INITIAL と同じ
 * @template F
 * @typedef {F extends { values: readonly (infer V)[] } ? V : F extends { type: "flag" } ? boolean : number} ValueOf
 */
/**
 * @typedef {typeof SCALAR_FIELDS} ScalarFields
 * @typedef {{ [K in keyof ScalarFields]: ScalarFields[K]["type"] extends "amount" | "count" ? K : never }[keyof ScalarFields]} DraftKey
 * @typedef {ReturnType<typeof newRow>} MoneyRow
 * @typedef {ReturnType<typeof newDependent>} DependentRow
 * @typedef {{ -readonly [K in keyof ScalarFields]: ValueOf<ScalarFields[K]> } & {
 *   incomes: MoneyRow[], expenses: MoneyRow[], dependents: DependentRow[], drafts: { [K in DraftKey]: string },
 * }} Inputs
 */

export const defaultIncomes = () => ["売上（収入金額）", "雑収入"].map(newRow);
export const defaultExpenses = () =>
  // 売上原価 ＝ 期首棚卸高 ＋ 仕入金額 − 期末棚卸高（仕入金額そのままではない）
  ["売上原価（棚卸調整後）", "消耗品費", "通信費", "旅費交通費", "地代家賃", "減価償却費"].map(newRow);

// ---- 値ごとの検証 ----
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
export { isObject };
const amount = (x) => (Number.isSafeInteger(x) && x >= 0 && x <= MAX_AMOUNT ? x : 0);
const count = (x) => (Number.isSafeInteger(x) && x >= 0 && x <= MAX_COUNT ? x : 0);
const flag = (x) => x === true;
const text = (x) => (typeof x === "string" ? x : "");
const SANITIZE = {
  amount,
  count,
  flag,
  enum: (x, def) => (def.values.includes(x) ? x : def.initial),
};
const INITIAL = { amount: 0, count: 0, flag: false };

/**
 * 保存データ・バックアップを検証して、入力の完全な組にする（例外にはしない）。
 * 値があるのに形が違う項目は既定値に戻し、その名前を fixed に集める。
 * 値がない項目は黙って既定値にする（古い保存データ・古いバックアップには新しい項目がないため）。
 * @returns {{ inputs: Inputs, fixed: string[] }}
 */
export function sanitizeInputs(v) {
  const fixed = [];
  const src = isObject(v) ? v : {};
  const pick = (raw, value, label) => {
    if (raw !== undefined && !Object.is(raw, value)) fixed.push(label);
    return value;
  };
  const inputs = /** @type {Inputs} */ ({});

  // 以前の版は、人数欄の正しくない数（0.5・-1 など）をそのまま値として保存し、0 人として計算していた。
  // 今は未採用の入力として持つので、その数を drafts へ移す（同じくエラー表示で 0 人。直したことにはしない）
  const movedToDraft = {};
  for (const key of SCALAR_KEYS) {
    const def = SCALAR_FIELDS[key];
    const raw = src[key];
    if (raw === undefined) {
      inputs[key] = def.initial ?? INITIAL[def.type];
    } else if (def.type === "count" && typeof raw === "number" && Number.isFinite(raw) && count(raw) !== raw) {
      inputs[key] = 0;
      movedToDraft[key] = String(raw);
    } else {
      inputs[key] = pick(raw, SANITIZE[def.type](raw, def), def.label);
    }
  }

  // 行: 読めない行は除き、行の中の読めない値は既定値に戻す。
  // 読み込んだ行の番号は画面の番号（読めない行を除いた後の番号。state.js の「収入 1行目」「扶養親族 1人目」と同じ）。
  // 除いた行は画面にないので、ファイルの中での位置で知らせる
  // 行の id は、ないとき（旧版の収入・経費の行）・重なるときに振り直す（$listKeys は id の重複を許さない）。
  // 画面に出ない値なので、直したことにはしない
  const rows = (raw, name, sanitizeRow, fallback) => {
    if (raw === undefined) return fallback();
    if (!Array.isArray(raw)) { fixed.push(`${name}の表`); return fallback(); }
    const out = [];
    const seen = new Set();
    raw.forEach((r, i) => {
      if (!isObject(r)) { fixed.push(`${name}の読めない行（ファイルの ${i + 1} 件目）を除外`); return; }
      let id = typeof r.id === "string" && r.id !== "" ? r.id : newId();
      while (seen.has(id)) id = newId();
      seen.add(id);
      out.push({ id, ...sanitizeRow(r, out.length + 1) });
    });
    return out;
  };
  const moneyRow = (name) => (r, n) => ({
    label: pick(r.label, text(r.label), `${name} ${n}行目の科目名`),
    amount: pick(r.amount, amount(r.amount), `${name} ${n}行目の金額`),
    draft: pick(r.draft, text(r.draft), `${name} ${n}行目の未採用の入力`),
  });
  inputs.incomes = rows(src.incomes, "収入", moneyRow("収入"), defaultIncomes);
  inputs.expenses = rows(src.expenses, "経費", moneyRow("経費"), defaultExpenses);

  inputs.dependents = rows(src.dependents, "扶養親族", (d, n) => {
    const name = `扶養親族 ${n}人目`;
    const kindRaw = R.DEPENDENT_KIND_ALIASES[d.kind] ?? d.kind;   // 旧版の区分名は置き換え（直したことにはしない）
    const kind = DEPENDENT_KIND_NAMES.includes(kindRaw) ? kindRaw : "general";
    if (d.kind !== undefined && kind !== kindRaw) fixed.push(`${name}の区分`);
    return {
      kind,
      income: pick(d.income, amount(d.income), `${name}の合計所得`),
      familyEmployee: pick(d.familyEmployee, flag(d.familyEmployee), `${name}の事業専従者`),
      claimedByOther: pick(d.claimedByOther, flag(d.claimedByOther), `${name}の「他の人が控除」`),
      draft: pick(d.draft, text(d.draft), `${name}の未採用の入力`),
    };
  }, () => []);

  const drafts = isObject(src.drafts) ? src.drafts : {};
  inputs.drafts = Object.fromEntries(DRAFT_KEYS.map((key) => {
    const draft = pick(drafts[key], text(drafts[key]), `${SCALAR_FIELDS[key].label}の未採用の入力`);
    return [key, draft === "" && movedToDraft[key] !== undefined ? movedToDraft[key] : draft];
  }));

  return { inputs, fixed };
}
