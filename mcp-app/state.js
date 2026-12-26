/**
 * アプリの state（<wcs-state src="./state.js">）。
 *
 * 構成
 *   - 格納変数: 入力欄（inputs.js の表から作る。すべて localStorage に保存される）と画面用の内部スロット
 *   - getter:   計算値。税制の式は tax-rules-2026.js の純粋関数に委ね、ここは依存の連鎖だけを書く
 *   - メソッド: 行の追加・削除、ステップ遷移、クリア、バックアップの書き出し・読み込み
 *   - snapshot: 保存（getter）と復元（setter）の組。<wcs-storage> の value にバインドする
 *
 * 保存データ・バックアップから戻す値はすべて inputs.js の sanitizeInputs() で検証する
 * （形の違う値は既定値に戻し、例外にしない）
 */
import * as R from "./tax-rules-2026.js";
import {
  SCALAR_FIELDS, SCALAR_KEYS, DRAFT_KEYS, LIST_KEYS, ROW_FIELDS, INPUT_STEPS,
  sanitizeInputs, isObject, newRow, newDependent,
} from "./inputs.js";

// ---- ステップ画面（ルート名とパスの対応。順序がそのまま 前へ/次へ の順） ----
const STEPS = [
  { name: "type", path: "/" },
  { name: "income", path: "/income" },
  { name: "expenses", path: "/expenses" },
  { name: "deductions", path: "/deductions" },
  { name: "paid", path: "/paid" },
  { name: "result", path: "/result" },
];

// 入力のある画面の順（計算の依存の順でもある）。未採用の入力がある画面から後ろで計算する値を「未確定」にする
const STEP_ORDER = Object.keys(INPUT_STEPS);

const num = (x) => Number(x) || 0;
const sum = (arr) => arr.reduce((a, b) => a + num(b), 0);

// 検証済みの入力の組を state へ書く（配列は新しい参照、drafts はパスごとに代入）
const applyInputs = (state, inputs) => {
  for (const key of SCALAR_KEYS) state[key] = inputs[key];
  for (const key of LIST_KEYS) state[key] = inputs[key];
  for (const key of DRAFT_KEYS) state[`drafts.${key}`] = inputs.drafts[key];
};

// ---- バックアップ（JSON ファイル） ----
const BACKUP_APP = "kakutei-shinkoku-wcstack";
const BACKUP_VERSION = 1;
const BLOB_URL_LIFETIME_MS = 40_000;   // 書き出したファイルの blob: URL を破棄するまでの時間
const pad2 = (n) => String(n).padStart(2, "0");
const backupFileName = (d) =>
  `kakutei-shinkoku-${R.TAX_YEAR}-backup-${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}.json`;
const listPreview = (names, max = 5) => names.slice(0, max).join("、") + (names.length > max ? ` ほか ${names.length - max} 項目` : "");

// 医療費控除・セルフメディケーション税制の控除額（mode を選んだとして計算する）
const medicalDeductionOf = (state, mode) => R.medicalDeduction({
  mode, paid: state.medicalPaid, reimbursed: state.medicalReimbursed,
  otcPaid: state.otcPaid, otcReimbursed: state.otcReimbursed, otcQualified: state.otcQualified,
  totalIncome: state.totalIncome,
});

// 結果の但し書き。両方に当てはまるときは両方を出す（理由も直し方も違うので、片方で隠さない）
const qualifierText = (unsettled, reference) => [unsettled ? "未確定" : "", reference ? "参考値" : ""].filter((s) => s !== "").join("・");

// 行の読み上げ名（金額欄が「金額」だけにならないように）
const rowName = (label, fallback) => (label && label.trim() !== "" ? label.trim() : fallback);

export default {
  yearLabel: R.YEAR_LABEL,

  // ---- ルーター（<wcs-router> の観測面・書き込み面） ----
  routeName: "",        // 現在のルート名（<wcs-route name>）
  /** @type {string | null} */
  navigateUrl: null,    // 代入すると push 遷移。完了後 null に戻る
  get stepIndex() { return Math.max(0, STEPS.findIndex((st) => st.name === this.routeName)); },
  get isFirstStep() { return this.stepIndex === 0; },
  get isLastStep() { return this.stepIndex === STEPS.length - 1; },
  get isStepType() { return this.routeName === "type"; },
  get isStepIncome() { return this.routeName === "income"; },
  get isStepExpenses() { return this.routeName === "expenses"; },
  get isStepDeductions() { return this.routeName === "deductions"; },
  get isStepPaid() { return this.routeName === "paid"; },
  get isStepResult() { return this.routeName === "result"; },
  get isNotFound() { return this.routeName === "notfound"; },
  nextStep() { if (!this.isLastStep) this.navigateUrl = STEPS[this.stepIndex + 1].path; },
  prevStep() { if (!this.isFirstStep) this.navigateUrl = STEPS[this.stepIndex - 1].path; },
  goHome() { this.navigateUrl = "/"; },

  // ---- 入力（すべて localStorage に保存される。項目の一覧・意味は inputs.js の表） ----
  // filingType / incomes / expenses / dependents / socialInsurance … と、
  // drafts（<yen-input> が採用していない入力の文字列。金額欄ごと。正しい入力なら ""）
  ...sanitizeInputs({}).inputs,
  // 行の同一性を id で判定（復元・別タブとの同期で行が新しいオブジェクトとして届いても、行の DOM 状態を保つ）
  $listKeys: { incomes: "id", expenses: "id", dependents: "id" },

  // ---- 保存まわり（保存・復元そのものは下の snapshot の getter/setter） ----
  // <wcs-storage> の error（{ operation, message }）。保存を始めるたびに null に戻り、失敗すると新しいオブジェクトが届く
  /** @type {{ operation: string, message: string } | null} */
  storageError: null,
  storageErrorDismissed: false,   // 「入力を保存できていません」の知らせを閉じたか（保存しない）
  get hasStorageError() { return this.storageError != null; },
  get storageErrorText() { return this.storageError?.message ?? ""; },
  get showStorageErrorNotice() { return this.hasStorageError && !this.storageErrorDismissed; },
  // 保存できるようになったら、閉じたことを忘れる（次に失敗したときは、また知らせる）。
  // $watch が受けるのは 1 回の更新の最後の値なので、失敗が続く間の null → エラー では呼ばれても null にならない
  $watch: {
    storageError(cur) { if (cur == null) this.storageErrorDismissed = false; },
  },
  backupMessage: "",            // バックアップの書き出し・読み込みの結果（保存しない）
  restoreMessage: "",           // 保存データの復元（読み込み時・別タブとの同期）で既定値に戻した項目（保存しない）
  get hasRestoreMessage() { return this.restoreMessage !== ""; },
  // 押したボタンは知らせと一緒に消える（if: の中）ので、先にフォーカスを左の結果欄の見出しへ移す
  // （消えた要素のフォーカスは body に戻り、キーボードの利用者が位置を見失う）。
  // state は要素に手を伸ばさず、トークンを emit する。受けるのは index.html の見出しの
  // `command.focus: $command.focusSummary`（ネイティブ要素のコマンド）。emit はその場で focus() を呼ぶので、
  // ボタンが消える（次の描画）より前にフォーカスが移る
  $commandTokens: ["focusSummary"],
  dismissRestoreMessage() {
    this.$command.focusSummary.emit();
    this.restoreMessage = "";
  },
  dismissStorageError() {
    this.$command.focusSummary.emit();
    this.storageErrorDismissed = true;
  },

  // ---- 収入・経費 ----
  // 行の getter（"incomes.*.share" など）の本体は、行からの相対パスで読む: this[".amount"] は、その行の amount
  // （キーが "incomes.*.share" なら this["incomes.*.amount"] と同じパス。依存の追跡もキャッシュも同じ）
  get incomeTotal() { return sum(this.$getAll("incomes.*.amount", [])); },
  get expenseTotal() { return sum(this.$getAll("expenses.*.amount", [])); },   // 入力した経費の合計（実額）
  get "incomes.*.share"() {
    const total = this.incomeTotal;
    return total > 0 ? num(this[".amount"]) / total : 0;
  },
  get "expenses.*.share"() {
    const total = this.expenseTotal;
    return total > 0 ? num(this[".amount"]) / total : 0;
  },
  // 行の読み上げ名（科目名が空なら「収入 1行目」など）
  get "incomes.*.name"() { return rowName(this[".label"], `収入 ${this.$1 + 1}行目`); },
  get "incomes.*.labelName"() { return `収入 ${this.$1 + 1}行目の科目名`; },
  get "expenses.*.name"() { return rowName(this[".label"], `経費 ${this.$1 + 1}行目`); },
  get "expenses.*.labelName"() { return `経費 ${this.$1 + 1}行目の科目名`; },
  // 収入・経費で本体が同じもの: キーにパスをカンマで並べると、そのそれぞれに同じ getter が宣言される
  // （区切りはカンマだけで、空白は書けない。本体はどちらの表の行でも動くよう相対パスで書く）
  get "incomes.*.amountName,expenses.*.amountName"() { return `${this[".name"]}の金額`; },
  get "incomes.*.removeName,expenses.*.removeName"() { return `${this[".name"]}の行を削除`; },

  // 家内労働者等の必要経費の特例。実際の経費と白色の事業専従者控除（必要経費とみなされる額）の合計が 69万円未満なら、
  // 合計が 69万円（収入金額が限度）になるまで増やす。ここは専従者控除を除いた額（専従者控除は businessIncome で引く）
  get appliedExpenses() {
    return this.isHomeWorker
      ? R.homeWorkerExpenses(this.expenseTotal, this.incomeTotal, this.familyEmployeeDeduction)
      : this.expenseTotal;
  },
  get isHomeWorkerRaised() { return this.appliedExpenses > this.expenseTotal; },
  get expensesCaption() { return this.isHomeWorkerRaised ? "家内労働者等の特例（最低保障額）を適用" : ""; },

  // ---- 所得 ----
  get isWhite() { return this.filingType === "white"; },
  get profitBeforeBlue() { return this.incomeTotal - this.appliedExpenses; },   // 差引金額（控除前の事業所得）
  // 実際の経費で計算した差引金額（家内労働者等の特例の前）。事業専従者控除の上限（÷（専従者の数＋1））はこれで計算する
  // （特例は専従者控除を含めて最低保障額と比べるので、専従者控除が先に決まる。特例を使わなければ profitBeforeBlue と同じ）
  get actualProfit() { return this.incomeTotal - this.expenseTotal; },
  // 事業専従者控除（白色のみ）。配偶者は spouseFamilyEmployee、それ以外は人数で入力
  get familyEmployeeDeduction() {
    return R.familyEmployeeDeduction(this.filingType, this.actualProfit, this.spouseFamilyEmployee, this.otherFamilyEmployees);
  },
  // 扶養親族の表で「専従者」にチェックした人が、専従者の人数より多い（白色のとき、どちらかの入力漏れ）
  get flaggedFamilyEmployees() { return this.$getAll("dependents.*.familyEmployee", []).filter((f) => f === true).length; },
  get hasFamilyEmployeeMismatch() {
    return this.isWhite && this.flaggedFamilyEmployees > this.otherFamilyEmployees;
  },
  // 「配偶者が事業専従者」にチェックがあるのに「生計を一にする配偶者がいる」にない（どちらかの入力漏れ）。
  // 計算は専従者のチェックに従う（配偶者控除はどちらにしても対象外なので、配偶者がいる人の入力漏れなら結果は正しい）
  get hasSpouseEmployeeMismatch() { return this.spouseFamilyEmployee && !this.hasSpouse; },
  get blueDeduction() { return R.blueDeduction(this.filingType, this.profitBeforeBlue); },
  get businessIncome() { return this.profitBeforeBlue - this.familyEmployeeDeduction - this.blueDeduction; },
  get isLoss() { return this.businessIncome < 0; },
  get totalIncome() { return Math.max(0, this.businessIncome); },   // 合計所得金額（事業所得のみ）

  // ---- 所得控除 ----
  get basicDeduction() { return R.basicDeduction(this.totalIncome); },

  get lifeInsurance() {
    return R.lifeInsuranceDeduction({
      newGeneral: this.lifeNewGeneral, oldGeneral: this.lifeOldGeneral, care: this.lifeCare,
      newPension: this.lifeNewPension, oldPension: this.lifeOldPension,
      youngDependent: this.hasYoungDependent,
    });
  },
  get lifeGeneralDeduction() { return this.lifeInsurance.general; },
  get lifeCareDeduction() { return this.lifeInsurance.care; },
  get lifePensionDeduction() { return this.lifeInsurance.pension; },
  get lifeInsuranceDeduction() { return this.lifeInsurance.total; },

  get earthquakeDeduction() { return R.earthquakeDeduction(this.earthquakePremium, this.oldLongTermPremium); },

  get spouse() {
    return R.spouseDeduction({
      hasSpouse: this.hasSpouse, taxpayerIncome: this.totalIncome,
      spouseIncome: this.spouseIncome, elderly: this.spouseElderly,
      familyEmployee: this.spouseFamilyEmployee,
    });
  },
  get spouseKind() { return this.spouse.kind; },
  get spouseDeduction() { return this.spouse.amount; },
  get spouseLabel() {
    return { spouse: "配偶者控除", special: "配偶者特別控除", none: "配偶者（特別）控除" }[this.spouseKind];
  },
  // 配偶者の合計所得金額を計算に使うか（欄は常に表示している。使わない間の未採用の入力は結果を未確定にしない）
  get usesSpouseIncome() { return this.hasSpouse && !this.spouseFamilyEmployee; },
  get spouseNote() {
    if (this.hasSpouseEmployeeMismatch) {
      return "「配偶者は事業専従者」にチェックがありますが、「生計を一にする配偶者がいる」にチェックがありません。配偶者がいる場合はチェックし、いない場合は「配偶者は事業専従者」のチェックを外してください。";
    }
    if (!this.hasSpouse) return "配偶者がいる場合はチェックしてください。";
    if (this.spouseFamilyEmployee) return "配偶者が事業専従者のため、配偶者控除・配偶者特別控除とも対象外です。";
    if (R.taxpayerColumn(this.totalIncome) < 0) return "本人の合計所得金額が 1,000万円を超えるため対象外です。";
    if (this.spouseKind === "spouse") return "配偶者の合計所得 62万円以下 → 配偶者控除";
    if (this.spouseKind === "special") return "配偶者の合計所得 62万円超 133万円以下 → 配偶者特別控除";
    return "配偶者の合計所得金額が 133万円を超えるため対象外です。";
  },

  // 扶養親族: 親族の合計所得から、扶養控除・特定親族特別控除・対象外を自動判定する。
  // 配偶者など他の人が扶養控除を受ける親族（claimedByOther）は、本人の控除額を 0 にする
  get "dependents.*.status"() {
    return R.dependentStatus(this[".kind"], this[".income"], this[".familyEmployee"], this[".claimedByOther"]);
  },
  get "dependents.*.deduction"() { return this[".status"].amount; },
  // 所得を計算に使うか（事業専従者・他の人が控除を受ける 23歳以上の親族は、所得を見ずに結果が決まる。欄は表示したまま）
  get "dependents.*.usesIncome"() {
    return R.dependentIncomeMatters(this[".kind"], this[".familyEmployee"], this[".claimedByOther"]);
  },
  get "dependents.*.note"() {
    const { status } = this[".status"];
    const specific = this[".kind"] === "specific";
    if (status === "dependent") return specific ? "特定扶養親族" : "扶養控除";
    if (status === "specificRelative") return "特定親族特別控除";
    if (status === "claimedByOther") return "他の人が控除を受ける";
    if (status === "noDeduction") return "控除なし";
    if (status === "familyEmployee") return "事業専従者のため対象外";
    if (status === "overIncome") return specific ? "所得123万円超のため対象外" : "所得62万円超のため対象外";
    return "";
  },
  // 23歳未満の扶養親族（生命保険料控除の特例の判定。16歳未満を含み、特定親族特別控除の対象は含まない）。
  // 他の人が扶養控除を受ける親族も含む（夫婦の両方が特例を受けられる。tax-rules の isYoungDependent）
  get "dependents.*.youngDependent"() {
    return R.isYoungDependent(this[".kind"], this[".income"], this[".familyEmployee"]);
  },
  get hasYoungDependent() { return this.$getAll("dependents.*.youngDependent", []).some((f) => f === true); },
  get "dependents.*.kindName"() { return `扶養親族 ${this.$1 + 1}人目の区分`; },
  get "dependents.*.incomeName"() { return `扶養親族 ${this.$1 + 1}人目の合計所得`; },
  get "dependents.*.employeeName"() { return `扶養親族 ${this.$1 + 1}人目は事業専従者`; },
  get "dependents.*.claimedName"() { return `扶養親族 ${this.$1 + 1}人目は他の人が控除を受ける`; },
  get "dependents.*.removeName"() { return `扶養親族 ${this.$1 + 1}人目を削除`; },
  get dependentsDeduction() { return sum(this.$getAll("dependents.*.deduction", [])); },

  get personalDeduction() { return R.personalDeduction(this.personalStatus, this.totalIncome); },
  get personalNote() {
    if (this.personalStatus === "none") return "";
    if (this.totalIncome > R.PERSONAL_STATUS_INCOME_LIMIT) return "本人の合計所得金額が 500万円を超えるため適用されません。";
    return this.personalStatus === "singleParent"
      ? "本人の合計所得 500万円以下 → 適用（生計を一にする子の総所得金額等が 62万円以下であることなど、他の要件はこのツールでは判定しません）"
      : "本人の合計所得 500万円以下 → 適用（他の要件はこのツールでは判定しません。国税庁の案内で確認してください）";
  },
  get workingStudentDeduction() { return R.workingStudentDeduction(this.workingStudent, this.totalIncome); },
  get workingStudentNote() {
    if (!this.workingStudent) return "";
    return this.totalIncome > R.WORKING_STUDENT_INCOME_LIMIT
      ? "合計所得金額が 89万円を超えるため適用されません。"
      : "合計所得 89万円以下 → 適用（勤労以外の所得 10万円以下・特定の学校の学生であることは本人確認）";
  },
  get disabilityDeduction() {
    return R.disabilityDeduction(this.disabilityGeneral, this.disabilitySpecial, this.disabilitySpecialLiving);
  },

  get medicalThreshold() { return R.medicalThreshold(this.totalIncome); },
  get medicalDeduction() { return medicalDeductionOf(this, this.medicalMode); },
  get isMedical() { return this.medicalMode === "medical"; },
  get isSelfMed() { return this.medicalMode === "selfMed"; },
  // OTC医薬品の金額を計算に使うか（「一定の取組」がなければ控除は 0。欄は表示したまま）
  get usesOtcAmounts() { return this.isSelfMed && this.otcQualified; },
  // 2 つはどちらか一方を選んで受ける。計算には選んだ方だけを使い、黙って大きい方を選ばない。両方に入力があれば、
  // 選べるように控除額を並べて見せる。選んでいない方の欄は隠れるので、その欄の未採用の入力はここで知らせる
  get hasBothMedicalInputs() {
    return (this.medicalPaid > 0 || this["drafts.medicalPaid"] !== "") && (this.otcPaid > 0 || this["drafts.otcPaid"] !== "");
  },
  get medicalOptionDeduction() { return medicalDeductionOf(this, "medical"); },
  get selfMedOptionDeduction() { return medicalDeductionOf(this, "selfMed"); },
  get medicalOptionNote() {
    const pending = this["drafts.medicalPaid"] !== "" || this["drafts.medicalReimbursed"] !== "";
    return (this.isMedical ? "選択中。" : "") + (pending ? "採用していない入力があるため未確定です。" : "");
  },
  get selfMedOptionNote() {
    const selected = this.isSelfMed ? "選択中。" : "";
    if (!this.otcQualified) return selected + "「一定の取組」にチェックがないため 0 円です。";
    const pending = this["drafts.otcPaid"] !== "" || this["drafts.otcReimbursed"] !== "";
    return selected + (pending ? "採用していない入力があるため未確定です。" : "");
  },

  get donationDeduction() { return R.donationDeduction(this.donation, this.totalIncome); },

  get deductionTotal() {
    return sum([
      this.otherDeductions,            // 雑損控除など
      this.medicalDeduction,
      this.socialInsurance,
      this.smallBusinessMutual,
      this.lifeInsuranceDeduction,
      this.earthquakeDeduction,
      this.donationDeduction,
      this.personalDeduction,
      this.workingStudentDeduction,
      this.disabilityDeduction,
      this.spouseDeduction,
      this.dependentsDeduction,
      this.basicDeduction,
    ]);
  },

  // ---- 税額 ----
  get taxableIncome() { return R.taxableIncome(this.totalIncome, this.deductionTotal); },
  get taxRateLabel() {
    return this.taxableIncome > 0 ? R.percentLabel(R.bracketFor(this.taxableIncome)[1]) : "—";
  },
  get incomeTax() { return R.incomeTaxBeforeCredits(this.taxableIncome); },   // 課税所得に対する税額（税額控除前）
  get appliedTaxCredits() { return Math.min(Math.max(0, num(this.taxCredits)), this.incomeTax); },   // 実際に差し引かれた税額控除
  get unusedTaxCredits() { return Math.max(0, num(this.taxCredits)) - this.appliedTaxCredits; },     // 控除しきれない額
  get hasUnusedTaxCredits() { return this.unusedTaxCredits > 0; },
  get baseIncomeTax() { return R.baseIncomeTax(this.incomeTax, this.taxCredits); },   // 基準所得税額
  get reconstructionTax() { return R.reconstructionTax(this.baseIncomeTax); },
  get totalTax() { return this.baseIncomeTax + this.reconstructionTax; },
  get settlement() { return R.settle(this.totalTax, this.withholding, this.prepaidTax); },
  get declaredTax() { return this.settlement.declaredTax; },   // 申告納税額（源泉徴収後。黒字なら 100円未満切り捨て）
  get isRefund() { return this.settlement.isRefund; },
  get paymentAmount() { return this.settlement.payment; },
  get refundAmount() { return this.settlement.refund; },
  get effectiveRate() { return this.totalIncome > 0 ? this.totalTax / this.totalIncome : 0; },

  // ---- 採用していない入力（<yen-input>・<count-input> の draft。直すまでは、その欄で最後に読めた値で計算している） ----
  // { name: 欄の名前, step: 画面（INPUT_STEPS のキー） }。計算に使われていない欄（inputs.js の when）は数えない
  get pendingFields() {
    const out = [];
    for (const key of DRAFT_KEYS) {
      const def = SCALAR_FIELDS[key];
      if (this[`drafts.${key}`] === "") continue;
      if (def.when && !this[def.when]) continue;   // 医療費の種類を切り替えた後・配偶者がいないときなど
      out.push({ name: def.label, step: def.step });
    }
    const rows = (list, nameGetter, step, used) => {
      const drafts = this.$getAll(`${list}.*.draft`, []);
      const labels = this.$getAll(`${list}.*.${nameGetter}`, []);
      const usedFlags = used ? this.$getAll(`${list}.*.${used}`, []) : null;
      drafts.forEach((d, i) => { if (d !== "" && (!usedFlags || usedFlags[i])) out.push({ name: labels[i], step }); });
    };
    rows("incomes", "amountName", "income");
    rows("expenses", "amountName", "expenses");
    rows("dependents", "incomeName", "deductions", "usesIncome");   // 事業専従者・他の人が控除を受ける 23歳以上は所得を使わない
    return out;
  },
  get pendingInputs() { return this.pendingFields.map((f) => `${f.name}（${INPUT_STEPS[f.step]}）`); },
  get hasPendingInputs() { return this.pendingFields.length > 0; },
  get pendingInputsText() { return this.pendingInputs.join("、"); },
  // 未採用の入力がある最も早い画面の順番（なければ Infinity）
  get firstPendingStep() { return Math.min(Infinity, ...this.pendingFields.map((f) => STEP_ORDER.indexOf(f.step))); },

  // ---- 入力どうしの食い違い（どちらかの入力漏れ）。計算は進めるが、入力した画面だけでなく結果の画面と左の結果欄でも知らせる ----
  get inconsistencies() {
    const out = [];
    if (this.hasSpouseEmployeeMismatch) {
      // 「配偶者が事業専従者」のチェックは、白色では必要経費と所得控除の画面に、青色では所得控除の画面にだけある
      const where = this.isWhite ? "必要経費・所得控除" : "所得控除";
      out.push(`「配偶者が事業専従者」にチェックがありますが、「生計を一にする配偶者がいる」にチェックがありません（${where}）`);
    }
    if (this.hasFamilyEmployeeMismatch) {
      out.push(`扶養親族の表で「専従者」にチェックした人（${this.flaggedFamilyEmployees} 人）が、配偶者以外の事業専従者の人数（${this.otherFamilyEmployees} 人）より多くなっています（必要経費・所得控除）`);
    }
    return out;
  },
  get hasInconsistencies() { return this.inconsistencies.length > 0; },
  get inconsistenciesText() { return this.inconsistencies.join("。"); },

  // ---- 確かめてほしい入力（所得控除の画面）。正しい場合もあるので、食い違い・入力漏れとは言わない。
  //      食い違いと同じく、計算は入力どおりに進め、結果を未確定にしない。知らせがなければ "" ----
  // 「配偶者がいる」と「ひとり親・寡婦」の両方。その年に配偶者と死別した人は両方を受けられるので、片方を自動で外さない
  get spouseStatusNote() {
    if (!this.hasSpouse || this.personalStatus === "none") return "";
    const status = this.personalStatus === "singleParent" ? "ひとり親" : "寡婦";
    return `「生計を一にする配偶者がいる」と「${status}」の両方が選ばれています。ふつうはどちらか一方です（その年に配偶者と死別した場合は、両方を受けられることがあります）。`;
  },
  // 障害者の人数が、画面に入力された人の数（本人 1 人 ＋ 配偶者 ＋ 扶養親族の表の行）より多い。
  // 表の行は、所得や専従者で控除の対象外でも 1 人と数える（障害者控除の所得の要件は、このツールでは判定しない）
  get disabilityCount() { return this.disabilityGeneral + this.disabilitySpecial + this.disabilitySpecialLiving; },
  get disabilityFamilyCount() { return (this.hasSpouse ? 1 : 0) + this.$getAll("dependents.*.kind", []).length; },   // 本人を除く
  get disabilityCandidates() { return 1 + this.disabilityFamilyCount; },
  get disabilityCountNote() {
    if (this.disabilityCount <= this.disabilityCandidates) return "";
    return `障害者の人数の合計（${this.disabilityCount} 人）が、本人・配偶者・扶養親族の表を合わせた人数（${this.disabilityCandidates} 人）より多くなっています。扶養控除が 0 円の 16歳未満の子も障害者控除の対象になるので、表に追加していない親族がいないか確かめてください。`;
  },
  // 同居特別障害者は本人を含まない区分なので、本人を除いた人数とも比べる（合計の人数では、本人の 1 人分に隠れて分からない）
  get disabilityLivingNote() {
    if (this.disabilitySpecialLiving <= this.disabilityFamilyCount) return "";
    return `同居特別障害者の人数（${this.disabilitySpecialLiving} 人）が、配偶者・扶養親族の表を合わせた人数（${this.disabilityFamilyCount} 人）より多くなっています。この区分に本人は含みません（本人が特別障害者なら「特別障害者」の欄に入力します）。扶養控除が 0 円の 16歳未満の子は対象になるので、表に追加していない親族がいないかも確かめてください。`;
  },
  get confirmations() { return [this.spouseStatusNote, this.disabilityCountNote, this.disabilityLivingNote].filter((note) => note !== ""); },
  get hasConfirmations() { return this.confirmations.length > 0; },
  get confirmationsText() { return this.confirmations.join(""); },

  // ---- 対象範囲 ----
  get isExtremeIncome() { return this.totalIncome > R.MINIMUM_TAX_THRESHOLD; },   // 令和7年分からの極めて高い所得への追加課税は未対応
  get isOutOfScope() { return this.hasOtherIncome || this.hasUnsupportedItems || this.isExtremeIncome; },
  get scopeReason() {
    if (this.hasOtherIncome) return "事業所得以外の所得があるため、このツールの対象範囲外です。";
    if (this.hasUnsupportedItems) return "外国税額控除・災害減免額・純損失の繰越控除などは、このツールでは扱えません。";
    if (this.isExtremeIncome) return "所得が 3億3,000万円を超えるため、令和7年分からの追加課税（ミニマムタックス）の対象になる可能性があり、このツールでは扱えません。";
    return "";
  },
  // ---- 結果の但し書き（"未確定" / "参考値" / "未確定・参考値" / ""。"" ならそのまま転記の確認に使える） ----
  // 未確定: 欄の表示と計算に使った値が食い違っている。未採用の入力がある画面から後ろで計算する部分だけ
  //         （画面の順が計算の依存の順なので、源泉徴収税額だけが未確定なら所得控除までは確かな値）
  // 参考値: 対象範囲外。事業所得の計算は対象範囲外でも同じなので、所得控除から後ろ
  get incomeQualifier() { return this.firstPendingStep <= STEP_ORDER.indexOf("expenses") ? "未確定" : ""; },
  get deductionsQualifier() { return qualifierText(this.firstPendingStep <= STEP_ORDER.indexOf("deductions"), this.isOutOfScope); },
  get taxQualifier() { return qualifierText(this.firstPendingStep <= STEP_ORDER.indexOf("paid"), this.isOutOfScope); },
  get resultQualifier() { return this.taxQualifier ? `（${this.taxQualifier}）` : "（概算）"; },
  get summaryQualifier() { return this.taxQualifier ? `（${this.taxQualifier}）` : "（現時点）"; },   // 左の結果欄の金額
  // 対象範囲外では「事業所得 ＝ 合計所得金額」が成り立たないので、表示名を切り替える
  get incomeLabel() { return this.isOutOfScope ? "事業所得金額" : "合計所得金額"; },
  get businessIncomeCaption() { return this.isOutOfScope ? "合計所得金額はこのツールでは算出できません" : "＝ 合計所得金額"; },

  // ---- 保存と復元（<wcs-storage> の value に getter/setter の組をバインドする） ----
  // getter: 保存用スナップショット（キーは inputs.js の INPUT_KEYS）。入力をパス経由（this.x / $getAll）で
  //         読むので、どれが変わっても再評価され、新しいオブジェクトが <wcs-storage> へ流れて保存される
  /** @returns {import("./inputs.js").Inputs} */
  get snapshot() {
    const out = {};
    for (const key of SCALAR_KEYS) out[key] = this[key];
    for (const list of LIST_KEYS) {
      const fields = ROW_FIELDS[list];
      const columns = fields.map((f) => this.$getAll(`${list}.*.${f}`, []));
      out[list] = columns[0].map((_, i) => Object.fromEntries(fields.map((f, j) => [f, columns[j][i]])));
    }
    out.drafts = Object.fromEntries(DRAFT_KEYS.map((key) => [key, this[`drafts.${key}`]]));
    return out;
  },
  // setter: 保存済みの値が届いたとき（初回ロード・別タブでの変更）に入力欄へ戻す。
  //         空キーの初回ロードは null なので既定値のまま（getter の値が一度だけ保存される）。
  //         保存のときに要素が同じオブジェクトで出す value のイベントは、state 自身の書き込みが返ってきたもの
  //         なので、ここは呼ばれない（バインディングの規則。@wcstack/state の README「state 自身の書き込みが
  //         返ってくるとき」・@wcstack/storage の README「フォームを 1 つのオブジェクトとして永続化する」）。
  //         別のタブが保存した値は新しいオブジェクトなので届く。今の入力と同じ内容が届いても何も変わらない:
  //         同じ値の代入は落とされ、行は $listKeys の id で突き合わされる。
  //         中身は sanitizeInputs() で検証する（壊れた保存データでも例外にせず、既定値で埋める）。
  //         既定値に戻した項目は、バックアップの読み込みと同じく黙らずに知らせる
  set snapshot(v) {
    if (!isObject(v)) return;
    const { inputs, fixed } = sanitizeInputs(v);
    applyInputs(this, inputs);
    if (fixed.length > 0) {
      this.restoreMessage = `保存されていた入力のうち、読めない値 ${fixed.length} 項目を既定値に戻しました: ${listPreview(fixed)}`;
    }
  },

  // ---- 操作 ----
  addIncome() { this.incomes = this.incomes.concat(newRow()); },
  removeIncome(e, i) { this.incomes = this.incomes.toSpliced(i, 1); },
  addExpense() { this.expenses = this.expenses.concat(newRow()); },
  removeExpense(e, i) { this.expenses = this.expenses.toSpliced(i, 1); },
  addDependent() { this.dependents = this.dependents.concat(newDependent()); },
  removeDependent(e, i) { this.dependents = this.dependents.toSpliced(i, 1); },
  resetAll() {
    if (!confirm("入力内容をすべて消去します。よろしいですか？（採用していない入力も消えます）")) return;
    applyInputs(this, sanitizeInputs({}).inputs);
    this.backupMessage = "";
    this.restoreMessage = "";
  },

  // ---- バックアップ（localStorage とは別に、入力内容を JSON ファイルへ書き出す・読み込む） ----
  exportBackup() {
    const now = new Date();
    const backup = { app: BACKUP_APP, version: BACKUP_VERSION, taxYear: R.TAX_YEAR, exportedAt: now.toISOString(), data: this.snapshot };
    const url = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = backupFileName(now);
    a.click();
    // すぐに破棄すると、ダウンロードが始まる前に URL が無効になるブラウザがある（Firefox・Safari）。
    // 書き出しは数 KB なので、しばらく残しておいても問題ない
    setTimeout(() => URL.revokeObjectURL(url), BLOB_URL_LIFETIME_MS);
    this.backupMessage = `バックアップを書き出しました（${a.download}）`;
  },
  async importBackup(e) {
    const input = e.target;
    const file = input.files?.[0];
    input.value = "";   // 同じファイルをもう一度選べるように
    if (!file) return;
    let backup;
    try {
      backup = JSON.parse(await file.text());
    } catch {
      this.backupMessage = "読み込めませんでした: JSON ファイルではありません。";
      return;
    }
    if (!isObject(backup) || backup.app !== BACKUP_APP || !isObject(backup.data)) {
      this.backupMessage = "読み込めませんでした: このツールのバックアップファイルではありません。";
      return;
    }
    if (backup.version !== BACKUP_VERSION) {
      this.backupMessage = `読み込めませんでした: 対応していない形式のバックアップです（version ${JSON.stringify(backup.version)}）。`;
      return;
    }
    // 読み込み時も「黙って変えない」: 既定値に戻す項目があれば、置き換える前に知らせる
    const { inputs, fixed } = sanitizeInputs(backup.data);
    // 別の年分のファイル: 扶養親族の年齢は年ごとに変わる。旧版の general（16〜18歳・23〜69歳）は 23〜69歳として読まれる
    const ageNote = inputs.dependents.length === 0 ? ""
      : `\n扶養親族の区分は ${R.TAX_YEAR}年12月31日時点の年齢で選び直してください（以前の版の「一般（16〜18歳・23〜69歳）」は「23〜69歳」として読み込みます）。`;
    const yearNote = backup.taxYear === R.TAX_YEAR ? "" : `\n（このファイルは ${backup.taxYear ?? "不明な"}年分のバックアップです。計算は ${R.YEAR_LABEL} の税制で行います）${ageNote}`;
    const fixedNote = fixed.length === 0 ? "" : `\n\n読めない値が ${fixed.length} 項目あり、既定値に戻します: ${listPreview(fixed)}`;
    if (!confirm(`現在の入力内容を、バックアップ（${file.name}）の内容で置き換えます。よろしいですか？${yearNote}${fixedNote}`)) return;
    applyInputs(this, inputs);
    this.restoreMessage = "";   // 復元した保存データはバックアップの内容で置き換わった
    this.backupMessage = fixed.length === 0
      ? `バックアップを読み込みました（${file.name}）`
      : `バックアップを読み込みました（${file.name}）。読めない値 ${fixed.length} 項目を既定値に戻しています: ${listPreview(fixed)}`;
  },
};
