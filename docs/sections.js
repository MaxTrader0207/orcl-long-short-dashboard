/* 進階分析區塊（桌機版與手機版共用）。
 * 依賴頁面內已定義的 esc / fx / has / usd / pct / cls / md / wan，以及 candle.js 的 Candle。
 */
(function () {
  const S = {};
  const sign = v => (v > 0 ? "+" : "") + fx(v, 1);
  const pp = v => has(v) ? `<span class="${cls(v)}">${(v > 0 ? "+" : "") + fx(v, 1)}%</span>` : "—";

  // ---------- 財報預期波動 ----------
  S.earnings = (d, compact) => {
    const e = d.earnings || {}, n = e.next, h = (e.history || []).slice().reverse();
    if (!n && !h.length) return '<div class="mute">尚無資料</div>';
    let out = "";
    if (n) {
      out += `<div class="em">
        <div class="em-l"><div class="em-lab">${esc(md(n.earn_date))} 財報｜選擇權隱含波動</div><div class="em-big">±${fx(n.move_pct, 1)}%</div></div>
        <div class="em-r"><div class="em-lab">預期區間</div><div class="em-rng"><span class="dn">${usd(n.lo)}</span> – <span class="up">${usd(n.hi)}</span></div><div class="em-lab">現價 ${usd(n.spot)}</div></div></div>
        <div class="em-sub">依 ${esc(md(n.expiry))} 到期、履約價 $${fx(n.strike, 0)} 價平跨式：Call ${usd(n.call)} ＋ Put ${usd(n.put)} ＝ <b>${usd(n.straddle)}</b>（IV ${fx(n.iv, 0)}%，${n.priced_by === "mid" ? "買賣中價" : "最後成交價"}）</div>`;
    }
    if (h.length) {
      const abs = h.map(x => Math.abs(x.move_pct)), avg = abs.reduce((a, b) => a + b, 0) / abs.length, mx = Math.max(...abs);
      const over = n ? abs.filter(v => v > n.move_pct).length : null;
      out += `<div class="em-cmp">過去 ${h.length} 季財報後首日：平均波動 <b>±${fx(avg, 1)}%</b>、最大 <b>${fx(mx, 1)}%</b>${n ? `；其中 <b>${over}</b> 季超過本次預期 ±${fx(n.move_pct, 1)}%` : ""}</div>`;
      const scale = Math.max(mx, n ? n.move_pct : 0) * 1.05;
      out += `<table class="eh"><thead><tr><th>財報日</th>${compact ? "" : "<th>EPS 預估</th><th>EPS 實際</th>"}<th>驚喜</th><th>首日漲跌</th></tr></thead><tbody>${h.map(x => {
        const w = Math.abs(x.move_pct) / scale * 50, left = x.move_pct >= 0 ? 50 : 50 - w;
        const mk = n ? `<i class="eh-m" style="left:${50 - n.move_pct / scale * 50}%"></i><i class="eh-m" style="left:${50 + n.move_pct / scale * 50}%"></i>` : "";
        return `<tr><td>${esc(x.date.slice(2).replace(/-/g, "/"))}</td>${compact ? "" : `<td>${fx(x.eps_est)}</td><td>${fx(x.eps_act)}</td>`}
          <td class="${cls(x.surprise_pct)}">${has(x.surprise_pct) ? sign(x.surprise_pct) + "%" : "—"}</td>
          <td class="eh-bar"><div class="eh-track">${mk}<i class="eh-b" style="left:${left}%;width:${w}%;background:${x.move_pct >= 0 ? "var(--long)" : "var(--short)"}"></i></div><span class="${cls(x.move_pct)}">${sign(x.move_pct)}%</span></td></tr>`; }).join("")}</tbody></table>`;
    }
    out += `<div class="note-s">首日漲跌：盤後公布者以財報日收盤比下一交易日收盤。${n ? `跨式到期日在財報後 ${n.days_after} 天，含非財報日的時間價值，隱含波動會略為高估。` : ""}${n ? "直條旁的細線為本次預期 ±" + fx(n.move_pct, 1) + "%。" : ""}</div>`;
    return out;
  };

  // ---------- Max Pain 與 Put/Call 牆 ----------
  S.maxPain = d => {
    const c = (d.options || {}).chain, q = d.quote || {};
    if (!c) return '<div class="mute">尚無資料</div>';
    const sp = q.price || c.spot, dist = v => has(v) && sp ? pp((v / sp - 1) * 100) : "—";
    return `<div class="mp">
      <div><div class="em-lab">Max Pain</div><b class="warn">$${fx(c.max_pain, 0)}</b><div class="em-lab">距現價 ${dist(c.max_pain)}</div></div>
      <div><div class="em-lab">Call 牆（壓力）</div><b class="up">$${fx(c.call_wall, 0)}</b><div class="em-lab">${fx(c.call_wall_oi / 1e4, 2)} 萬口<br>${dist(c.call_wall)}</div></div>
      <div><div class="em-lab">Put 牆（支撐）</div><b class="dn">$${fx(c.put_wall, 0)}</b><div class="em-lab">${fx(c.put_wall_oi / 1e4, 2)} 萬口<br>${dist(c.put_wall)}</div></div></div>
      <div id="oiChart"></div>
      <div class="note-s">到期日 ${esc(c.expiry)}。Max Pain＝到期時讓全部選擇權買方價值最小的股價；Call／Put 牆為未平倉最多的履約價。三者已標在上方 K 線圖，僅供參考，並非價格預測。</div>`;
  };
  S.mountMaxPain = d => { const el = document.getElementById("oiChart"); if (el) Candle.oi(el, (d.options || {}).chain, {height: 230}); };
  S.levels = d => {
    const c = (d.options || {}).chain; if (!c) return [];
    return [{v: c.call_wall, label: `Call 牆 ${c.call_wall}`, color: "#ff5a5f"}, {v: c.max_pain, label: `Max Pain ${c.max_pain}`, color: "#f0b429"}, {v: c.put_wall, label: `Put 牆 ${c.put_wall}`, color: "#2ecc8f"}];
  };

  // ---------- 槓桿 ETF 追蹤 ----------
  S.lev = (d, side, compact) => {
    const lt = d.lev_tracking; if (!lt || !lt.rows) return '<div class="mute">尚無資料</div>';
    const rows = lt.rows.filter(r => !side || (side === "long" ? r.lev > 0 : r.lev < 0));
    if (!rows.length) return "";
    const r0 = rows[0], head = `<div class="em-lab" style="margin-bottom:8px">期間 ${esc(md(r0.from))}–${esc(md(r0.to))}（${r0.sessions} 個交易日），ORCL ${pp(r0.underlying)}</div>`;
    const lab = r => (r.lev > 0 ? "+" : "") + r.lev + "x";
    let body;
    if (compact) {
      body = rows.map(r => `<div class="lv"><div class="lv-h"><b>${esc(r.ticker)}</b><span class="tag ${r.lev > 0 ? "l" : "s"}">${lab(r)}</span><span class="lv-a">實際 ${pp(r.actual)}</span></div>
        <div class="lv-g"><span>倍數×ORCL<b>${pp(r.simple)}</b></span><span>理論（日複利）<b>${pp(r.theory)}</b></span><span>複利耗損<b>${pp(r.decay)}</b></span><span>費用等偏離<b>${pp(r.other)}</b></span></div></div>`).join("");
    } else {
      body = `<table class="lt"><thead><tr><th>標的</th><th>倍數</th><th>倍數 × ORCL</th><th>理論（每日再平衡）</th><th>實際</th><th>複利耗損</th><th>費用等其他偏離</th><th>總偏離</th></tr></thead><tbody>${rows.map(r =>
        `<tr><td><b>${esc(r.ticker)}</b></td><td><span class="tag ${r.lev > 0 ? "l" : "s"}">${lab(r)}</span></td><td>${pp(r.simple)}</td><td>${pp(r.theory)}</td><td><b>${pp(r.actual)}</b></td><td>${pp(r.decay)}</td><td>${pp(r.other)}</td><td><b>${pp(r.actual - r.simple)}</b></td></tr>`).join("")}</tbody></table>`;
    }
    return head + body + `<div class="note-s">理論＝ORCL 每日漲跌 × 倍數逐日複利；複利耗損＝理論 − 倍數 × ORCL 區間報酬（震盪越大、持有越久越明顯）；費用等偏離＝實際 − 理論（管理費、交換成本、追蹤誤差）。</div>`;
  };

  // ---------- 相關股比較 ----------
  const PC = {ORCL: "#f0b429", MSFT: "#58a6ff", AMZN: "#ff9e64", GOOGL: "#a5d6ff", CRWV: "#d2a8ff", NVDA: "#56d4dd"};
  S.peers = (d, compact) => {
    const p = d.peers; if (!p || !p.rows) return '<div class="mute">尚無資料</div>';
    const v = (p.verdict || {}).r1m;
    let verdict = "";
    if (v) {
      const g = v.gap, txt = g <= -5 ? "明顯落後族群，以 Oracle 自身因素為主" : g >= 5 ? "優於族群" : "與族群大致同步，偏向整體 AI 族群因素";
      verdict = `<div class="pv ${g <= -5 ? "bad" : g >= 5 ? "good" : ""}"><b>近 1 個月：ORCL ${pp(v.orcl)}，相關股平均 ${pp(v.peer_avg)}，差距 ${pp(g)}</b><div>${txt}</div>` +
        `<div class="em-lab">${["r5d", "r3m"].filter(k => p.verdict[k]).map(k => `${k === "r5d" ? "近 5 日" : "近 3 個月"}差距 ${pp(p.verdict[k].gap)}`).join("｜")}　（規則：差距 ≤ −5 個百分點視為自身因素）</div></div>`;
    }
    const cols = compact ? [["r5d", "5日"], ["r1m", "1月"], ["r3m", "3月"], ["ytd", "今年"]] : [["r1d", "1日"], ["r5d", "5日"], ["r1m", "1月"], ["r3m", "3月"], ["ytd", "今年"]];
    const tbl = `<table class="pt"><thead><tr><th>標的</th>${compact ? "" : "<th>現價</th>"}${cols.map(c => `<th>${c[1]}</th>`).join("")}</tr></thead><tbody>${p.rows.map(r =>
      `<tr class="${r.ticker === "ORCL" ? "me" : ""}"><td><i style="background:${PC[r.ticker] || "#93a1b3"}"></i><b>${esc(r.ticker)}</b>${compact ? "" : `<span class="mute"> ${esc(r.name)}</span>`}</td>${compact ? "" : `<td>${usd(r.price)}</td>`}${cols.map(c => `<td>${pp(r[c[0]])}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
    return verdict + tbl + `<h4 class="sub-h">近 3 個月走勢（起點 = 100）</h4><div id="peerChart"></div><div class="note-s">資料日 ${esc(md(p.rows[0].asof))}，報酬含股利調整。</div>`;
  };
  S.mountPeers = (d, h) => { const p = d.peers, el = document.getElementById("peerChart"); if (!p || !el) return;
    const order = ["ORCL", ...Object.keys(p.series).filter(t => t !== "ORCL")];
    Candle.multi(el, p.dates, order.filter(t => p.series[t]).map(t => ({name: t, values: p.series[t], color: PC[t] || "#93a1b3", bold: t === "ORCL"})), {height: h || 240, label: "ORCL 與相關股近 3 個月走勢"}); };

  // ---------- 空單歷史 ----------
  S.shortHist = d => {
    const h = d.short_history || []; if (h.length < 2) return '<div class="mute">尚無歷史資料</div>';
    const last = h[h.length - 1], yr = h.find(r => r[0] >= (+last[0].slice(0, 4) - 1) + last[0].slice(4)) || h[0];
    const chg = (last[1] / yr[1] - 1) * 100;
    return `<div class="em-lab" style="margin-bottom:6px">最新 ${esc(last[0].replace(/-/g, "/"))}：<b style="color:var(--text)">${wan(last[1])}股</b>，回補 ${fx(last[2])} 天；較 ${esc(yr[0].replace(/-/g, "/"))} ${pp(chg)}（${fx(last[1] / yr[1], 1)} 倍）</div>
      <div id="siChart"></div><div class="note-s">資料：FINRA 每月兩次公布的空單結算（近 2 年 ${h.length} 期），公布日約在結算日後 7 個營業日。</div>`;
  };
  S.mountShort = d => { const h = d.short_history || [], el = document.getElementById("siChart"); if (!el || h.length < 2) return;
    Candle.line(el, h.map(r => [r[0], r[1] / 1e6]), {unit: "M 股", color: "#58a6ff", height: 200, label: "ORCL 空單餘額歷史"}); };

  // ---------- 共用樣式 ----------
  const css = `.em{display:flex;justify-content:space-between;align-items:flex-end;gap:12px;flex-wrap:wrap}
.em-big{font-size:34px;font-weight:800;color:var(--neu);line-height:1.1;font-variant-numeric:tabular-nums}
.em-lab{font-size:12px;color:var(--mute)}
.em-rng{font-size:18px;font-weight:800;font-variant-numeric:tabular-nums}
.em-r{text-align:right}
.em-sub{font-size:12.5px;color:var(--mute);margin:8px 0 10px;line-height:1.55}.em-sub b{color:var(--text)}
.em-cmp{background:var(--panel2);border-radius:10px;padding:8px 10px;font-size:13px;margin-bottom:8px}
.eh,.lt,.pt{width:100%;min-width:0;border-collapse:collapse;font-variant-numeric:tabular-nums;font-size:13px}
.eh th,.lt th,.pt th{font-size:11.5px;color:var(--mute);font-weight:600;text-align:right;padding:4px 6px;background:none;border-bottom:1px solid var(--line);white-space:nowrap}
.eh td,.lt td,.pt td{text-align:right;padding:6px;border-bottom:1px solid var(--line);white-space:nowrap}
.eh th:first-child,.eh td:first-child,.lt th:first-child,.lt td:first-child,.pt th:first-child,.pt td:first-child{text-align:left;padding-left:0}
.eh td.eh-bar{display:flex;align-items:center;gap:8px;justify-content:flex-end}
.eh-track{position:relative;flex:1;min-width:70px;max-width:180px;height:12px;background:#1d2531;border-radius:3px}
.eh-b{position:absolute;top:2px;height:8px;border-radius:2px}
.eh-m{position:absolute;top:-2px;width:1px;height:16px;background:var(--neu);opacity:.8}
.eh td.eh-bar span{min-width:54px}
.mp{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:10px}
.mp>div{background:var(--panel2);border-radius:10px;padding:8px 10px}.mp b{font-size:20px;font-variant-numeric:tabular-nums}
.note-s{font-size:11.5px;color:var(--mute);margin-top:8px;line-height:1.55}
.lv{border-top:1px solid var(--line);padding:9px 0}.lv:first-of-type{border-top:0;padding-top:0}
.lv-h{display:flex;align-items:center;gap:8px}.lv-a{margin-left:auto;font-size:13px}
.lv-g{display:grid;grid-template-columns:1fr 1fr;gap:4px 12px;margin-top:6px;font-size:12px;color:var(--mute)}
.lv-g span{display:flex;justify-content:space-between;gap:6px}.lv-g b{font-variant-numeric:tabular-nums}
.pv{border-radius:10px;padding:9px 11px;margin-bottom:10px;background:var(--panel2);border:1px solid var(--line);font-size:13.5px}
.pv.bad{border-color:var(--short);background:var(--shortbg)}.pv.good{border-color:var(--long);background:var(--longbg)}
.pt td i{display:inline-block;width:10px;height:3px;border-radius:2px;margin-right:6px;vertical-align:3px}
.pt tr.me td{background:rgba(240,180,41,.08)}
.sub-h{font-size:13px;margin:14px 0 6px}
@media(max-width:380px){.eh,.lt,.pt{font-size:12px}.eh th,.eh td,.pt th,.pt td{padding:5px 3px}.pt td i{margin-right:4px;width:8px}.eh-track{min-width:46px}.eh td.eh-bar{gap:5px}.eh td.eh-bar span{min-width:46px}.em-big{font-size:28px}.em-rng{font-size:16px}}`;
  const st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);
  window.S = S;
})();
