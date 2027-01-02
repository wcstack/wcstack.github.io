/**
 * build-llms.mjs — llms.txt / llms-full.txt を生成する（https://llmstxt.org 規約）。
 *
 * 単一正本:
 *   - パッケージ一覧・説明・バージョン → wcstack monorepo の各 package.json
 *   - llms-full.txt の本文 → wcstack-skill の SKILL.md + references/
 * 手書きはこのファイル内のヘッダ文のみ。wcstack リリースごとに再実行してコミットする。
 *
 * 実行: node scripts/build-llms.mjs
 *   monorepo / skill の checkout 位置は既定でこのリポジトリの隣
 *   （../wcstack, ../wcstack-skill）。WCSTACK_DIR / WCSTACK_SKILL_DIR で上書き可。
 */
import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const siteRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const wcstackDir = process.env.WCSTACK_DIR ?? path.resolve(siteRoot, "..", "wcstack");
const skillDir = process.env.WCSTACK_SKILL_DIR ?? path.resolve(siteRoot, "..", "wcstack-skill");

const CORE = ["state", "router", "signals"];
const TOOLING = ["devtools", "autoloader", "server", "server-lite", "sync", "turbo", "lint", "vscode-wcs", "typescript", "testing"];
const ENTRY = ["wcstack"];
// mcp is private (not on npm), so the public index does not offer it.
const SKIP = new Set(["poc-visual-editor", "mcp"]);

// --- monorepo からパッケージ情報を収集 ---
const pkgRoot = path.join(wcstackDir, "packages");
const pkgs = new Map();
for (const dir of readdirSync(pkgRoot).sort()) {
  if (SKIP.has(dir)) continue;
  const pj = path.join(pkgRoot, dir, "package.json");
  if (!existsSync(pj)) continue;
  const meta = JSON.parse(readFileSync(pj, "utf8"));
  pkgs.set(dir, { name: meta.name, version: meta.version, description: meta.description ?? "" });
}
const version = pkgs.get("state").version;
const tag = `v${version}`;
const raw = (p) => `https://raw.githubusercontent.com/wcstack/wcstack/${tag}/${p}`;

const ioDirs = [...pkgs.keys()].filter(
  (d) => !CORE.includes(d) && !TOOLING.includes(d) && !ENTRY.includes(d),
);

const pkgLine = (dir) => {
  const p = pkgs.get(dir);
  return `- [${p.name}](${raw(`packages/${dir}/README.md`)}): ${p.description}`;
};

// --- llms.txt（薄い索引） ---
const llms = `# wcstack

> Standards-first, zero-config, buildless Web Components packages for building web apps: reactive state with declarative \`data-wcs\` HTML bindings (@wcstack/state), SPA routing (@wcstack/router), TC39-style signals (@wcstack/signals), and ${ioDirs.length} I/O node packages of declarative custom elements (\`wcs-*\` tags) that wrap browser APIs (fetch, storage, WebSocket, camera, sensors, ...) via the wc-bindable protocol.

Current release: ${tag}. An app is correctly a single HTML file plus one-line CDN loads
(\`<script type="module" src="https://esm.run/@wcstack/<pkg>/auto"></script>\`) — no bundler,
no build step, no npm install. All links below are pinned to ${tag}.

## Entry guide

${ENTRY.filter((d) => pkgs.has(d)).map(pkgLine).join("\n")}

The unscoped \`wcstack\` package's README (above) is the authoring guide, and \`wcstack/auto\` loads the SPA core
(state, router, fetch, storage, autoloader) in one tag; load or install the individual \`@wcstack/*\` packages for the rest.

## Core

${CORE.map(pkgLine).join("\n")}

## Machine-readable contracts

- [wcs-manifest.json](https://cdn.jsdelivr.net/npm/@wcstack/state@${version}/dist/wcs-manifest.json): the data-wcs binding grammar and all built-in filters (names, arity, argument types) as JSON — the single source of truth for tooling
- [Timing and firing contract](${raw("docs/timing-and-firing-contract.md")}): when bindings attach, when writes fire, initial-sync authority
- [Sidecar manifest schema](${raw("docs/wcstack-manifest-schema.md")}): wcstack.manifest.json format for declaring custom tag contracts to the wcs-validate linter and IDE
- [Framework adapter integration](${raw("docs/framework-adapter-integration.md")}): using \`<wcs-*>\` from React / Vue / Svelte / Solid / Angular — definition gating, object inputs as properties, raw values across the structured-clone boundary
- [Coming from React](${raw("docs/coming-from-react.md")}): where each React construct goes in wcstack, which habits bite and who says so — from a React app moved over with its e2e suite unchanged

## I/O node packages (wcs-* tags)

${ioDirs.map(pkgLine).join("\n")}

## Tooling

${TOOLING.filter((d) => pkgs.has(d)).map(pkgLine).join("\n")}

## Examples

- [Multi-package demos](https://github.com/wcstack/wcstack/tree/${tag}/examples): router SPA, signals live search, camera/record/upload, cross-tab todo, and more
- [Per-package demos](https://github.com/wcstack/wcstack/tree/${tag}/packages): see each package's examples/ directory

## Optional

- [llms-full.txt](https://wcstack.github.io/llms-full.txt): complete authoring guide (workflow, full data-wcs syntax, I/O node catalog with timing notes, the silent failures and each area's pitfalls) in one file — use this when generating wcstack apps
- [wcstack-app skill](https://github.com/wcstack/wcstack-skill): the same content as an installable Claude Code Agent Skill (\`/plugin marketplace add wcstack/wcstack-skill\`)
- Validate generated HTML with \`npx @wcstack/lint index.html\` and iterate until exit code 0
- [AGENTS.md](${raw("AGENTS.md")}): guidance for AI agents working inside the wcstack monorepo itself
- Japanese docs: every package also ships README.ja.md next to its README.md
`;

// --- llms-full.txt（skill の内容を1ファイルに連結） ---
const skillBase = path.join(skillDir, "skills", "wcstack-app");
// CRLF checkout でも frontmatter 除去と連結が安定するよう LF に正規化して読む。
const readLf = (p) => readFileSync(p, "utf8").replace(/\r\n/g, "\n");
const stripFrontmatter = (s) => s.replace(/^---\n[\s\S]*?\n---\n/, "");

const skillRaw = readLf(path.join(skillBase, "SKILL.md"));
const skillMd = stripFrontmatter(skillRaw);

// skill の検証スタンプが monorepo の版に追いついているかを確認する。
// 遅れている間は llms-full.txt が旧版の記述をそのまま配ることになるので、黙って通さない。
// （リリースごとの差分を build 側の overlay で埋めるのは v1.23.0 で一度やったが、
//   skill が追いついた後に overlay が黙って無効化される事故を招いたため、警告に一本化した。）
// the stamp is the frontmatter's metadata.wcstack-version (the skill's README: the plugin version and it move together)
const stamp = `wcstack-version: "${version}"`;
if (!skillRaw.includes(stamp)) {
  console.warn(
    `[build-llms] WARNING: wcstack-skill is not stamped for ${tag} (looked for "${stamp}").\n`
    + `  llms-full.txt may describe an older release. Update wcstack-skill first, or confirm\n`
    + `  that nothing in ${tag} changes the authoring guide.`,
  );
}

const refs = [
  ["state-binding.md", "Reference: data-wcs binding syntax (state family)"],
  ["router-and-scaffold.md", "Reference: SPA routing and scaffold"],
  ["io-node-catalog.md", "Reference: I/O node catalog + signals quick reference"],
  ["islands.md", "Reference: a page wcstack does not own (islands and widgets)"],
  ["forms.md", "Reference: forms (a page that is mostly a form)"],
  ["long-lists.md", "Reference: long lists (infinite scroll, rows, a window of rows, coming back)"],
  ["device-apis.md", "Reference: screen and sensor APIs (a tap, is it there, the iPhone, fullscreen, pickers)"],
  ["shared-state.md", "Reference: a state shared through a server ($remote, @wcstack/sync)"],
  ["frameworks.md", "Reference: wcs-* elements inside a React / Vue / Svelte / Solid app"],
  ["coming-from-react.md", "Reference: coming from React (where each construct goes, which habits bite and who says so)"],
  ["verification.md", "Reference: verifying a page (the lint, wcs-schema / wcs-tsc, the console, DevTools, tests, SSR)"],
  ["versions.md", "Reference: a page pinned to an earlier release (5.6, 5.5, 5.4, 5.3, 5.2, 5.1, 5.0, 4.x)"],
].map(([f, title]) =>
  `\n\n---\n\n# ${title}\n\n<!-- source: wcstack-skill/skills/wcstack-app/references/${f} -->\n\n`
  + readLf(path.join(skillBase, "references", f)),
);

const full = `# wcstack — complete authoring guide for LLMs

> Everything needed to generate correct wcstack (${tag}) apps: workflow, exact data-wcs
> syntax, the full wcs-* I/O node catalog with source-verified timing notes, and the
> silent failures with each area's pitfalls. Generated from the wcstack-app skill (github.com/wcstack/wcstack-skill),
> whose content is verified against the wcstack monorepo at ${tag}.

Note: the guide below refers to twelve reference files (references/state-binding.md,
router-and-scaffold.md, io-node-catalog.md, islands.md, forms.md, long-lists.md, device-apis.md,
shared-state.md, frameworks.md, coming-from-react.md, verification.md, versions.md). All twelve are included
IN THIS FILE after the main guide — no external fetches are needed.

---

${skillMd}${refs.join("")}`;

writeFileSync(path.join(siteRoot, "llms.txt"), llms);
writeFileSync(path.join(siteRoot, "llms-full.txt"), full);
console.log(`[build-llms] wrote llms.txt (${llms.length} bytes) and llms-full.txt (${full.length} bytes) at ${tag}`);
