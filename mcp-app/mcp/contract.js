/**
 * アプリの「道具」の宣言。webmcp.js が使う。
 * 入力の名前・型・選択肢は inputs.js の表から導き、値の検証も sanitizeInputs() に任せ、
 * 計算結果はすべて state.js の getter を読む。ここに税の計算は書かない。
 */
import { SCALAR_FIELDS, SCALAR_KEYS, INPUT_STEPS, MAX_AMOUNT, MAX_COUNT, DEPENDENT_KIND_NAMES, sanitizeInputs } from "../inputs.js";
import { DEPENDENT_KINDS, TAX_YEAR } from "../tax-rules-2026.js";

const yen = (description) => ({ type: "integer", minimum: 0, maximum: MAX_AMOUNT, description });
const VALUES = {
  filingType: "white: 白色 / blue10・blue55・blue65: 青色申告特別控除 10・55・65万円",
  personalStatus: "none: なし / singleParent: ひとり親 / widow: 寡婦",
  medicalMode: "none: なし / medical: 医療費控除 / selfMed: セルフメディケーション税制（どちらか一方を本人が選ぶ）",
};

function scalarSchema(key) {
  const f = SCALAR_FIELDS[key];
  const at = `${f.label}（${INPUT_STEPS[f.step]}）`;
  if (f.type === "amount") return yen(`${at}。円`);
  if (f.type === "count") return { type: "integer", minimum: 0, maximum: MAX_COUNT, description: `${at}。人` };
  if (f.type === "flag") return { type: "boolean", description: at };
  return { type: "string", enum: [...f.values], description: `${at}。${VALUES[key]}` };
}

const moneyRows = (description) => ({
  type: "array", maxItems: 100, description,
  items: { type: "object", additionalProperties: false, required: ["label", "amount"], properties: { label: { type: "string", description: "科目名" }, amount: yen("年間の合計。円") } },
});

// 知らない項目名は、名前を挙げて断りたいので applyChanges() で見る（スキーマの検査は「余分な項目がある」としか言わない）
export const inputSchema = {
  type: "object",
  properties: {
    ...Object.fromEntries(SCALAR_KEYS.map((k) => [k, scalarSchema(k)])),
    incomes: moneyRows("事業の収入。科目ごとの年間合計"),
    expenses: moneyRows("必要経費。科目ごとの年間合計。売上原価は 期首棚卸高＋仕入−期末棚卸高"),
    dependents: {
      type: "array", maxItems: 50, description: "扶養親族（配偶者を除く）",
      items: {
        type: "object", additionalProperties: false, required: ["kind", "income"],
        properties: {
          kind: { type: "string", enum: [...DEPENDENT_KIND_NAMES], description: `その年の12月31日の年齢で選ぶ。${DEPENDENT_KIND_NAMES.map((k) => `${k}: ${DEPENDENT_KINDS[k].label ?? k}`).join(" / ")}` },
          income: yen("その親族の合計所得金額。円"),
          familyEmployee: { type: "boolean", description: "事業専従者" },
          claimedByOther: { type: "boolean", description: "他の人がこの親族の控除を受ける" },
        },
      },
    },
  },
};

/** エージェントの入力を state に入れる。アプリの画面は読めない値を既定値に戻すが、ここでは戻さずに断る（黙って別の金額で計算しない）。 */
export function applyChanges(state, changes) {
  const unknown = Object.keys(changes).filter((k) => !(k in inputSchema.properties));
  if (unknown.length > 0) throw new Error(`この項目はありません: ${unknown.join("、")}。使える項目: ${Object.keys(inputSchema.properties).join("、")}`);
  const next = { ...state.snapshot, ...changes };
  const { fixed } = sanitizeInputs(next);
  if (fixed.length > 0) throw new Error(`読めない値があります: ${fixed.join("、")}`);
  state.snapshot = next;
}

/** 計算結果。すべて state の getter。 */
export function resultOf(s) {
  return {
    taxYear: TAX_YEAR,
    outcome: s.isRefund ? { kind: "還付", amount: s.refundAmount } : { kind: "納付", amount: s.paymentAmount },
    qualifier: s.taxQualifier || "概算",
    breakdown: {
      収入金額: s.incomeTotal, 必要経費: s.appliedExpenses, 事業専従者控除: s.familyEmployeeDeduction, 青色申告特別控除: s.blueDeduction,
      事業所得: s.businessIncome, 所得控除の合計: s.deductionTotal, 課税される所得金額: s.taxableIncome,
      所得税額: s.incomeTax, 税額控除: s.appliedTaxCredits, 復興特別所得税: s.reconstructionTax,
      源泉徴収税額: s.withholding, 申告納税額: s.declaredTax, 予定納税額: s.prepaidTax,
    },
    deductions: Object.fromEntries(Object.entries({
      基礎控除: s.basicDeduction, 社会保険料控除: s.socialInsurance, 小規模企業共済等掛金控除: s.smallBusinessMutual, 生命保険料控除: s.lifeInsuranceDeduction,
      地震保険料控除: s.earthquakeDeduction, "配偶者（特別）控除": s.spouseDeduction, "扶養控除・特定親族特別控除": s.dependentsDeduction,
      "寡婦・ひとり親控除": s.personalDeduction, 勤労学生控除: s.workingStudentDeduction, 障害者控除: s.disabilityDeduction,
      "医療費控除・セルフメディケーション税制": s.medicalDeduction, 寄附金控除: s.donationDeduction, その他: s.otherDeductions,
    }).filter(([, v]) => v !== 0)),
    // 利用者に確かめること。アプリの画面が左の結果欄に出すのと同じ文
    askUser: [s.scopeReason, ...s.inconsistencies, ...s.confirmations, s.isLoss ? "事業所得が赤字です。第四表（損失申告用）も使いますが、このツールは扱いません。" : ""].filter(Boolean),
  };
}
