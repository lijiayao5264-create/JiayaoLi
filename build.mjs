import { build } from "esbuild";
import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const fromDOM = createRequire(require.resolve("react-dom"));
const collector = await readFile("weibo-collector.js", "utf8");

// Keep all assets in one file so the app works directly from disk, offline.
const result = await build({
  entryPoints: ["main.tsx"],
  bundle: true,
  minify: true,
  write: false,
  outfile: "app.js",
  target: "es2020",
  charset: "utf8",
  legalComments: "inline",
  define: {
    "process.env.NODE_ENV": '"production"',
    COLLECTOR_SOURCE: JSON.stringify(collector),
  },
});
const js = result.outputFiles.find(file => file.path.endsWith(".js")).text;
const css = result.outputFiles.find(file => file.path.endsWith(".css")).text;
const notices = await Promise.all(["react", "react-dom", "scheduler", "tailwindcss"].map(async name => {
  const resolver = name === "scheduler" ? fromDOM : require;
  const dir = dirname(resolver.resolve(name + "/package.json"));
  return name + "\n" + await readFile(join(dir, "LICENSE"), "utf8");
}));

const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="author" content="lijiayao5264-create">
<meta name="description" content="在本地整理微博转发名单，人工复核、随机抽奖并生成公示。">
<title>圈内签｜微博转发抽奖筛选</title>
<style>${css}</style>
</head>
<body>
<div id="root"></div>
<noscript>请允许浏览器运行 JavaScript，以便在本地处理名单。</noscript>
<script>${js.replace(/<\/script/gi, "<\\/script")}</script>
<!-- Third-party licenses
${notices.join("\n")}-->
</body>
</html>
`;
await writeFile("index.html", html, "utf8");
console.log("Built index.html");
