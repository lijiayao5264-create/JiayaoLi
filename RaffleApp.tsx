import { ChangeEvent, useMemo, useState } from "react";
import { analyzeAccount, DEFAULT_RULES, scoreExplanation } from "./scoring.mjs";
import { parseAccounts } from "./parser.mjs";

type Classification = "明显圈内" | "待复核" | "明显抽奖号";
type Phase = "import" | "review" | "draw";
type Filter = "全部" | Classification;

type Rules = {
  circleThreshold: number;
  riskThreshold: number;
  customCircle: string;
  customRisk: string;
};

type Account = {
  id: string;
  name: string;
  url: string;
  content: string;
  manualClassification: Classification | "";
  riskScore: number;
  circleScore: number;
  riskEvidence: string[];
  circleEvidence: string[];
  autoClassification: Classification;
};

type DrawRecord = {
  attempt: number;
  drawnAt: Date;
  poolSize: number;
  includedReview: boolean;
};

const SAMPLE_DATA = `账号名\t主页链接\t主页文字
碎冰蓝汽水\thttps://weibo.com/u/demo001\t昨晚地偶 LIVE 返图，拍立得好看，下周继续出勤
呱呱现场记录\thttps://weibo.com/u/demo002\t对番 repo：特典会排了好久，最后切了一张 cheki
白昼放送部\thttps://weibo.com/u/demo003\tLIVEHOUSE 公演歌单 / 饭拍返图 / 本月现场汇总
苹果硬糖\thttps://weibo.com/u/demo004\t偶尔看舞台，也会转一些福利，最近去了一次现地
晚风收藏夹\thttps://weibo.com/u/demo005\t今天下雨，在家看电影
好运锦鲤天天来\thttps://weibo.com/u/demo006\t转发抽奖 接好运 求中！开奖记得踢我
抽奖小助手\thttps://weibo.com/u/demo007\t抽奖专用号，转发关注，中奖记录，互抽请私信
桃子许愿中\thttps://weibo.com/u/demo008\t福利抽奖，许愿中奖；偶尔也看 LIVE
胶片温度\thttps://weibo.com/u/demo009\t生写整理，周年场返图，主推今天也很闪亮`;

declare const COLLECTOR_SOURCE: string;
const HELPER_SCRIPT_URL = "data:text/javascript;charset=utf-8," + encodeURIComponent(COLLECTOR_SOURCE);

const explanation = scoreExplanation();

function finalClass(account: Account): Classification {
  return account.manualClassification || account.autoClassification;
}

function quoteCsv(value: unknown) {
  return `"${String(value ?? "").replaceAll('"', '""')}"`;
}

function downloadText(filename: string, content: string, type = "text/csv;charset=utf-8") {
  const blob = new Blob(["\ufeff", content], { type });
  const anchor = document.createElement("a");
  anchor.href = URL.createObjectURL(blob);
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(anchor.href);
}

function secureShuffle<T>(items: T[]) {
  const shuffled = [...items];
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const buffer = new Uint32Array(1);
    const range = index + 1;
    const limit = 2 ** 32 - ((2 ** 32) % range);
    do window.crypto.getRandomValues(buffer); while (buffer[0] >= limit);
    const pick = buffer[0] % range;
    [shuffled[index], shuffled[pick]] = [shuffled[pick], shuffled[index]];
  }
  return shuffled;
}

function formatBeijingTime(date: Date) {
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(date).replaceAll("/", "-");
}

function wrapCanvasText(context: CanvasRenderingContext2D, text: string, x: number, y: number, maxWidth: number, lineHeight: number) {
  let line = "";
  let cursorY = y;
  for (const character of text) {
    const next = line + character;
    if (context.measureText(next).width > maxWidth && line) {
      context.fillText(line, x, cursorY);
      line = character;
      cursorY += lineHeight;
    } else {
      line = next;
    }
  }
  if (line) context.fillText(line, x, cursorY);
  return cursorY + lineHeight;
}

export default function RaffleApp() {
  const [phase, setPhase] = useState<Phase>("import");
  const [source, setSource] = useState("");
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [filter, setFilter] = useState<Filter>("全部");
  const [search, setSearch] = useState("");
  const [rules, setRules] = useState<Rules>({ ...DEFAULT_RULES });
  const [draftRules, setDraftRules] = useState<Rules>({ ...DEFAULT_RULES });
  const [rulesOpen, setRulesOpen] = useState(false);
  const [helperOpen, setHelperOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [includeReview, setIncludeReview] = useState(false);
  const [winnerCount, setWinnerCount] = useState(1);
  const [winners, setWinners] = useState<Account[]>([]);
  const [drawing, setDrawing] = useState(false);
  const [drawRecord, setDrawRecord] = useState<DrawRecord | null>(null);
  const [activityName, setActivityName] = useState("本次微博转发抽奖");
  const [originalReposts, setOriginalReposts] = useState("");
  const [originalPostUrl, setOriginalPostUrl] = useState("");
  const [noticeOpen, setNoticeOpen] = useState(false);
  const [noticeCopied, setNoticeCopied] = useState(false);
  const [error, setError] = useState("");

  const counts = useMemo(() => {
    const result = { 全部: accounts.length, 明显圈内: 0, 待复核: 0, 明显抽奖号: 0 };
    accounts.forEach((account) => { result[finalClass(account)] += 1; });
    return result;
  }, [accounts]);

  const visibleAccounts = useMemo(() => accounts.filter((account) => {
    const matchesClass = filter === "全部" || finalClass(account) === filter;
    const haystack = `${account.name} ${account.content} ${account.riskEvidence.join(" ")} ${account.circleEvidence.join(" ")}`.toLocaleLowerCase();
    return matchesClass && haystack.includes(search.trim().toLocaleLowerCase());
  }), [accounts, filter, search]);

  const eligible = useMemo(() => accounts.filter((account) => {
    const kind = finalClass(account);
    return kind === "明显圈内" || (includeReview && kind === "待复核");
  }), [accounts, includeReview]);

  const noticeText = useMemo(() => {
    if (!drawRecord || !winners.length) return "";
    const repostSummary = originalReposts.trim()
      ? `原博页面显示 ${originalReposts.trim()} 次转发；从抽取时公开可见的转发列表中采集，并按微博主页去重后，共导入 ${accounts.length} 个唯一账号。`
      : `从抽取时公开可见的转发列表中采集，并按微博主页去重后，共导入 ${accounts.length} 个唯一账号。`;
    const reviewRule = drawRecord.includedReview ? "本次将待复核账号一并纳入" : "本次未将待复核账号纳入";
    const attemptNote = drawRecord.attempt === 1 ? "第 1 次抽取，无重抽" : `第 ${drawRecord.attempt} 次抽取`;
    return [
      `【${activityName.trim() || "微博转发抽奖"}｜抽奖过程公示】`,
      "",
      "本次使用「圈内签」完成名单筛选和随机抽取。",
      repostSummary,
      `筛选结果：明显圈内 ${counts.明显圈内} 人、待复核 ${counts.待复核} 人、明显抽奖号 ${counts.明显抽奖号} 人。${reviewRule}，最终候选池共 ${drawRecord.poolSize} 人。`,
      "",
      `抽取时间：${formatBeijingTime(drawRecord.drawnAt)}（北京时间）`,
      "抽取方式：使用浏览器加密随机数打乱候选池；同一轮中，同一账号最多出现一次。",
      `抽取记录：${attemptNote}`,
      `中奖者：${winners.map((winner) => `@${winner.name}`).join("、")}`,
      originalPostUrl.trim() ? `原博链接：${originalPostUrl.trim()}` : "",
      "",
      originalReposts.trim()
        ? `说明：${originalReposts.trim()} 是微博显示的转发次数，${accounts.length} 是工具采集并去重后的唯一账号数，两者统计口径不同。删除、不可见或受限制的内容可能不会出现在公开列表中。`
        : "说明：导入人数是工具从公开可见列表中采集并去重后的唯一账号数；删除、不可见或受限制的内容可能不会出现在公开列表中。",
    ].filter((line, index, lines) => line || (index > 0 && lines[index - 1])).join("\n");
  }, [accounts.length, activityName, counts, drawRecord, originalPostUrl, originalReposts, winners]);

  function runAnalysis(raw = source, nextRules = rules) {
    const parsed = parseAccounts(raw);
    if (!parsed.accounts.length) {
      setError("没有识别到账号。请检查每行是否至少有账号名或主页链接。");
      return;
    }
    const oldManual = new Map(accounts.map((account) => [account.url || account.name, account.manualClassification]));
    const scored = parsed.accounts.map((account) => {
      const result = analyzeAccount(account, nextRules) as Account;
      const manualClassification = (oldManual.get(account.url || account.name) || "") as Classification | "";
      return { ...result, manualClassification };
    });
    setAccounts(scored);
    setWarnings(parsed.warnings);
    setError("");
    setFilter("全部");
    setWinners([]);
    setDrawRecord(null);
    setNoticeOpen(false);
    setPhase("review");
  }

  function loadSample() {
    setSource(SAMPLE_DATA);
    runAnalysis(SAMPLE_DATA, rules);
  }

  async function readFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setSource(text);
    setError("");
  }

  function changeClassification(id: string, value: Classification | "") {
    setAccounts((current) => current.map((account) => account.id === id
      ? { ...account, manualClassification: value }
      : account));
    setWinners([]);
    setDrawRecord(null);
    setNoticeOpen(false);
  }

  function applyRules() {
    setRules(draftRules);
    setAccounts((current) => current.map((account) => {
      const rescored = analyzeAccount(account, draftRules) as Account;
      return { ...rescored, manualClassification: account.manualClassification };
    }));
    setRulesOpen(false);
    setWinners([]);
    setDrawRecord(null);
    setNoticeOpen(false);
  }

  function exportResults() {
    const header = ["账号名", "主页链接", "抽奖号风险分", "圈内相关分", "命中的关键词/证据", "最终分类", "人工修改", "原始主页文字"];
    const rows = accounts.map((account) => [
      account.name,
      account.url,
      account.riskScore,
      account.circleScore,
      [...account.riskEvidence, ...account.circleEvidence].join("；") || "无明显关键词",
      finalClass(account),
      account.manualClassification ? "是" : "否",
      account.content,
    ]);
    downloadText(`圈内签-筛选结果-${new Date().toISOString().slice(0, 10)}.csv`, [header, ...rows].map((row) => row.map(quoteCsv).join(",")).join("\n"));
  }

  function exportDrawPool() {
    const rows = eligible.map((account, index) => [index + 1, account.name, account.url, finalClass(account)]);
    downloadText("圈内签-抽奖池.csv", [["编号", "账号名", "主页链接", "分类"], ...rows].map((row) => row.map(quoteCsv).join(",")).join("\n"));
  }

  function draw() {
    if (!eligible.length) return;
    const amount = Math.min(Math.max(1, winnerCount), eligible.length);
    setDrawing(true);
    setWinners([]);
    setNoticeOpen(false);
    window.setTimeout(() => {
      setWinners(secureShuffle(eligible).slice(0, amount));
      setDrawRecord((current) => ({
        attempt: (current?.attempt || 0) + 1,
        drawnAt: new Date(),
        poolSize: eligible.length,
        includedReview: includeReview,
      }));
      setDrawing(false);
    }, 850);
  }

  async function copyNotice() {
    if (!noticeText) return;
    try {
      await navigator.clipboard.writeText(noticeText);
      setNoticeCopied(true);
      window.setTimeout(() => setNoticeCopied(false), 1800);
    } catch {
      window.alert("自动复制失败，请在公示文字区域中手动选择并复制。");
    }
  }

  function downloadNoticeImage() {
    if (!drawRecord || !winners.length) return;
    const canvas = document.createElement("canvas");
    canvas.width = 1200;
    canvas.height = Math.max(1420, 1310 + winners.length * 58);
    const context = canvas.getContext("2d");
    if (!context) return;

    context.fillStyle = "#f4f1e9";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "#15251f";
    context.fillRect(56, 56, 1088, canvas.height - 112);
    context.fillStyle = "#c8f36a";
    context.fillRect(56, 56, 18, canvas.height - 112);

    context.fillStyle = "#c8f36a";
    context.font = '700 26px "PingFang SC", "Microsoft YaHei", sans-serif';
    context.fillText("圈内签  ·  RAFFLE RECORD", 112, 130);
    context.fillStyle = "#fffdf7";
    context.font = '700 58px "Songti SC", "PingFang SC", serif';
    let cursorY = wrapCanvasText(context, activityName.trim() || "微博转发抽奖", 112, 220, 910, 72);
    context.fillStyle = "#aebdb7";
    context.font = '500 25px "PingFang SC", sans-serif';
    context.fillText("抽奖过程公示", 112, cursorY + 10);
    cursorY += 86;

    const metrics = [
      [originalReposts.trim() || "—", "原博转发次数"],
      [String(accounts.length), "去重导入账号"],
      [String(drawRecord.poolSize), "最终候选池"],
      [String(winners.length), "本次中奖人数"],
    ];
    metrics.forEach(([value, label], index) => {
      const x = 112 + index * 245;
      context.fillStyle = "#22382f";
      context.fillRect(x, cursorY, 220, 145);
      context.fillStyle = "#c8f36a";
      context.font = '700 49px Georgia, "Songti SC", serif';
      context.fillText(value, x + 20, cursorY + 62);
      context.fillStyle = "#aebdb7";
      context.font = '500 19px "PingFang SC", sans-serif';
      context.fillText(label, x + 20, cursorY + 106);
    });
    cursorY += 205;

    context.fillStyle = "#c8f36a";
    context.font = '700 22px "PingFang SC", sans-serif';
    context.fillText("筛选过程", 112, cursorY);
    context.fillStyle = "#fffdf7";
    context.font = '500 25px "PingFang SC", sans-serif';
    cursorY += 53;
    const processLines = [
      `01  公开列表采集并按主页去重：${accounts.length} 个账号`,
      `02  人工复核：圈内 ${counts.明显圈内} · 待复核 ${counts.待复核} · 抽奖号 ${counts.明显抽奖号}`,
      `03  ${drawRecord.includedReview ? "纳入" : "不纳入"}待复核账号，锁定候选池：${drawRecord.poolSize} 人`,
      `04  浏览器加密随机抽取：第 ${drawRecord.attempt} 次`,
    ];
    processLines.forEach((line) => {
      context.fillText(line, 112, cursorY);
      cursorY += 54;
    });
    cursorY += 38;

    context.fillStyle = "#c8f36a";
    context.font = '700 22px "PingFang SC", sans-serif';
    context.fillText("抽取结果", 112, cursorY);
    cursorY += 64;
    context.fillStyle = "#fffdf7";
    context.font = '700 42px "Songti SC", "PingFang SC", serif';
    winners.forEach((winner) => {
      cursorY = wrapCanvasText(context, `@${winner.name}`, 112, cursorY, 920, 58);
    });
    cursorY += 32;
    context.fillStyle = "#aebdb7";
    context.font = '500 21px "PingFang SC", sans-serif';
    context.fillText(`${formatBeijingTime(drawRecord.drawnAt)}（北京时间）`, 112, cursorY);
    context.fillText("同一轮中，同一账号最多出现一次", 112, cursorY + 42);
    context.fillStyle = "#aebdb7";
    context.font = '500 17px "PingFang SC", sans-serif';
    context.fillText("注：转发次数与去重账号数统计口径不同；公开列表中不可见的内容未计入。", 112, canvas.height - 128);
    context.fillStyle = "#c8f36a";
    context.font = '700 19px ui-monospace, monospace';
    context.fillText("由「圈内签」在当前浏览器本地生成", 112, canvas.height - 88);

    const anchor = document.createElement("a");
    anchor.href = canvas.toDataURL("image/png");
    anchor.download = `圈内签-抽奖公示-${new Date().toISOString().slice(0, 10)}.png`;
    anchor.click();
  }

  async function copyHelper() {
    try {
      await navigator.clipboard.writeText(COLLECTOR_SOURCE);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      window.alert("助手代码复制失败，请点击左侧按钮下载后再打开复制。");
    }
  }

  function resetAll() {
    setSource("");
    setAccounts([]);
    setWarnings([]);
    setWinners([]);
    setDrawRecord(null);
    setNoticeOpen(false);
    setError("");
    setPhase("import");
  }

  return (
    <main className={`app-shell phase-${phase}`}>
      <div className="privacy-bar"><span className="pulse" />数据只在当前浏览器内存中处理；刷新或关闭页面即清除</div>

      <header className="site-header">
        <button className="brand-block brand-button" type="button" onClick={() => setPhase("import")} aria-label="返回导入页">
          <span className="brand-mark">圈</span>
          <span><span className="eyebrow">WEIBO RAFFLE FILTER</span><b className="brand-name">圈内签</b></span>
        </button>
        <nav aria-label="处理进度">
          <button className={`step ${phase === "import" ? "active" : ""}`} type="button" onClick={() => setPhase("import")}><b>01</b> 导入</button>
          <button className={`step ${phase === "review" ? "active" : ""}`} type="button" disabled={!accounts.length} onClick={() => setPhase("review")}><b>02</b> 筛选</button>
          <button className={`step ${phase === "draw" ? "active" : ""}`} type="button" disabled={!accounts.length} onClick={() => setPhase("draw")}><b>03</b> 抽奖</button>
        </nav>
        {accounts.length > 0 && <button className="quiet-button" type="button" onClick={resetAll}>清空名单</button>}
      </header>

      {phase === "import" && (
        <>
          <section className="hero">
            <div>
              <p className="kicker">微博转发抽奖 · 名单整理与复核</p>
              <h1 className="hero-title">先让规则做粗筛，<br />最后一票留给你。</h1>
            </div>
            <p className="hero-copy">粘贴或导入转发名单。工具会根据昵称、简介与近期微博摘要，标出抽奖号风险和地偶圈相关证据；没有把握的账号会留在“待复核”，不会被草率排除。</p>
          </section>

          <section className="workspace-grid">
            <article className="panel import-panel">
              <div className="panel-heading">
                <div><p className="section-index">01 / 名单输入</p><h2>导入转发用户</h2></div>
                <button className="text-button" type="button" onClick={() => setSource(SAMPLE_DATA)}>填入格式示例</button>
              </div>
              <label className="paste-zone">
                <span>把名单粘贴在这里</span>
                <small>每行一个账号；建议使用“账号名 + 主页链接 + 主页文字”，用 Tab 或逗号分隔。也可只填账号名。</small>
                <textarea value={source} onChange={(event) => setSource(event.target.value)} placeholder={'账号名\t主页链接\t主页文字\n碎冰蓝汽水\thttps://weibo.com/u/123\t昨晚 LIVE 返图，拍立得好看'} />
              </label>
              {error && <p className="error-message" role="alert">{error}</p>}
              <div className="import-actions">
                <div className="left-actions">
                  <label className="secondary-button">选择 CSV / TSV / TXT<input type="file" accept=".csv,.tsv,.txt,text/plain,text/csv" onChange={readFile} /></label>
                  <button className="sample-button" type="button" onClick={loadSample}>直接体验示例</button>
                </div>
                <button className="primary-button" type="button" disabled={!source.trim()} onClick={() => runAnalysis()}>
                  开始分析 <span>→</span>
                </button>
              </div>
            </article>

            <aside className="panel guide-panel">
              <p className="section-index">安全获取名单</p>
              <h2>不碰登录与验证码</h2>
              <ol>
                <li><span>1</span><p><strong>正常打开转发列表</strong><br />使用你自己已登录的浏览器。</p></li>
                <li><span>2</span><p><strong>手动加载需要的用户</strong><br />按正常节奏滚动，不自动翻页。</p></li>
                <li><span>3</span><p><strong>复制列表到这里</strong><br />之后的评分都在本地完成。</p></li>
              </ol>
              <button className="helper-button" type="button" onClick={() => setHelperOpen(true)}>获取页面导出助手</button>
            </aside>
          </section>

          <section className="principles-section">
            <div><span>01</span><h3>只做辅助判断</h3><p>关键词分数不是对真人身份的定论。</p></div>
            <div><span>02</span><h3>保留模糊账号</h3><p>证据不足或信号冲突，一律进入待复核。</p></div>
            <div><span>03</span><h3>规则可以修改</h3><p>把团名、成员名或圈内用词加入自定义词库。</p></div>
          </section>
          <footer className="author-credit">
            圈内签 · 由 <a href="https://github.com/lijiayao5264-create" target="_blank" rel="noreferrer">@lijiayao5264-create</a> 创作
            <a href="https://github.com/lijiayao5264-create/JiayaoLi" target="_blank" rel="noreferrer">查看源码 ↗</a>
          </footer>
        </>
      )}

      {phase === "review" && (
        <section className="dashboard page-width">
          <div className="page-heading">
            <div><p className="kicker">02 / 筛选与复核</p><h1>这批账号，先看哪里。</h1><p>自动评分已经完成。逐条修改会覆盖自动分类，但原始分数和证据仍会保留。</p></div>
            <div className="heading-actions">
              <button className="secondary-button" type="button" onClick={() => { setDraftRules(rules); setRulesOpen(true); }}>规则设置</button>
              <button className="primary-button compact" type="button" onClick={() => setPhase("draw")}>进入抽奖 <span>→</span></button>
            </div>
          </div>

          <div className="summary-grid">
            <button type="button" className={`summary-card all ${filter === "全部" ? "selected" : ""}`} onClick={() => setFilter("全部")}><span>全部账号</span><strong>{counts.全部}</strong><small>已去重</small></button>
            <button type="button" className={`summary-card circle-card ${filter === "明显圈内" ? "selected" : ""}`} onClick={() => setFilter("明显圈内")}><span>明显圈内</span><strong>{counts.明显圈内}</strong><small>默认进入抽奖池</small></button>
            <button type="button" className={`summary-card review-card ${filter === "待复核" ? "selected" : ""}`} onClick={() => setFilter("待复核")}><span>待复核</span><strong>{counts.待复核}</strong><small>建议人工点开主页</small></button>
            <button type="button" className={`summary-card risk-card ${filter === "明显抽奖号" ? "selected" : ""}`} onClick={() => setFilter("明显抽奖号")}><span>明显抽奖号</span><strong>{counts.明显抽奖号}</strong><small>默认排除</small></button>
          </div>

          {warnings.length > 0 && <details className="warning-box"><summary>导入时有 {warnings.length} 条提示</summary><ul>{warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul></details>}

          <div className="results-toolbar">
            <div className="filter-tabs" role="group" aria-label="分类筛选">
              {(["全部", "明显圈内", "待复核", "明显抽奖号"] as Filter[]).map((item) => <button type="button" key={item} className={filter === item ? "active" : ""} onClick={() => setFilter(item)}>{item} <span>{counts[item]}</span></button>)}
            </div>
            <div className="toolbar-right">
              <label className="search-field"><span>搜索</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="账号或证据关键词" /></label>
              <button className="secondary-button" type="button" onClick={exportResults}>导出 CSV</button>
            </div>
          </div>

          <div className="results-table" role="table" aria-label="账号筛选结果">
            <div className="result-row result-head" role="row"><span>账号与主页文字</span><span>证据</span><span>抽奖风险</span><span>圈内相关</span><span>最终分类</span></div>
            {visibleAccounts.map((account) => {
              const classification = finalClass(account);
              const evidence = [...account.circleEvidence, ...account.riskEvidence];
              return (
                <div className="result-row" role="row" key={account.id}>
                  <div className="account-cell">
                    {account.url ? <a href={account.url} target="_blank" rel="noreferrer">@{account.name} <span>↗</span></a> : <strong>@{account.name}</strong>}
                    <p title={account.content}>{account.content || "没有附带主页文字，建议人工复核"}</p>
                  </div>
                  <div className="evidence-list">
                    {evidence.length ? evidence.slice(0, 4).map((item) => <span key={item} className={item.startsWith("抽奖") || item.includes("风险") || item.includes("重复") || item.includes("昵称") ? "risk-evidence" : "circle-evidence"}>{item}</span>) : <span className="neutral-evidence">无明显关键词</span>}
                    {evidence.length > 4 && <span className="neutral-evidence">+{evidence.length - 4} 条</span>}
                  </div>
                  <Score value={account.riskScore} tone="risk" />
                  <Score value={account.circleScore} tone="circle" />
                  <div className="classification-cell">
                    <select aria-label={`修改 ${account.name} 的最终分类`} value={account.manualClassification || account.autoClassification} onChange={(event) => changeClassification(account.id, event.target.value as Classification)} className={`class-select ${classification}`}>
                      <option>明显圈内</option><option>待复核</option><option>明显抽奖号</option>
                    </select>
                    {account.manualClassification && <button type="button" onClick={() => changeClassification(account.id, "")}>恢复自动</button>}
                  </div>
                </div>
              );
            })}
            {!visibleAccounts.length && <div className="empty-state">当前筛选下没有账号。</div>}
          </div>
        </section>
      )}

      {phase === "draw" && (
        <section className="draw-page page-width">
          <div className="page-heading draw-heading">
            <div><p className="kicker">03 / 随机抽奖</p><h1>候选池确认后，再按下抽签。</h1><p>默认只含“明显圈内”。你可以选择把“待复核”一起纳入；明显抽奖号始终排除。</p></div>
            <button className="secondary-button" type="button" onClick={() => setPhase("review")}>← 返回复核</button>
          </div>

          <div className="draw-grid">
            <article className="pool-panel panel">
              <div className="panel-heading"><div><p className="section-index">候选池</p><h2>{eligible.length} 个账号可参与</h2></div><button className="text-button" type="button" onClick={exportDrawPool} disabled={!eligible.length}>导出名单</button></div>
              <label className="toggle-row" htmlFor="include-review"><span><strong>纳入待复核账号</strong><small>会额外加入 {counts.待复核} 个账号</small></span><input id="include-review" aria-label="纳入待复核账号" type="checkbox" checked={includeReview} onChange={(event) => { setIncludeReview(event.target.checked); setWinners([]); setDrawRecord(null); setNoticeOpen(false); }} /></label>
              <div className="pool-preview">
                {eligible.slice(0, 10).map((account, index) => <span key={account.id}><b>{String(index + 1).padStart(2, "0")}</b>@{account.name}</span>)}
                {eligible.length > 10 && <span className="pool-more">还有 {eligible.length - 10} 个账号</span>}
                {!eligible.length && <p>候选池为空。请返回复核，把至少一个账号设为“明显圈内”。</p>}
              </div>
            </article>

            <article className="draw-machine">
              <div className="ticket-top"><span>圈内签</span><b>FAIR DRAW</b></div>
              <div className={`winner-stage ${drawing ? "drawing" : ""}`}>
                {drawing && <><div className="draw-orbit">抽</div><p>正在打乱候选池…</p></>}
                {!drawing && winners.length === 0 && <><span className="draw-number">{String(eligible.length).padStart(2, "0")}</span><p>候选账号已就位</p></>}
                {!drawing && winners.length > 0 && <div className="winner-list"><small>恭喜抽中</small>{winners.map((winner) => winner.url ? <a key={winner.id} href={winner.url} target="_blank" rel="noreferrer">@{winner.name} ↗</a> : <strong key={winner.id}>@{winner.name}</strong>)}</div>}
              </div>
              <div className="draw-controls">
                <label>抽取人数<input type="number" min="1" max={Math.max(1, eligible.length)} value={winnerCount} onChange={(event) => setWinnerCount(Math.max(1, Number(event.target.value) || 1))} /></label>
                <button type="button" disabled={!eligible.length || drawing} onClick={draw}>{winners.length ? "重新抽取" : "开始抽签"}</button>
              </div>
              <p className="random-note">使用浏览器的加密随机数打乱候选池；每轮同一账号最多出现一次。</p>
              {!drawing && winners.length > 0 && <button className="notice-trigger" type="button" onClick={() => setNoticeOpen(true)}>生成抽奖公示 <span>→</span></button>}
            </article>
          </div>

          {noticeOpen && drawRecord && winners.length > 0 && (
            <section className="notice-builder" aria-labelledby="notice-title">
              <div className="notice-heading">
                <div><p className="section-index">04 / 过程公示</p><h2 id="notice-title">把这次筛选和抽取说清楚。</h2><p>人数、筛选结果、抽取时间和中奖者已经自动填好。补充活动名称与原博信息后即可发布。</p></div>
                <span className="notice-stamp">已生成</span>
              </div>
              <div className="notice-grid">
                <div className="notice-fields">
                  <label><span>活动名称</span><input value={activityName} onChange={(event) => setActivityName(event.target.value)} /></label>
                  <label><span>原博显示的转发次数</span><small>填写原博的转发次数，同一账号可能转发多次</small><input inputMode="numeric" value={originalReposts} onChange={(event) => setOriginalReposts(event.target.value.replace(/[^0-9]/g, ""))} placeholder="例如 330" /></label>
                  <label><span>原博链接（选填）</span><input value={originalPostUrl} onChange={(event) => setOriginalPostUrl(event.target.value)} placeholder="https://weibo.com/..." /></label>
                  <div className="notice-facts">
                    <span><b>{accounts.length}</b> 去重导入</span>
                    <span><b>{drawRecord.poolSize}</b> 候选账号</span>
                    <span><b>{accounts.length - drawRecord.poolSize}</b> 未进入候选池</span>
                    <span><b>{drawRecord.attempt}</b> 抽取次数</span>
                  </div>
                </div>
                <div className="notice-preview">
                  <div className="notice-preview-top"><span>微博公示文案</span><b>{formatBeijingTime(drawRecord.drawnAt)} 北京时间</b></div>
                  <pre>{noticeText}</pre>
                </div>
              </div>
              <div className="notice-actions">
                <button className="secondary-button" type="button" onClick={downloadNoticeImage}>下载公示图片</button>
                <button className="primary-button compact" type="button" onClick={copyNotice}>{noticeCopied ? "公示文案已复制" : "复制微博公示文案"} <span>→</span></button>
              </div>
            </section>
          )}
        </section>
      )}

      {rulesOpen && (
        <div className="modal-backdrop">
          <button className="modal-dismiss" type="button" aria-label="关闭评分设置" onClick={() => setRulesOpen(false)} />
          <section className="modal rule-modal" role="dialog" aria-modal="true" aria-labelledby="rules-title">
            <div className="modal-heading"><div><p className="section-index">评分设置</p><h2 id="rules-title">把你的圈内经验加进来</h2></div><button type="button" aria-label="关闭" onClick={() => setRulesOpen(false)}>×</button></div>
            <p className="modal-copy">自动分数只用于排序和初筛。自定义团名、成员名、活动名会显著提高圈内分；自定义风险词会提高抽奖号风险分。</p>
            <div className="rule-fields">
              <label><span>自定义圈内关键词</span><small>用逗号分隔，例如团名、成员名、活动名</small><input value={draftRules.customCircle} onChange={(event) => setDraftRules({ ...draftRules, customCircle: event.target.value })} placeholder="星光团, 夏日对番" /></label>
              <label><span>自定义抽奖号关键词</span><small>用逗号分隔</small><input value={draftRules.customRisk} onChange={(event) => setDraftRules({ ...draftRules, customRisk: event.target.value })} placeholder="互助抽奖, 专业羊毛" /></label>
              <div className="threshold-grid">
                <label><span>明显圈内门槛</span><input type="number" min="20" max="90" value={draftRules.circleThreshold} onChange={(event) => setDraftRules({ ...draftRules, circleThreshold: Number(event.target.value) })} /></label>
                <label><span>明显抽奖号门槛</span><input type="number" min="20" max="90" value={draftRules.riskThreshold} onChange={(event) => setDraftRules({ ...draftRules, riskThreshold: Number(event.target.value) })} /></label>
              </div>
            </div>
            <details className="keyword-details"><summary>查看内置关键词</summary><p><strong>抽奖号：</strong>{explanation.risk.join("、")}</p>{Object.entries(explanation.circle).map(([group, terms]) => <p key={group}><strong>{group}：</strong>{(terms as string[]).join("、")}</p>)}</details>
            <div className="modal-actions"><button className="secondary-button" type="button" onClick={() => { setDraftRules({ ...DEFAULT_RULES }); }}>恢复默认</button><button className="primary-button compact" type="button" onClick={applyRules}>重新评分 <span>→</span></button></div>
          </section>
        </div>
      )}

      {helperOpen && (
        <div className="modal-backdrop">
          <button className="modal-dismiss" type="button" aria-label="关闭页面导出助手" onClick={() => setHelperOpen(false)} />
          <section className="modal helper-modal" role="dialog" aria-modal="true" aria-labelledby="helper-title">
            <div className="modal-heading"><div><p className="section-index">累积采集模式</p><h2 id="helper-title">边手动滚动，边记住出现过的账号</h2></div><button type="button" aria-label="关闭" onClick={() => setHelperOpen(false)}>×</button></div>
            <div className="helper-steps"><p><b>1</b>刷新微博转发列表并回到顶部，先不要向下滚动。</p><p><b>2</b>打开 Chrome Console，粘贴助手代码并运行；微博页面左下角会出现计数面板。</p><p><b>3</b>保持面板开启，手动慢慢滚到底。计数会持续累加，不会因旧账号离开屏幕而丢失。</p><p><b>4</b>数量稳定后，点击微博页面面板里的“复制结果”，再回到这里粘贴。</p></div>
            <div className="collector-callout"><strong>为什么要先启动再滚动？</strong><span>微博会移除已经滚出很远的列表项。助手只能累计启动以后在页面中出现过的账号。</span></div>
            <p className="helper-warning">助手不会自动滚动或发送额外请求。关闭或刷新微博页面会清空本次累计结果；请勿在别人提供的陌生页面运行代码。</p>
            <div className="modal-actions"><a className="secondary-button" href={HELPER_SCRIPT_URL} download="圈内签-微博累积采集助手.js">下载 .js</a><button className="primary-button compact" type="button" onClick={copyHelper}>{copied ? "已复制，去微博运行" : "复制累积采集代码"} <span>→</span></button></div>
          </section>
        </div>
      )}
    </main>
  );
}

function Score({ value, tone }: { value: number; tone: "risk" | "circle" }) {
  return (
    <div className={`score-block ${tone}`} aria-label={`${tone === "risk" ? "抽奖风险" : "圈内相关"} ${value} 分`}>
      <div><strong>{value}</strong><span>/100</span></div>
      <i><b style={{ width: `${value}%` }} /></i>
    </div>
  );
}
