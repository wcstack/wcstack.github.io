/**
 * <count-input> — 人数入力（値は 0 以上の整数の number。空欄は 0 人）
 *
 * 振る舞いの土台（value / draft・正しくない入力を採用しない・IME・キャレット・change）は numeric-input.js で、
 * <yen-input> と同じ。人数として正しくない入力（マイナス・小数・数字以外の文字・999 人超）は、入力したまま残して
 * エラーを表示し、`value` は直前の正しい人数のまま（計算に採用しない）。
 *
 * <input type="number"> を使わないのは、ブラウザが数として読めない入力（"e"・"1e400" など）を value では ""
 * として渡し、入力した文字を読めないため（黙って 0 人になり、未採用の入力として保存もできない）。また、
 * 空欄にしただけで state の 0 が書き戻されて「0」に変わってしまう（この要素は 0 を空欄で表示する）。
 * イベント: "count-input:value-changed"（detail: number）, "count-input:draft-changed"（detail: string）, "change"
 */
import { NumericInput, bindable, toHalfWidth, MINUS, DECIMAL_POINT, stripLeadingZeros } from "./numeric-input.js";

const TAG = "count-input";
const MAX_DIGITS = 3;                  // 999 人まで
const MAX_VALUE = 10 ** MAX_DIGITS - 1;

/**
 * 入力文字列を人数として読む。
 * @returns {{ digits: string, error: "" } | { digits: null, error: string }}
 *   digits: 先頭の 0 を除いた数字列（空欄は ""）
 */
export function parseCount(raw) {
  const s = toHalfWidth(String(raw ?? "")).trim();
  if (MINUS.test(s)) return { digits: null, error: "マイナスの人数は入力できません" };
  if (DECIMAL_POINT.test(s)) return { digits: null, error: "人数は整数で入力してください" };
  if (/\D/.test(s)) return { digits: null, error: "数字以外の文字が含まれています" };
  const digits = stripLeadingZeros(s);
  if (digits.length > MAX_DIGITS) return { digits: null, error: "999 人を超える人数は入力できません" };
  return { digits, error: "" };
}

class CountInput extends NumericInput {
  static tag = TAG;
  static wcBindable = bindable(TAG);
  static parse = parseCount;
  static format = (digits) => digits;
  static maxValue = MAX_VALUE;
  static separators = false;
}

if (!customElements.get(TAG)) {
  customElements.define(TAG, CountInput);
}

export { CountInput };
