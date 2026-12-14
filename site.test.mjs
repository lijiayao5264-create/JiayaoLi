import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { Script } from "node:vm";
import { parseAccounts } from "./parser.mjs";
import { analyzeAccount } from "./scoring.mjs";

const read = (file) => readFile(new URL(file, import.meta.url), "utf8");

test("the offline build contains the app, styles and collector", async () => {
  const html = await read("./index.html");
  assert.match(html, /<title>圈内签｜微博转发抽奖筛选<\/title>/);
  assert.match(html, /数据只在当前浏览器内存中处理/);
  assert.match(html, /导入转发用户/);
  assert.match(html, /先让规则做粗筛/);
  assert.match(html, /__quanNeiQianCollectorV2/);
  assert.match(html, /<style>[^]*\.privacy-bar/);
  assert.doesNotMatch(html, /<script[^>]+src=|<link[^>]+stylesheet/i);
  const scripts = Array.from(html.matchAll(/<script>([\s\S]*?)<\/script>/g));
  assert.equal(scripts.length, 1);
  assert.doesNotThrow(() => new Script(scripts[0][1]));
});

test("the demo list has four default candidates and three to review", async () => {
  const source = await read("./RaffleApp.tsx");
  const example = source.split("const SAMPLE_DATA = `")[1].split("`;")[0].replaceAll("\\t", "\t");
  const { accounts, warnings } = parseAccounts(example);
  assert.equal(warnings.length, 0);
  assert.equal(accounts.length, 9);
  const labels = accounts.map(account => analyzeAccount(account).autoClassification);
  assert.equal(labels.filter(label => label === "明显圈内").length, 4);
  assert.equal(labels.filter(label => label === "待复核").length, 3);
  assert.equal(labels.filter(label => label === "明显抽奖号").length, 2);
});

test("post-draw notices describe the tool without claiming authorship", async () => {
  const source = await read("./RaffleApp.tsx");
  assert.match(source, /生成抽奖公示/);
  assert.match(source, /复制微博公示文案/);
  assert.match(source, /下载公示图片/);
  assert.match(source, /去重导入账号/);
  assert.match(source, /抽取记录/);
  assert.match(source, /Asia\/Shanghai/);
  assert.doesNotMatch(source, /我自己制作/);
});
