/**
 * 開いている画面を、ブラウザのエージェントの道具にする（WebMCP）。index.html の最後で読み込む。
 * 入力は利用者が見ている画面の state にそのまま入り、<wcs-storage> がいつもどおりこのブラウザに保存する。
 * WebMCP の草案は置き場所と形がまだ動いている: Chromium 159 は document.modelContext、2026-12-26 の草案は window.toolManager。
 */
import { applyChanges, inputSchema, resultOf } from "./contract.js";

const element = document.querySelector("wcs-state");
const use = (mode, fn) => { let out; element.createState(mode, (s) => { out = fn(s); }); return out; };

const tools = [
  { name: "read_tax_draft", readOnly: true, description: "画面に開いている確定申告の下書きの、今の入力と計算結果を読む。",
    inputSchema: { type: "object", properties: {} },
    execute: () => use("readonly", (s) => ({ input: s.snapshot, result: resultOf(s) })) },
  { name: "fill_tax_draft", readOnly: false, description: "画面の下書きに入力する。渡した項目だけを置き換え、計算結果を返す。利用者から聞いていない項目は渡さない。一覧（incomes・expenses・dependents）は全体を置き換えるので、先に read_tax_draft で今の行を読むこと。",
    inputSchema,
    // 投げた例外の文はエージェントに届かない（Chromium 159 は「Tool execution failed」だけを返す）ので、断る理由は結果として返す
    execute: (changes) => use("writable", (s) => {
      try { applyChanges(s, changes); } catch (e) { return { error: e.message }; }
      return resultOf(s);
    }) },
];

const status = document.getElementById("webmcp-status");

async function register() {
  if (!window.toolManager && !document.modelContext) {
    status.textContent = "このブラウザは WebMCP に対応していないか、有効になっていません。";
    return;
  }
  await customElements.whenDefined("wcs-state");
  await element.connectedCallbackPromise;
  for (const { readOnly, ...tool } of tools) {
    if (window.toolManager) {
      const { name, execute, ...language } = tool;
      await window.toolManager.registerTool({ name, execute, naturalLanguageProperties: { ...language, outputSchema: { type: "object" }, annotations: { effectHint: readOnly ? "none" : "modifies" } } });
    } else if (document.modelContext) {
      await document.modelContext.registerTool({ ...tool, annotations: { readOnlyHint: readOnly } });
    }
  }
  status.textContent = `このブラウザで使えます（${tools.map((t) => t.name).join("、")}）。`;
}
await register();
