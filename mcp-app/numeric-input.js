/**
 * 数を文字として受け取る入力欄の土台（<yen-input> 金額 / <count-input> 人数）。値は 0 以上の整数の number。
 *
 * - `value` は常に number（空欄は 0）。表示はサブクラスの format（0 は空欄。placeholder の "0" が見える）。
 * - 入力中も整形し、キャレット位置は「カーソルより左の数字の個数」で復元する。
 * - 全角数字（０-９）は半角として扱う。前後の空白は無視する。
 * - 正しくない入力は黙って別の数に変えない。入力したまま残してエラーを表示し、`value` は直前の正しい値のまま
 *   （計算に採用しない）。正しい値に直すとエラーが消えて採用される。
 * - 採用していない入力の文字列は `draft` として外に出す（正しい入力のときは ""）。
 *   `draft` は入力でもあるので、state に持たせてバインドすれば、画面を移動しても・再読み込みしても
 *   未採用の入力が要素と一緒に消えない。state から "" を書くと未採用の入力を破棄して `value` を表示する。
 * - IME の変換中は検証・整形しない（確定したときに行う）。
 * - wc-bindable プロトコルを宣言しているので、@wcstack/state からは
 *   `data-wcs="value: path; draft: draftPath"` で両方向バインドできる（properties + inputs の両方に宣言）。
 *
 * サブクラスが static で決めるもの:
 *   tag: 要素名（イベント名・エラー文の class と id の接頭辞）
 *   wcBindable: bindable(tag) の結果
 *   parse(raw, { strictSeparators }) → { digits, error }: 入力文字列を読む（digits は先頭の 0 を除いた数字列、空欄は ""）
 *   format(digits): 表示用の文字列
 *   maxValue: state から来る値の上限
 *   separators: 一度に入れた文字列のカンマの位置を確かめるか（3 桁区切りで表示する金額だけ）
 *
 * 属性: placeholder / label（aria-label に転送）/ disabled
 *       input-id（内側の input の id。<label for> で結び付けると、ラベルのクリックで入力欄にフォーカスが移る）
 *       describedby（内側の input の aria-describedby に足す id。ラベルの補足を読み上げさせる）
 *       invalid（入力が不正な間だけ要素に付く。読み取り専用の目印）
 * プロパティ: value / draft / formatted / invalid / validationMessage
 * イベント: "<tag>:value-changed"（detail: number）, "<tag>:draft-changed"（detail: string）,
 *           "change"（フォーカスが外れたとき、フォーカスを得た時点から value か draft が変わっていれば）
 */

const FULLWIDTH_DIGITS = /[０-９]/g;
export const toHalfWidth = (s) => s.replace(FULLWIDTH_DIGITS, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
// マイナス記号の候補（半角ハイフン・全角ハイフン・マイナス記号・ハイフン・IME の長音「ー」）
export const MINUS = /[-－−‐ー]/;
export const DECIMAL_POINT = /[.．]/;
export const stripLeadingZeros = (digits) => digits.replace(/^0+(?=\d)/, "");
const HAS_SEPARATOR = /[,，]/;

/** サブクラスの static wcBindable（イベント名が要素ごとに違う） */
export const bindable = (tag) => ({
  protocol: "wc-bindable",
  version: 1,
  // イベントの detail は値そのもの（wc-bindable の既定の getter は event.detail なので、getter は書かない）。
  // 要素のプロパティとイベントの値はいつも同じ: #value / #draft を更新してから、その値を detail にして出す
  properties: [
    { name: "value", event: `${tag}:value-changed` },
    { name: "draft", event: `${tag}:draft-changed` },
  ],
  inputs: [{ name: "value" }, { name: "draft" }],
  commands: [],
});

let messageSeq = 0;

export class NumericInput extends HTMLElement {
  static get observedAttributes() {
    return ["placeholder", "label", "disabled", "input-id", "describedby"];
  }

  #input = null;
  #message = null;
  #value = 0;
  #draft = "";     // 採用していない入力（正しい入力なら ""）
  #error = "";
  #strictSeparators = false;   // 欄のカンマを利用者が持ち込んだ（整形したものではない）。採用されるまで区切りの位置を確かめる
  #atFocus = null;             // フォーカスを得た時点の { value, draft }（change を出すかの判定）

  constructor() {
    super();
    const { tag } = this.constructor;
    this.#input = document.createElement("input");
    this.#input.type = "text";
    this.#input.inputMode = "numeric";
    this.#input.autocomplete = "off";
    // エラー文は常に置いておき（空なら非表示）、読み上げのために入力欄と関連付ける（#syncAttributes の aria-describedby）
    this.#message = document.createElement("span");
    this.#message.className = `${tag}-error`;
    this.#message.id = `${tag}-message-${++messageSeq}`;
    this.#message.setAttribute("aria-live", "polite");

    this.#input.addEventListener("input", (e) => { if (!e.isComposing) this.#onInput(); });
    // 一度に入る文字列は、欄が変わる前に届く beforeinput の data / dataTransfer で分かる（inputType を問わない:
    // 貼り付け・ドロップ・予測変換や自動修正の insertReplacementText・音声入力・IME の確定 insertFromComposition など）。
    // input・compositionend との順序はエンジンによって違う（確定の input が compositionend より先に isComposing なしで
    // 届くこともある）ので、それには頼らない。IME の変換中の文字列は確定まで問わない（変換中に消したカンマで判定しない）
    this.#input.addEventListener("beforeinput", (e) => {
      if (e.isComposing && e.inputType === "insertCompositionText") return;
      this.#noteInserted(e.data ?? e.dataTransfer?.getData("text/plain"));
    });
    // data / dataTransfer の持たせ方は要素・エンジンで違うので、貼り付け・ドロップ・IME の確定は専用のイベントでも拾う
    this.#input.addEventListener("paste", (e) => this.#noteInserted(e.clipboardData?.getData("text")));
    this.#input.addEventListener("drop", (e) => this.#noteInserted(e.dataTransfer?.getData("text")));
    this.#input.addEventListener("compositionend", (e) => { this.#noteInserted(e.data); this.#onInput(); });
    this.#input.addEventListener("blur", () => this.#onBlur());
    this.#input.addEventListener("focus", () => this.#onFocus());
    this.#input.addEventListener("change", (e) => e.stopPropagation());
  }

  connectedCallback() {
    // 要素の定義（アップグレード）より前にインスタンスへ直接代入された値を拾い直す
    // （自前のプロパティが setter を隠しているので、消してから setter 経由で入れ直す）
    for (const name of ["value", "draft"]) {
      if (Object.prototype.hasOwnProperty.call(this, name)) {
        const v = this[name];
        delete this[name];
        this[name] = v;
      }
    }
    if (!this.#input.isConnected) {
      this.append(this.#input, this.#message);
      this.#syncAttributes();
      this.#render();
    }
  }

  attributeChangedCallback() {
    this.#syncAttributes();
  }

  #syncAttributes() {
    const input = this.#input;
    input.placeholder = this.getAttribute("placeholder") ?? "0";
    const label = this.getAttribute("label");
    if (label !== null) input.setAttribute("aria-label", label);
    else input.removeAttribute("aria-label");
    input.disabled = this.hasAttribute("disabled");
    const inputId = this.getAttribute("input-id");
    if (inputId) input.id = inputId;
    else input.removeAttribute("id");
    // 補足（describedby）を先に、エラー文を後に読み上げる
    const describedBy = [this.getAttribute("describedby"), this.#message.id].filter(Boolean).join(" ");
    input.setAttribute("aria-describedby", describedBy);
  }

  #parse(raw) {
    return this.constructor.parse(raw, { strictSeparators: this.#strictSeparators });
  }

  /** number としての値。入力が不正な間は、直前の正しい値のまま。 */
  get value() {
    return this.#value;
  }
  set value(v) {
    // state から来る値（保存データは state 側で検証済み）。念のため範囲外は丸める
    const next = Math.min(this.constructor.maxValue, Math.max(0, Math.floor(Number(v) || 0)));
    // 同じ値の書き戻しでは、入力中の文字を消さない
    if (next === this.#value && this.#input.value !== "") return;
    this.#value = next;
    // 採用していない入力があれば、それを表示したまま（破棄するのは draft への "" の書き込み）
    if (this.#draft !== "") return;
    // 入力中（フォーカス中）に state から同じ値が戻ってくる場合はキャレットを壊さない
    if (document.activeElement === this.#input && this.constructor.parse(this.#input.value).digits === String(next)) return;
    this.#render();
  }

  /**
   * 採用していない入力の文字列（正しい入力なら ""）。
   * 書き込むと: 空でない文字列 → その文字列をエラー付きで表示（value は変えない）/ "" → 破棄して value を表示。
   */
  get draft() {
    return this.#draft;
  }
  set draft(v) {
    const next = typeof v === "string" ? v : "";
    if (next === this.#draft) return;
    this.#draft = next;
    if (next === "") {
      this.#setError("");
      this.#render();
      return;
    }
    // state から届いた未採用の入力（画面の再表示・再読み込み）。正しい値の文字列でも自動では採用しない。
    // 誰が付けたカンマか分からないので、カンマがあれば持ち込まれたものとして区切りの位置を確かめる
    this.#strictSeparators = this.constructor.separators && HAS_SEPARATOR.test(next);
    const { error } = this.#parse(next);
    this.#setError(error || "この入力はまだ計算に採用されていません");
    if (this.#input.value !== next) this.#input.value = next;
  }

  /** 表示用の文字列（0 は空欄） */
  get formatted() {
    return this.#value === 0 ? "" : this.constructor.format(String(this.#value));
  }

  /** 入力が不正か（エラー表示中か） */
  get invalid() {
    return this.#error !== "";
  }

  /** エラーの文言（正しい入力なら ""） */
  get validationMessage() {
    return this.#error;
  }

  // 表示: 採用していない入力があればそれを（黙って値の表示に戻さない）、なければ整形した値。
  // 文書につながる前に value / draft が届く場合がある（wcstack 4 は if: / for: の中身をバインドしてから挿入する）ので、
  // connectedCallback で描くときも draft を優先する
  #render() {
    if (this.#draft !== "") {
      this.#input.value = this.#draft;
      return;
    }
    this.#input.value = this.formatted;
    this.#strictSeparators = false;   // 欄のカンマはすべて整形したもの
  }

  // 一度に入れた文字列。数字とカンマを含む文字列なら、利用者がカンマを持ち込んだとみなす
  // （1 文字ずつ打ったカンマは整形で消えるので問わない）
  #noteInserted(text) {
    if (!this.constructor.separators) return;
    if (typeof text === "string" && text.length > 1 && HAS_SEPARATOR.test(text)) this.#strictSeparators = true;
  }

  #setDraft(text) {
    if (text === this.#draft) return;
    this.#draft = text;
    this.dispatchEvent(new CustomEvent(`${this.constructor.tag}:draft-changed`, { detail: text, bubbles: true }));
  }

  #setError(message) {
    this.#error = message;
    this.#message.textContent = message;
    if (message) this.#input.setAttribute("aria-invalid", "true");
    else this.#input.removeAttribute("aria-invalid");
    this.toggleAttribute("invalid", message !== "");
  }

  #onInput() {
    const input = this.#input;
    const raw = input.value;
    const { digits, error } = this.#parse(raw);
    if (error) {
      // 整形も採用もしない。入力したまま残し、直すまでエラーを出す。未採用の文字列は draft として外へ知らせる
      this.#setError(error);
      this.#setDraft(raw);
      return;
    }
    this.#setError("");
    this.#setDraft("");
    this.#strictSeparators = false;   // 以後、欄のカンマは整形したもの

    const caret = input.selectionStart ?? raw.length;
    // キャレットより左にある「数字」のうち整形後に残るものの個数を数え、整形後に同じ個数の数字の右へ戻す。
    // 消える先頭の 0 は数字の並びの先頭にあるので、キャレットより左の個数から引く（0 未満にはしない）。
    // 左側だけの先頭の 0 を消すと 1 桁残るので、"00|12" が "|12" ではなく "1|2" になる
    const leadingZeros = toHalfWidth(raw).replace(/\D/g, "").length - digits.length;
    const digitsBeforeCaret = Math.max(0, toHalfWidth(raw.slice(0, caret)).replace(/\D/g, "").length - leadingZeros);
    const text = this.constructor.format(digits);
    input.value = text;
    let pos = 0;
    let seen = 0;
    while (pos < text.length && seen < digitsBeforeCaret) {
      if (/\d/.test(text[pos])) seen++;
      pos++;
    }
    input.setSelectionRange(pos, pos);

    const next = digits === "" ? 0 : Number(digits);
    if (next !== this.#value) {
      this.#value = next;
      this.dispatchEvent(new CustomEvent(`${this.constructor.tag}:value-changed`, { detail: next, bubbles: true }));
    }
  }

  #onFocus() {
    this.#atFocus = { value: this.#value, draft: this.#draft };
    this.#input.select();
  }

  #onBlur() {
    // 不正な入力はフォーカスが外れても残す（黙って直前の値に戻さない）
    if (!this.invalid) this.#render();
    // ネイティブの change と同じく、変わったときだけ知らせる
    const before = this.#atFocus;
    this.#atFocus = null;
    if (before && before.value === this.#value && before.draft === this.#draft) return;
    this.dispatchEvent(new Event("change", { bubbles: true }));
  }

  focus() {
    this.#input.focus();
  }
}
