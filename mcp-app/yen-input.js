/**
 * <yen-input> — 金額入力（3桁カンマ区切り表示、値は number）
 *
 * 振る舞いの土台（value / draft・正しくない入力を採用しない・IME・キャレット・change）は numeric-input.js。
 * ここは金額に固有のことだけ:
 * - 表示は "1,234,567" のようにカンマ付き。入力中もカンマを維持する。全角カンマ（，）は半角として扱う。
 * - 金額として正しくない入力（マイナス・小数・数字以外の文字・999,999,999,999 円超）は採用しない。
 * - カンマの位置: 欄は入力中も整形するので、1 文字ずつ打ったカンマや、整形済みの欄で数字を足し引きしてずれた
 *   カンマは問わない（整形し直す）。貼り付け・ドロップ・IME の確定・予測変換や自動修正の置き換え・音声入力など、
 *   一度に入れた文字列にカンマがあるときだけ、3 桁区切りになっているかを確かめ、なっていなければ採用しない
 *   （"1,0000" を黙って 10,000 にしない）。この確認は、正しい金額に直して採用されるまで続く。
 * イベント: "yen-input:value-changed"（detail: number）, "yen-input:draft-changed"（detail: string）, "change"
 */
import { NumericInput, bindable, toHalfWidth, MINUS, DECIMAL_POINT, stripLeadingZeros } from "./numeric-input.js";

const TAG = "yen-input";
const MAX_DIGITS = 12;                         // 999,999,999,999 円まで（Number.MAX_SAFE_INTEGER の範囲内）
const MAX_VALUE = 10 ** MAX_DIGITS - 1;

const SEPARATORS = /[,，]/g;
// 3 桁区切り（末尾のカンマ 1 つは入力途中として許す）
const GROUPED = /^\d{1,3}(?:[,，]\d{3})*[,，]?$/;
const format = (digits) => (digits === "" ? "" : digits.replace(/\B(?=(\d{3})+(?!\d))/g, ","));

/**
 * 入力文字列を金額として読む。
 * @param {{ strictSeparators?: boolean }} [options]
 *   strictSeparators: カンマがあれば 3 桁区切りになっていることを求める（利用者がカンマを持ち込んだとき）
 * @returns {{ digits: string, error: "" } | { digits: null, error: string }}
 *   digits: 先頭の 0 を除いた数字列（空欄は ""）
 */
export function parseYen(raw, { strictSeparators = false } = {}) {
  const s = toHalfWidth(String(raw ?? "")).trim();
  if (MINUS.test(s)) return { digits: null, error: "マイナスの金額は入力できません" };
  if (DECIMAL_POINT.test(s)) return { digits: null, error: "小数は入力できません（円単位の整数で入力してください）" };
  const body = s.replace(SEPARATORS, "");
  if (/\D/.test(body)) return { digits: null, error: "数字以外の文字が含まれています" };
  if (strictSeparators && body !== s && !GROUPED.test(s)) {
    return { digits: null, error: "カンマの位置が正しくありません（3桁ごとに区切るか、カンマを消してください）" };
  }
  const digits = stripLeadingZeros(body);
  if (digits.length > MAX_DIGITS) return { digits: null, error: "999,999,999,999 円を超える金額は入力できません" };
  return { digits, error: "" };
}

class YenInput extends NumericInput {
  static tag = TAG;
  static wcBindable = bindable(TAG);
  static parse = parseYen;
  static format = format;
  static maxValue = MAX_VALUE;
  static separators = true;
}

if (!customElements.get(TAG)) {
  customElements.define(TAG, YenInput);
}

export { YenInput };
