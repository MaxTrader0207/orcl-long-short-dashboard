// orcl-long-short-dashboard 準時觸發器：Cloudflare Cron Trigger → GitHub workflow_dispatch
// GitHub 自帶排程常延遲數小時甚至整天沒跑，所以由這裡當主要觸發來源（GitHub 排程保留作備援）。
//
// 需要的設定（Cloudflare Worker → Settings → Variables and Secrets）：
//   REPO          文字：MaxTrader0207/orcl-long-short-dashboard
//   GITHUB_TOKEN  密鑰：fine-grained token，只授權 orcl-long-short-dashboard 的 Actions: Read and write
//
// 只用 1 個 Cron Trigger（每小時第 7 分），由程式依 UTC 時間決定要不要觸發，
// 免費方案每個帳號只有 5 個 Cron Trigger，這樣最省。
// 打開這個 Worker 的網址會檢查 token 是否可用，並列出最近幾次執行（不會觸發任何執行）。

const WORKFLOW = "update.yml";

// 觸發時刻（UTC 小時）。週一=1 … 週六=6。
//   未平倉：紐約 09:30 開盤後 OCC 前一日資料才完整 → 15、17 點（冬令 10:07／12:07 ET，夏令 11:07／13:07 ET）
//   行情：美股收盤後 → 22 點（週一至五）、01 點備援（週二至六）
const SLOTS = [
  { hour: 15, days: [1, 2, 3, 4, 5], why: "未平倉" },
  { hour: 17, days: [1, 2, 3, 4, 5], why: "未平倉備援" },
  { hour: 22, days: [1, 2, 3, 4, 5], why: "收盤行情" },
  { hour: 1,  days: [2, 3, 4, 5, 6], why: "收盤行情備援" },
];

export function slotFor(date) {
  const h = date.getUTCHours(), d = date.getUTCDay();
  return SLOTS.find(s => s.hour === h && s.days.includes(d)) || null;
}

function gh(env, path, init = {}) {
  return fetch(`https://api.github.com/repos/${env.REPO}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${env.GITHUB_TOKEN}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "orcl-dashboard-trigger",
      ...(init.headers || {}),
    },
  });
}

async function dispatch(env, why) {
  const r = await gh(env, `/actions/workflows/${WORKFLOW}/dispatches`, { method: "POST", body: JSON.stringify({ ref: "main" }) });
  if (r.status !== 204) throw new Error(`觸發失敗（${why}）：${r.status} ${await r.text()}`);
  console.log(`已觸發 ${WORKFLOW}（${why}）`);
}

export default {
  async scheduled(controller, env, ctx) {
    const slot = slotFor(new Date(controller.scheduledTime));
    if (slot) ctx.waitUntil(dispatch(env, slot.why));
  },

  async fetch(request, env) {
    const html = (msg, ok) => new Response(
      `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">` +
      `<body style="font:16px/1.6 sans-serif;padding:24px;background:${ok ? "#e8f5e9" : "#ffebee"}">${msg}</body>`,
      { headers: { "content-type": "text/html; charset=utf-8" } });
    if (!env.REPO) return html("❌ 尚未設定變數 REPO", false);
    if (!env.GITHUB_TOKEN) return html("❌ 尚未設定密鑰 GITHUB_TOKEN", false);
    const r = await gh(env, `/actions/workflows/${WORKFLOW}/runs?per_page=6`);
    if (r.status !== 200) return html(`❌ token 無法讀取 ${env.REPO}：HTTP ${r.status}。<br>請確認 token 有選到這個 repo，且 Actions 權限為 Read and write。`, false);
    const runs = (await r.json()).workflow_runs || [];
    const tw = t => new Date(t).toLocaleString("zh-TW", { timeZone: "Asia/Taipei", hour12: false });
    const ev = e => ({ workflow_dispatch: "手動／Worker", schedule: "GitHub 排程", push: "推送" }[e] || e);
    const rows = runs.map(x => `<tr><td>${tw(x.created_at)}</td><td>${ev(x.event)}</td><td>${x.conclusion || x.status}</td></tr>`).join("");
    const next = SLOTS.map(s => `UTC ${String(s.hour).padStart(2, "0")}:07（台北 ${String((s.hour + 8) % 24).padStart(2, "0")}:07）${s.why}`).join("<br>");
    return html(`✅ token 可用，已連到 ${env.REPO}。<br><br><b>最近執行（台北時間）</b>` +
      `<table cellpadding="4">${rows}</table><br><b>觸發時刻</b><br>${next}`, true);
  },
};
