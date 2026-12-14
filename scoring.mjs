export const CLASSIFICATIONS = ["明显圈内", "待复核", "明显抽奖号"];

export const DEFAULT_RULES = {
  circleThreshold: 45,
  riskThreshold: 55,
  customCircle: "",
  customRisk: "",
};

const RISK_TERMS = [
  ["转发抽奖", 24], ["抽奖专用", 30], ["抽奖号", 30], ["羊毛号", 30],
  ["羊毛", 20], ["薅羊毛", 24], ["求中", 22], ["接好运", 20],
  ["互抽", 20], ["中奖记录", 22], ["锦鲤", 16], ["抽奖", 14],
  ["开奖", 13], ["必中", 14], ["欧皇", 9], ["好运", 8],
  ["福利", 7], ["许愿", 7], ["中奖", 8], ["转发关注", 12],
];

const CIRCLE_GROUPS = {
  场景: [
    ["地下偶像", 24], ["地偶", 22], ["livehouse", 16], ["live", 9],
    ["公演", 13], ["对番", 15], ["偶像现场", 16], ["周年场", 14],
  ],
  互动: [
    ["拍立得", 20], ["cheki", 20], ["特典会", 18], ["物贩", 16],
    ["双切", 14], ["单切", 14], ["切一张", 14], ["切照", 14],
  ],
  圈内用语: [
    ["推し", 18], ["主推", 14], ["mix", 12], ["打call", 12],
    ["出勤", 11], ["现地", 11], ["毕业场", 14], ["卒业", 14],
  ],
  内容: [
    ["返图", 16], ["生写", 15], ["repo", 11], ["饭拍", 13],
    ["应援", 10], ["站位", 7], ["歌单", 6], ["舞台", 5],
  ],
};

function clamp(value) {
  return Math.max(0, Math.min(100, Math.round(value)));
}

function normalized(value) {
  return String(value ?? "").toLocaleLowerCase().replace(/\s+/g, " ");
}

function splitCustom(value) {
  return String(value ?? "")
    .split(/[，,、;；\n]/)
    .map((item) => item.trim().toLocaleLowerCase())
    .filter(Boolean);
}

function keywordMatches(text, terms) {
  const matches = [];
  for (const [term, weight] of terms) {
    if (text.includes(term.toLocaleLowerCase())) matches.push({ term, weight });
  }
  return matches;
}

export function classifyScores(riskScore, circleScore, rules = DEFAULT_RULES) {
  if (riskScore >= rules.riskThreshold && circleScore < rules.circleThreshold) return "明显抽奖号";
  if (circleScore >= rules.circleThreshold && riskScore < rules.riskThreshold) return "明显圈内";
  return "待复核";
}

export function analyzeAccount(account, rules = DEFAULT_RULES) {
  const name = normalized(account.name);
  const body = normalized(account.content);
  const allText = `${name} ${body}`;

  const riskMatches = keywordMatches(allText, RISK_TERMS);
  let riskScore = riskMatches.reduce((sum, match) => sum + match.weight, 0);
  const riskEvidence = riskMatches.map((match) => `抽奖词「${match.term}」`);

  const raffleMentions = (body.match(/抽奖|开奖|求中|中奖|转发关注/g) ?? []).length;
  if (raffleMentions >= 3) {
    const bonus = Math.min(28, (raffleMentions - 2) * 7);
    riskScore += bonus;
    riskEvidence.push(`近期文字中抽奖行为词重复 ${raffleMentions} 次`);
  }
  if (/锦鲤|好运|求中|抽奖|羊毛/.test(name)) {
    riskScore += 12;
    riskEvidence.push("昵称含高风险信号");
  }

  const customRiskMatches = splitCustom(rules.customRisk).filter((term) => allText.includes(term));
  if (customRiskMatches.length) {
    riskScore += customRiskMatches.length * 18;
    riskEvidence.push(...customRiskMatches.map((term) => `自定义风险词「${term}」`));
  }

  let circleScore = 0;
  const circleEvidence = [];
  const hitGroups = [];
  for (const [group, terms] of Object.entries(CIRCLE_GROUPS)) {
    const matches = keywordMatches(allText, terms);
    if (!matches.length) continue;
    hitGroups.push(group);
    circleScore += matches.reduce((sum, match) => sum + match.weight, 0);
    circleEvidence.push(...matches.map((match) => `${group}「${match.term}」`));
  }
  if (hitGroups.length >= 2) {
    circleScore += 14;
    circleEvidence.push(`覆盖 ${hitGroups.length} 类圈内痕迹`);
  }

  const customCircleMatches = splitCustom(rules.customCircle).filter((term) => allText.includes(term));
  if (customCircleMatches.length) {
    circleScore += customCircleMatches.length * 22;
    circleEvidence.push(...customCircleMatches.map((term) => `自定义圈内词「${term}」`));
  }

  riskScore = clamp(riskScore);
  circleScore = clamp(circleScore);

  return {
    ...account,
    riskScore,
    circleScore,
    riskEvidence: [...new Set(riskEvidence)],
    circleEvidence: [...new Set(circleEvidence)],
    autoClassification: classifyScores(riskScore, circleScore, rules),
  };
}

export function scoreExplanation() {
  return {
    risk: RISK_TERMS.map(([term]) => term),
    circle: Object.fromEntries(
      Object.entries(CIRCLE_GROUPS).map(([group, terms]) => [group, terms.map(([term]) => term)]),
    ),
  };
}
