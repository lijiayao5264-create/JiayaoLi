const HEADER_ALIASES = {
  name: ["账号名", "用户名", "昵称", "账号", "name", "user", "username"],
  url: ["主页链接", "主页", "链接", "url", "link", "profile"],
  content: ["主页文字", "简介", "近期微博", "内容", "证据", "备注", "bio", "content", "text", "notes"],
};

function clean(value) {
  return String(value ?? "").replace(/^\ufeff/, "").trim();
}

function parseDelimitedLine(line, delimiter) {
  const cells = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    if (character === '"') {
      if (quoted && line[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (character === delimiter && !quoted) {
      cells.push(clean(cell));
      cell = "";
    } else {
      cell += character;
    }
  }
  cells.push(clean(cell));
  return cells;
}

function detectDelimiter(lines) {
  const sample = lines.slice(0, 5).join("\n");
  if (sample.includes("\t")) return "\t";
  const commaCount = (sample.match(/,/g) ?? []).length;
  const semicolonCount = (sample.match(/;/g) ?? []).length;
  if (semicolonCount > commaCount) return ";";
  return commaCount ? "," : null;
}

function headerKey(value) {
  const key = clean(value).toLocaleLowerCase();
  return Object.entries(HEADER_ALIASES).find(([, aliases]) => aliases.includes(key))?.[0] ?? null;
}

function parseLooseLine(line) {
  const urlMatch = line.match(/https?:\/\/[^\s，,]+/i);
  if (!urlMatch) return [clean(line), "", ""];
  const url = urlMatch[0];
  const before = clean(line.slice(0, urlMatch.index)).replace(/[，,|｜]+$/, "").trim();
  const after = clean(line.slice((urlMatch.index ?? 0) + url.length)).replace(/^[，,|｜]+/, "").trim();
  return [before || `用户 ${url.split("/").filter(Boolean).at(-1)}`, url, after];
}

function normalizeUrl(value) {
  const url = clean(value);
  if (!url) return "";
  try {
    const parsed = new URL(url.startsWith("//") ? `https:${url}` : url);
    return ["http:", "https:"].includes(parsed.protocol) ? parsed.href : "";
  } catch {
    return "";
  }
}

export function parseAccounts(source) {
  const lines = String(source ?? "").split(/\r?\n/).map(clean).filter(Boolean);
  if (!lines.length) return { accounts: [], warnings: [] };

  const delimiter = detectDelimiter(lines);
  const rows = lines.map((line) => delimiter ? parseDelimitedLine(line, delimiter) : parseLooseLine(line));
  const possibleHeader = rows[0].map(headerKey);
  const hasHeader = possibleHeader.some(Boolean);
  const indexes = hasHeader
    ? {
        name: possibleHeader.indexOf("name"),
        url: possibleHeader.indexOf("url"),
        content: possibleHeader.indexOf("content"),
      }
    : { name: 0, url: 1, content: 2 };

  const warnings = [];
  const seen = new Set();
  const accounts = [];
  for (const [rowIndex, row] of rows.slice(hasHeader ? 1 : 0).entries()) {
    const name = clean(indexes.name >= 0 ? row[indexes.name] : row[0]);
    const url = normalizeUrl(indexes.url >= 0 ? row[indexes.url] : "");
    const contentParts = indexes.content >= 0 ? row.slice(indexes.content) : row.slice(2);
    const content = clean(contentParts.filter(Boolean).join(" · "));
    if (!name && !url) {
      warnings.push(`第 ${rowIndex + (hasHeader ? 2 : 1)} 行缺少账号名和链接，已跳过`);
      continue;
    }
    const finalName = name || `未命名账号 ${accounts.length + 1}`;
    const key = (url || finalName).toLocaleLowerCase().replace(/\/$/, "");
    if (seen.has(key)) {
      warnings.push(`已合并重复账号：${finalName}`);
      continue;
    }
    seen.add(key);
    accounts.push({
      id: `account-${accounts.length + 1}-${Math.random().toString(36).slice(2, 8)}`,
      name: finalName,
      url,
      content,
      manualClassification: "",
    });
  }
  return { accounts, warnings };
}
