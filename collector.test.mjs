import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const helperUrl = new URL("./weibo-collector.js", import.meta.url);

test("collector accumulates during manual scrolling without network or auto-scroll", async () => {
  const source = await readFile(helperUrl, "utf8");
  assert.match(source, /new MutationObserver/);
  assert.match(source, /addEventListener\("scroll"/);
  assert.match(source, /const rows = new Map\(\)/);
  assert.match(source, /"我的主页"/);
  assert.match(source, /复制结果/);
  assert.doesNotMatch(source, /\bfetch\s*\(/);
  assert.doesNotMatch(source, /\.scroll(?:To|By|IntoView)\s*\(/);
});
