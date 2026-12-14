import assert from "node:assert/strict";
import test from "node:test";
import { analyzeAccount, classifyScores, DEFAULT_RULES } from "./scoring.mjs";
import { parseAccounts } from "./parser.mjs";

test("scores strong underground-idol evidence as obvious circle", () => {
  const result = analyzeAccount({ name: "夜班汽水", content: "昨晚地偶 LIVE 出勤，拍立得和返图都整理好了" }, DEFAULT_RULES);
  assert.equal(result.autoClassification, "明显圈内");
  assert.ok(result.circleScore >= 45);
  assert.ok(result.circleEvidence.some((item) => item.includes("拍立得")));
});

test("scores repeated raffle language as obvious raffle account", () => {
  const result = analyzeAccount({ name: "锦鲤求中", content: "转发抽奖 接好运 转发抽奖 开奖后公布 中奖记录" }, DEFAULT_RULES);
  assert.equal(result.autoClassification, "明显抽奖号");
  assert.ok(result.riskScore >= 55);
});

test("keeps mixed or sparse evidence for review", () => {
  assert.equal(classifyScores(60, 65, DEFAULT_RULES), "待复核");
  const result = analyzeAccount({ name: "晚风收藏夹", content: "偶尔去看舞台" }, DEFAULT_RULES);
  assert.equal(result.autoClassification, "待复核");
});

test("parses headers, quoted CSV fields, and removes duplicates", () => {
  const source = [
    "账号名,主页链接,主页文字",
    '小蓝,https://weibo.com/u/demo1,"LIVE, 拍立得"',
    "小蓝重复,https://weibo.com/u/demo1,重复",
    "好运号,https://weibo.com/u/demo2,转发抽奖",
  ].join("\n");
  const result = parseAccounts(source);
  assert.equal(result.accounts.length, 2);
  assert.match(result.accounts[0].content, /拍立得/);
  assert.equal(result.warnings.length, 1);
});
