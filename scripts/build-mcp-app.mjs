/**
 * build-mcp-app.mjs — mcp-app/index.html を、アプリの各ルートのファイルへ写す。
 *
 * GitHub Pages は無い URL を index.html に回せないので、/mcp-app/income の再読み込みは 404 になる。
 * income.html を置くと、Pages は /mcp-app/income でそれを返す。
 *
 * 実行: node scripts/build-mcp-app.mjs   （mcp-app/index.html かルートを変えたら）
 */
import { copyFileSync, readFileSync } from "node:fs";

const app = new URL("../mcp-app/", import.meta.url);
const index = new URL("index.html", app);
const routes = [...readFileSync(index, "utf8").matchAll(/<wcs-route path="\/([a-z]+)"/g)].map((m) => m[1]);
if (routes.length === 0) throw new Error("mcp-app/index.html にルートが見つかりません");
for (const route of routes) copyFileSync(index, new URL(`${route}.html`, app));
console.log(`mcp-app: ${routes.map((r) => `${r}.html`).join(", ")}`);
