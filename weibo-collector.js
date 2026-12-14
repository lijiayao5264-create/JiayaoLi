(() => {
  const STATE_KEY = "__quanNeiQianCollectorV2";
  const PANEL_ID = "quan-nei-qian-collector-panel";
  const existing = window[STATE_KEY];

  if (existing && typeof existing.resume === "function") {
    existing.resume();
    existing.scan();
    return;
  }

  const rows = new Map();
  const blockedNames = new Set([
    "首页", "热门", "消息", "我的", "我的主页", "视频", "发现", "关注", "微博",
    "个人主页", "我的关注", "我的粉丝", "我的收藏", "我的赞", "创作者中心",
  ]);
  let observer = null;
  let paused = false;
  let scheduled = false;

  const panel = document.createElement("section");
  panel.id = PANEL_ID;
  panel.setAttribute("aria-label", "圈内签累积采集助手");
  panel.style.cssText = [
    "position:fixed", "left:22px", "bottom:22px", "z-index:2147483647",
    "width:286px", "padding:16px", "border:1px solid #14251f",
    "border-radius:12px", "background:#fffdf7", "color:#14251f",
    "box-shadow:6px 6px 0 #c8f36a", "font-family:system-ui,-apple-system,sans-serif",
  ].join(";");
  panel.innerHTML = `
    <div style="display:flex;align-items:start;justify-content:space-between;gap:12px">
      <div>
        <div style="color:#1f6954;font-size:10px;font-weight:800;letter-spacing:.12em">圈内签 · 累积采集</div>
        <div style="margin-top:4px;font-size:18px;font-weight:850">已记录 <strong data-count style="font-size:26px">0</strong> 个</div>
      </div>
      <button data-close type="button" aria-label="关闭采集助手" style="width:28px;height:28px;border:1px solid #14251f;border-radius:50%;background:transparent;cursor:pointer">×</button>
    </div>
    <p data-status style="margin:12px 0;color:#68736d;font-size:11px;line-height:1.55">采集已开始。保持此面板开启，手动向下滚动转发列表。</p>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
      <button data-copy type="button" style="min-height:38px;border:1px solid #14251f;background:#14251f;color:white;font-weight:800;cursor:pointer">复制结果</button>
      <button data-pause type="button" style="min-height:38px;border:1px solid #14251f;background:#c8f36a;color:#14251f;font-weight:800;cursor:pointer">暂停采集</button>
    </div>
    <p style="margin:10px 0 0;color:#7c837f;font-size:9px;line-height:1.5">不会自动滚动，也不会向微博发送额外请求。数量长时间不再增加时，通常表示已到达当前列表底部。</p>
  `;
  document.body.appendChild(panel);

  const countNode = panel.querySelector("[data-count]");
  const statusNode = panel.querySelector("[data-status]");
  const copyButton = panel.querySelector("[data-copy]");
  const pauseButton = panel.querySelector("[data-pause]");
  const closeButton = panel.querySelector("[data-close]");

  function clean(value) {
    return String(value || "").replace(/[\t\r\n]+/g, " ").replace(/\s+/g, " ").trim();
  }

  function profileUrl(rawHref) {
    let url;
    try {
      url = new URL(rawHref, location.href);
    } catch {
      return "";
    }
    if (!/(^|\.)weibo\.(com|cn)$/.test(url.hostname)) return "";
    const uidMatch = url.pathname.match(/^\/u\/([^/]+)\/?$/);
    const numericMatch = url.pathname.match(/^\/(\d{5,})\/?$/);
    const uid = uidMatch?.[1] || numericMatch?.[1];
    if (!uid) return "";
    return `https://weibo.com/u/${uid}`;
  }

  function scan() {
    if (paused) return;
    document.querySelectorAll("a[href]").forEach((link) => {
      const name = clean(link.textContent);
      if (!name || name.length > 40 || blockedNames.has(name)) return;
      const url = profileUrl(link.getAttribute("href"));
      if (!url) return;

      const card = link.closest('article, [role="listitem"], li, .card-wrap, .wbpro-scroller-item');
      if (!card) return;
      const summary = clean(card.innerText).slice(0, 600);
      const namePosition = summary.indexOf(name);
      if (namePosition < 0 || namePosition > 80) return;

      const previous = rows.get(url);
      if (!previous || summary.length > previous[2].length || previous[0] === "我的主页") {
        rows.set(url, [name, url, summary]);
      }
    });
    countNode.textContent = String(rows.size);
  }

  function scheduleScan() {
    if (paused || scheduled) return;
    scheduled = true;
    window.setTimeout(() => {
      scheduled = false;
      scan();
    }, 260);
  }

  function startObserver() {
    observer?.disconnect();
    observer = new MutationObserver(scheduleScan);
    observer.observe(document.documentElement, { childList: true, subtree: true });
    window.addEventListener("scroll", scheduleScan, true);
  }

  function stopObserver() {
    observer?.disconnect();
    window.removeEventListener("scroll", scheduleScan, true);
  }

  function makeTsv() {
    const quote = (value) => `"${String(value).replace(/"/g, '""')}"`;
    const lines = ["账号名\t主页链接\t主页文字"];
    rows.forEach((row) => lines.push(row.map(quote).join("\t")));
    return lines.join("\n");
  }

  async function copyResults() {
    scan();
    const tsv = makeTsv();
    try {
      await navigator.clipboard.writeText(tsv);
    } catch {
      const field = document.createElement("textarea");
      field.value = tsv;
      field.style.cssText = "position:fixed;left:-9999px;top:0";
      document.body.appendChild(field);
      field.select();
      document.execCommand("copy");
      field.remove();
    }
    statusNode.textContent = `已复制 ${rows.size} 个账号。现在回到「圈内签」粘贴即可。`;
    copyButton.textContent = "已复制";
    window.setTimeout(() => { copyButton.textContent = "复制结果"; }, 1800);
  }

  function pause() {
    paused = true;
    stopObserver();
    pauseButton.textContent = "继续采集";
    statusNode.textContent = `已暂停，当前保留 ${rows.size} 个账号。`;
  }

  function resume() {
    paused = false;
    startObserver();
    scan();
    pauseButton.textContent = "暂停采集";
    statusNode.textContent = "采集中。请继续手动向下滚动转发列表。";
    panel.style.display = "block";
  }

  copyButton.addEventListener("click", copyResults);
  pauseButton.addEventListener("click", () => paused ? resume() : pause());
  closeButton.addEventListener("click", () => {
    stopObserver();
    panel.remove();
    delete window[STATE_KEY];
  });

  window[STATE_KEY] = { rows, scan, pause, resume, copy: copyResults };
  startObserver();
  scan();
})();
