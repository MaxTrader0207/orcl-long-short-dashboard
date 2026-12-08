/* 日 K 線（蠟燭圖）元件：台灣慣例紅漲綠跌，含 MA10／MA30／MA100 與成交量，桌機版與手機版共用。
 * 副圖：成交量、RSI(6)、MACD(12,26,9)；OSC 柱紅正綠負。
 * 用法：Candle.mount(容器, rows, {height, def})
 *   rows：[[日期, 開, 高, 低, 收, 量], ...]（由舊到新）
 *   def：預設區間索引（0=1 年、1=6 月、2=3 月、3=1 月）
 */
(function () {
  const UP = "#ff5a5f", DN = "#2ecc8f", FLAT = "#93a1b3", MA = [[10, "#58a6ff"], [30, "#b083f0"], [100, "#f0b429"]];
  const RANGES = [["1 年", 0], ["6 月", 126], ["3 月", 63], ["1 月", 21]];
  const f2 = v => v == null ? "—" : Number(v).toFixed(2);
  const fv = v => v == null ? "—" : v >= 1e8 ? (v / 1e8).toFixed(2) + " 億" : v >= 1e4 ? Math.round(v / 1e4).toLocaleString() + " 萬" : String(v);
  const colOf = (o, c) => c > o ? UP : c < o ? DN : FLAT;

  function ma(cl, n) {
    const out = []; let s = 0;
    for (let i = 0; i < cl.length; i++) { s += cl[i]; if (i >= n) s -= cl[i - n]; out.push(i >= n - 1 ? s / n : null); }
    return out;
  }
  // RSI：Wilder 平滑
  function rsi(cl, n) {
    const out = new Array(cl.length).fill(null); let g = 0, l = 0;
    for (let i = 1; i < cl.length; i++) {
      const d = cl[i] - cl[i - 1], up = Math.max(d, 0), dn = Math.max(-d, 0);
      if (i <= n) { g += up; l += dn; if (i === n) { g /= n; l /= n; out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l); } }
      else { g = (g * (n - 1) + up) / n; l = (l * (n - 1) + dn) / n; out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l); }
    }
    return out;
  }
  function ema(a, n) {
    const k = 2 / (n + 1), out = []; let p = null;
    a.forEach(v => { if (v == null) { out.push(null); return; } p = p == null ? v : v * k + p * (1 - k); out.push(p); });
    return out;
  }
  function nice(lo, hi, n) {
    const raw = (hi - lo) / n, p = Math.pow(10, Math.floor(Math.log10(raw))), m = raw / p;
    return (m < 1.5 ? 1 : m < 3 ? 2 : m < 7 ? 5 : 10) * p;
  }

  function mount(el, rows, opt = {}) {
    rows = (rows || []).filter(r => r && r[4] != null);
    if (rows.length < 2) { el.innerHTML = '<div style="color:#93a1b3;padding:20px;text-align:center">尚無 K 線資料</div>'; return; }
    const H = opt.height || 320;
    const cl = rows.map(r => r[4]), mas = MA.map(([n]) => ma(cl, n)), RS = rsi(cl, 6);
    const e12 = ema(cl, 12), e26 = ema(cl, 26), DIF = cl.map((_, i) => e12[i] - e26[i]), DEA = ema(DIF, 9), OSC = DIF.map((v, i) => v - DEA[i]);
    // 前 33 根（26+9-2）MACD 尚未穩定，不顯示
    for (let i = 0; i < Math.min(33, cl.length); i++) { DIF[i] = DEA[i] = OSC[i] = null; }
    let ri = opt.def ?? 0, hover = null, timer = null;

    el.innerHTML = `<div class="kc">
      <div class="kc-top"><div class="kc-seg"></div><div class="kc-ma">${MA.map(([n, c]) => `<span style="color:${c}">MA${n}</span>`).join("")}</div></div>
      <div class="kc-info"></div><div class="kc-svg"></div></div>`;
    const seg = el.querySelector(".kc-seg"), info = el.querySelector(".kc-info"), box = el.querySelector(".kc-svg");
    seg.innerHTML = RANGES.map(([t], i) => `<button type="button" data-i="${i}">${t}</button>`).join("");
    seg.onclick = e => { const b = e.target.closest("button"); if (!b) return; ri = +b.dataset.i; hover = null; draw(); };

    let geo = null;
    function draw() {
      seg.querySelectorAll("button").forEach((b, i) => b.classList.toggle("on", i === ri));
      const n = RANGES[ri][1] || rows.length, s0 = Math.max(0, rows.length - n), R = rows.slice(s0), N = R.length;
      const W = Math.max(280, Math.round(box.clientWidth || 600));
      const L = 4, RT = 46, T = 10, BX = 18, gap = 10;
      const volH = Math.round(H * 0.1), rsH = Math.round(H * 0.13), mH = Math.round(H * 0.15);
      const pH = H - T - BX - volH - rsH - mH - gap * 3, vTop = T + pH + gap, rTop = vTop + volH + gap, mTop = rTop + rsH + gap, bot = mTop + mH;
      let lo = Infinity, hi = -Infinity, vmax = 0;
      R.forEach((r, k) => {
        lo = Math.min(lo, r[3]); hi = Math.max(hi, r[2]); vmax = Math.max(vmax, r[5] || 0);
        mas.forEach(m => { const v = m[s0 + k]; if (v != null) { lo = Math.min(lo, v); hi = Math.max(hi, v); } });
      });
      const padv = (hi - lo) * 0.04 || 1; lo -= padv; hi += padv;
      const step = (W - L - RT) / N, bw = Math.max(1, Math.min(14, step * 0.72));
      const x = i => L + step * (i + 0.5), y = v => T + (hi - v) * pH / (hi - lo), yv = v => vTop + volH - (v / (vmax || 1)) * volH;
      let g = "";
      const tk = nice(lo, hi, 5), lcY = Math.min(Math.max(y(R[N - 1][4]), T + 8), T + pH - 8);
      for (let v = Math.ceil(lo / tk) * tk; v <= hi; v += tk)
        g += `<line x1="${L}" x2="${W - RT}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" stroke="#2a3443"/>` +
          (Math.abs(y(v) - lcY) < 14 ? "" : `<text x="${W - RT + 5}" y="${(y(v) + 4).toFixed(1)}" fill="#93a1b3" font-size="11">${tk < 1 ? v.toFixed(1) : Math.round(v)}</text>`);
      g += `<line x1="${L}" x2="${W - RT}" y1="${vTop + volH}" y2="${vTop + volH}" stroke="#2a3443"/>`;
      // 日期刻度：以月份切換處標示（區間短則以週）
      const lab = [], minGap = 62;
      let lastX = -1e9;
      R.forEach((r, i) => {
        const d = r[0], pd = i ? R[i - 1][0] : null;
        const isNew = N > 70 ? (!pd || d.slice(5, 7) !== pd.slice(5, 7)) : (i % Math.ceil(N / 5) === 0);
        if (isNew && x(i) - lastX >= minGap && x(i) > 18 && x(i) < W - RT - 18) {
          lab.push([x(i), N > 70 ? (d.slice(5, 7) === "01" ? d.slice(0, 4) : +d.slice(5, 7) + "月") : d.slice(5).replace("-", "/")]);
          lastX = x(i);
        }
      });
      lab.forEach(([xx, t]) => g += `<line x1="${xx}" x2="${xx}" y1="${T}" y2="${bot}" stroke="#2a3443" stroke-dasharray="2 4"/><text x="${xx}" y="${H - 4}" fill="#93a1b3" font-size="11" text-anchor="middle">${t}</text>`);
      // 成交量與 K 棒
      let vol = "", wick = "", body = "";
      R.forEach((r, i) => {
        const [, o, h, l, c, v] = r, col = colOf(o, c), cx = x(i).toFixed(2);
        if (v) vol += `<rect x="${(x(i) - bw / 2).toFixed(2)}" y="${yv(v).toFixed(1)}" width="${bw.toFixed(2)}" height="${(vTop + volH - yv(v)).toFixed(1)}" fill="${col}" opacity=".55"/>`;
        wick += `<line x1="${cx}" x2="${cx}" y1="${y(h).toFixed(1)}" y2="${y(l).toFixed(1)}" stroke="${col}"/>`;
        const top = y(Math.max(o, c)), bh = Math.max(1, Math.abs(y(o) - y(c)));
        body += `<rect x="${(x(i) - bw / 2).toFixed(2)}" y="${top.toFixed(1)}" width="${bw.toFixed(2)}" height="${bh.toFixed(1)}" fill="${col}"/>`;
      });
      g += vol + wick + body;
      // RSI(6)
      const yr = v => rTop + (100 - v) * rsH / 100, line = (arr, yf, col, w = 1.3) => {
        const pts = []; R.forEach((_, i) => { const v = arr[s0 + i]; if (v != null) pts.push(x(i).toFixed(1) + "," + yf(v).toFixed(1)); });
        return pts.length > 1 ? `<polyline points="${pts.join(" ")}" fill="none" stroke="${col}" stroke-width="${w}"/>` : "";
      };
      g += `<rect x="${L}" y="${yr(80)}" width="${W - RT - L}" height="${yr(20) - yr(80)}" fill="#58a6ff" opacity=".04"/>`;
      [[80, UP], [50, "#2a3443"], [20, DN]].forEach(([v, c]) => g += `<line x1="${L}" x2="${W - RT}" y1="${yr(v)}" y2="${yr(v)}" stroke="${c}" stroke-dasharray="${v === 50 ? "" : "3 3"}" opacity="${v === 50 ? 1 : .55}"/>` +
        (v === 50 ? "" : `<text x="${W - RT + 5}" y="${yr(v) + 4}" fill="#93a1b3" font-size="10">${v}</text>`));
      g += line(RS, yr, "#39c5cf", 1.4) + `<text x="${L + 4}" y="${rTop + 11}" fill="#93a1b3" font-size="10.5">RSI(6)</text>`;
      // MACD(12,26,9)
      let mm = 0; R.forEach((_, i) => { [DIF, DEA, OSC].forEach(a => { const v = a[s0 + i]; if (v != null) mm = Math.max(mm, Math.abs(v)); }); });
      mm = mm || 1; const ym = v => mTop + mH / 2 - v / mm * (mH / 2 - 3);
      g += `<line x1="${L}" x2="${W - RT}" y1="${ym(0)}" y2="${ym(0)}" stroke="#2a3443"/><text x="${W - RT + 5}" y="${ym(0) + 4}" fill="#93a1b3" font-size="10">0</text>`;
      let osc = ""; R.forEach((_, i) => { const v = OSC[s0 + i]; if (v == null) return; const a = ym(Math.max(v, 0)), b2 = ym(Math.min(v, 0));
        osc += `<rect x="${(x(i) - bw / 2).toFixed(2)}" y="${a.toFixed(1)}" width="${bw.toFixed(2)}" height="${Math.max(.6, b2 - a).toFixed(1)}" fill="${v >= 0 ? UP : DN}" opacity=".75"/>`; });
      g += osc + line(DIF, ym, "#e6edf3", 1.2) + line(DEA, ym, "#f0b429", 1.2) + `<text x="${L + 4}" y="${mTop + 11}" fill="#93a1b3" font-size="10.5">MACD(12,26,9)</text>`;
      [vTop + volH, rTop + rsH, bot].forEach(yy => g += `<line x1="${L}" x2="${W - RT}" y1="${yy}" y2="${yy}" stroke="#2a3443"/>`);
      // 均線
      mas.forEach((m, k) => {
        const pts = []; R.forEach((_, i) => { const v = m[s0 + i]; if (v != null) pts.push(x(i).toFixed(1) + "," + y(v).toFixed(1)); });
        if (pts.length > 1) g += `<polyline points="${pts.join(" ")}" fill="none" stroke="${MA[k][1]}" stroke-width="1.3" opacity=".9"/>`;
      });
      // 區間最高／最低標記
      let ih = 0, il = 0; R.forEach((r, i) => { if (r[2] > R[ih][2]) ih = i; if (r[3] < R[il][3]) il = i; });
      const mark = (i, v, dy, anchorUp) => {
        const xx = x(i), right = xx < (W - RT) / 2, tx = right ? xx + 6 : xx - 6;
        return `<text x="${tx}" y="${(y(v) + dy).toFixed(1)}" fill="#e6edf3" font-size="11" text-anchor="${right ? "start" : "end"}">${anchorUp ? "高" : "低"} ${f2(v)}</text>`;
      };
      g += mark(ih, R[ih][2], -4, true) + mark(il, R[il][3], 13, false);
      // 參考價位：opt.levels = [{v, label, color}]
      (opt.levels || []).forEach((lv, k) => {
        if (lv.v == null) return;
        const inside = lv.v >= lo && lv.v <= hi, yy = inside ? y(lv.v) : (lv.v > hi ? T + 7 + k * 13 : T + pH - 5 - k * 13);
        if (inside) g += `<line x1="${L}" x2="${W - RT}" y1="${yy.toFixed(1)}" y2="${yy.toFixed(1)}" stroke="${lv.color}" stroke-width="1.2" stroke-dasharray="6 4" opacity=".9"/>`;
        const txt = (inside ? "" : lv.v > hi ? "↑ " : "↓ ") + lv.label;
        g += `<text x="${L + 4}" y="${(inside ? yy - 4 : yy + 4).toFixed(1)}" fill="${lv.color}" font-size="11" font-weight="700" paint-order="stroke" stroke="#161c26" stroke-width="3">${txt}</text>`;
      });
      // 最新收盤價標籤
      const lc = R[N - 1][4], lcol = colOf(rows[rows.length - 2]?.[4] ?? R[N - 1][1], lc), ly = Math.min(Math.max(y(lc), T + 8), T + pH - 8);
      g += `<line x1="${L}" x2="${W - RT}" y1="${y(lc).toFixed(1)}" y2="${y(lc).toFixed(1)}" stroke="${lcol}" stroke-dasharray="3 3" opacity=".7"/>
        <rect x="${W - RT + 1}" y="${(ly - 9).toFixed(1)}" width="${RT - 2}" height="18" rx="3" fill="${lcol}"/>
        <text x="${W - RT / 2}" y="${(ly + 4).toFixed(1)}" fill="#0d1117" font-size="11" font-weight="700" text-anchor="middle">${f2(lc)}</text>`;
      g += `<g class="kc-x" style="display:none"><line class="kc-v" y1="${T}" y2="${bot}" stroke="#e6edf3" stroke-dasharray="3 3" opacity=".6"/><line class="kc-h" x1="${L}" x2="${W - RT}" stroke="#e6edf3" stroke-dasharray="3 3" opacity=".6"/></g>`;
      g += `<rect class="kc-hit" x="0" y="0" width="${W}" height="${H}" fill="transparent"/>`;
      box.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="ORCL 日 K 線圖，${N} 個交易日">${g}</svg>`;
      geo = {s0, N, step, L, RT, W, x, y};
      bind();
      showInfo(hover ?? N - 1);
    }

    function showInfo(i) {
      const gi = geo.s0 + i, r = rows[gi]; if (!r) return;
      const [d, o, h, l, c, v] = r, pc = gi ? rows[gi - 1][4] : null, chg = pc ? (c / pc - 1) * 100 : null, col = chg == null ? FLAT : chg > 0 ? UP : chg < 0 ? DN : FLAT;
      const it = (k, val, cc) => `<span><em>${k}</em><b style="${cc ? "color:" + cc : ""}">${val}</b></span>`;
      const row = (lab, body) => `<div class="kc-row"><span class="kc-lab">${lab}</span><div class="kc-vals">${body}</div></div>`;
      info.innerHTML = `<div class="kc-d">${d.replace(/-/g, "/")}</div>` +
        row("價量", it("開", f2(o)) + it("高", f2(h)) + it("低", f2(l)) + it("收", f2(c), col) +
          it("漲跌", chg == null ? "—" : (chg > 0 ? "+" : "") + chg.toFixed(2) + "%", col) + it("量", fv(v))) +
        row("均線", MA.map(([n, cc], k) => it("MA" + n, f2(mas[k][gi]), cc)).join("")) +
        row("RSI", it("RSI6", RS[gi] == null ? "—" : RS[gi].toFixed(1), RS[gi] >= 80 ? UP : RS[gi] <= 20 ? DN : "#39c5cf") +
          `<span class="kc-note">${RS[gi] == null ? "" : RS[gi] >= 80 ? "超買區（≥80）" : RS[gi] <= 20 ? "超賣區（≤20）" : ""}</span>`) +
        row("MACD", it("DIF", f2(DIF[gi]), "#e6edf3") + it("MACD", f2(DEA[gi]), "#f0b429") + it("OSC", f2(OSC[gi]), OSC[gi] == null ? null : OSC[gi] >= 0 ? UP : DN));
      const gx = box.querySelector(".kc-x");
      if (hover == null) { gx.style.display = "none"; return; }
      gx.style.display = ""; const xx = geo.x(i), yy = geo.y(c);
      const v1 = gx.querySelector(".kc-v"), h1 = gx.querySelector(".kc-h");
      v1.setAttribute("x1", xx); v1.setAttribute("x2", xx); h1.setAttribute("y1", yy); h1.setAttribute("y2", yy);
    }

    function bind() {
      const svg = box.querySelector("svg");
      svg.style.touchAction = "pan-y";
      const at = e => {
        const rc = svg.getBoundingClientRect(), px = (e.clientX - rc.left) * geo.W / rc.width;
        return Math.max(0, Math.min(geo.N - 1, Math.floor((px - geo.L) / geo.step)));
      };
      const on = e => { clearTimeout(timer); hover = at(e); showInfo(hover); };
      const off = () => { hover = null; showInfo(geo.N - 1); };
      svg.addEventListener("pointerdown", on);
      svg.addEventListener("pointermove", e => { if (e.pointerType === "mouse" || e.buttons || hover != null) on(e); });
      svg.addEventListener("pointerleave", e => { if (e.pointerType === "mouse") off(); });
      svg.addEventListener("pointerup", e => { if (e.pointerType !== "mouse") { clearTimeout(timer); timer = setTimeout(off, 3000); } });
      svg.addEventListener("pointercancel", () => { clearTimeout(timer); timer = setTimeout(off, 1500); });
    }

    draw();
    if (window.ResizeObserver) {
      let w0 = box.clientWidth, t;
      new ResizeObserver(() => { if (Math.abs(box.clientWidth - w0) > 2) { w0 = box.clientWidth; clearTimeout(t); t = setTimeout(draw, 80); } }).observe(box);
    }
  }

  // 時間序列折線圖（不等距日期，例如 CDS 成交紀錄）：Candle.line(容器, [[日期, 值], ...], {unit, color, height})
  function line(el, rows, opt = {}) {
    rows = (rows || []).filter(r => r && r[1] != null);
    if (rows.length < 2) { el.innerHTML = '<div style="color:#93a1b3;padding:16px;text-align:center">尚無歷史資料</div>'; return; }
    const H = opt.height || 220, col = opt.color || "#f0b429", unit = opt.unit || "";
    const ts = rows.map(r => Date.parse(r[0] + "T00:00:00Z")), t0 = ts[0], t1 = ts[ts.length - 1];
    const v = rows.map(r => r[1]), iMax = v.indexOf(Math.max(...v)), iMin = v.indexOf(Math.min(...v));
    el.innerHTML = '<div class="kc"><div class="lc-info"></div><div class="kc-svg"></div></div>';
    const info = el.querySelector(".lc-info"), box = el.querySelector(".kc-svg");
    let geo = null, hover = null, timer = null;
    const fmt = n => n.toFixed(1) + (unit ? " " + unit : "");
    function show(i) {
      const r = rows[i], d0 = rows[0], chg = r[1] - d0[1];
      info.innerHTML = `<b>${r[0].replace(/-/g, "/")}</b>　<b style="color:${col}">${fmt(r[1])}</b>` +
        `<span>較 ${d0[0].replace(/-/g, "/")} <b style="color:${chg > 0 ? UP : chg < 0 ? DN : FLAT}">${chg > 0 ? "+" : ""}${chg.toFixed(1)}</b>（${(r[1] / d0[1]).toFixed(1)} 倍）</span>`;
      const gx = box.querySelector(".kc-x"); if (!gx) return;
      if (hover == null) { gx.style.display = "none"; return; }
      gx.style.display = ""; const xx = geo.x(ts[i]), yy = geo.y(r[1]);
      gx.querySelector(".kc-v").setAttribute("x1", xx); gx.querySelector(".kc-v").setAttribute("x2", xx);
      gx.querySelector("circle").setAttribute("cx", xx); gx.querySelector("circle").setAttribute("cy", yy);
    }
    function draw() {
      const W = Math.round(box.clientWidth); if (W < 50) return;
      const L = 4, RT = 46, T = 18, B = 20, pH = H - T - B;
      let lo = Math.min(...v), hi = Math.max(...v); const pad = (hi - lo) * 0.06 || 1; lo = Math.max(0, lo - pad); hi += pad;
      const x = t => L + (t - t0) / (t1 - t0 || 1) * (W - L - RT), y = n => T + (hi - n) * pH / (hi - lo);
      let g = ""; const tk = nice(lo, hi, 4), lvY = Math.min(Math.max(y(v[v.length - 1]), T + 8), T + pH - 8);
      for (let n = Math.ceil(lo / tk) * tk; n <= hi; n += tk)
        g += `<line x1="${L}" x2="${W - RT}" y1="${y(n).toFixed(1)}" y2="${y(n).toFixed(1)}" stroke="#2a3443"/>` +
          (Math.abs(y(n) - lvY) < 14 ? "" : `<text x="${W - RT + 5}" y="${(y(n) + 4).toFixed(1)}" fill="#93a1b3" font-size="11">${Math.round(n)}</text>`);
      // 月份刻度
      let lastX = -1e9; const d = new Date(t0); d.setUTCDate(1);
      for (d.setUTCMonth(d.getUTCMonth() + 1); d.getTime() <= t1; d.setUTCMonth(d.getUTCMonth() + 1)) {
        const xx = x(d.getTime()); if (xx - lastX < 48 || xx > W - RT - 14) continue; lastX = xx;
        const m = d.getUTCMonth() + 1, t = m === 1 ? String(d.getUTCFullYear()) : m + "月";
        g += `<line x1="${xx}" x2="${xx}" y1="${T}" y2="${T + pH}" stroke="#2a3443" stroke-dasharray="2 4"/><text x="${xx}" y="${H - 4}" fill="#93a1b3" font-size="11" text-anchor="middle">${t}</text>`;
      }
      const pts = rows.map((r, i) => x(ts[i]).toFixed(1) + "," + y(r[1]).toFixed(1)).join(" ");
      g += `<polygon points="${x(t0)},${T + pH} ${pts} ${x(t1)},${T + pH}" fill="${col}" opacity=".10"/><polyline points="${pts}" fill="none" stroke="${col}" stroke-width="1.8" stroke-linejoin="round"/>`;
      if (opt.refs) opt.refs.forEach(([val, lab]) => { if (val > lo && val < hi) g += `<line x1="${L}" x2="${W - RT}" y1="${y(val)}" y2="${y(val)}" stroke="#93a1b3" stroke-dasharray="4 4" opacity=".6"/><text x="${L + 4}" y="${y(val) - 4}" fill="#93a1b3" font-size="10.5">${lab}</text>`; });
      const mk = (i, txt, dy) => { const xx = x(ts[i]), right = xx < (W - RT) / 2;
        return `<circle cx="${xx}" cy="${y(v[i])}" r="3" fill="${col}"/><text x="${right ? xx + 6 : xx - 6}" y="${(y(v[i]) + dy).toFixed(1)}" fill="#e6edf3" font-size="11" text-anchor="${right ? "start" : "end"}">${txt}</text>`; };
      if (iMax !== rows.length - 1) g += mk(iMax, "高 " + v[iMax].toFixed(1), -6);
      g += mk(iMin, "低 " + v[iMin].toFixed(1), 14);
      const lv = v[v.length - 1], ly = Math.min(Math.max(y(lv), T + 8), T + pH - 8);
      g += `<rect x="${W - RT + 1}" y="${(ly - 9).toFixed(1)}" width="${RT - 2}" height="18" rx="3" fill="${col}"/><text x="${W - RT / 2}" y="${(ly + 4).toFixed(1)}" fill="#0d1117" font-size="11" font-weight="700" text-anchor="middle">${lv.toFixed(0)}</text>`;
      g += `<g class="kc-x" style="display:none"><line class="kc-v" y1="${T}" y2="${T + pH}" stroke="#e6edf3" stroke-dasharray="3 3" opacity=".6"/><circle r="4" fill="${col}" stroke="#0d1117" stroke-width="1.5"/></g>`;
      g += `<rect x="0" y="0" width="${W}" height="${H}" fill="transparent"/>`;
      box.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${opt.label || "走勢圖"}">${g}</svg>`;
      geo = {x, y, W, L, RT};
      const svg = box.querySelector("svg"); svg.style.touchAction = "pan-y";
      const at = e => { const rc = svg.getBoundingClientRect(), px = (e.clientX - rc.left) * W / rc.width; let bi = 0, bd = 1e9;
        ts.forEach((t, i) => { const dd = Math.abs(x(t) - px); if (dd < bd) { bd = dd; bi = i; } }); return bi; };
      const on = e => { clearTimeout(timer); hover = at(e); show(hover); }, off = () => { hover = null; show(rows.length - 1); };
      svg.addEventListener("pointerdown", on);
      svg.addEventListener("pointermove", e => { if (e.pointerType === "mouse" || e.buttons || hover != null) on(e); });
      svg.addEventListener("pointerleave", e => { if (e.pointerType === "mouse") off(); });
      svg.addEventListener("pointerup", e => { if (e.pointerType !== "mouse") { clearTimeout(timer); timer = setTimeout(off, 3000); } });
      show(hover ?? rows.length - 1);
    }
    draw();
    if (window.ResizeObserver) { let w0 = -1, t; new ResizeObserver(() => { const w = box.clientWidth; if (Math.abs(w - w0) > 2) { w0 = w; clearTimeout(t); t = setTimeout(draw, 60); } }).observe(box); }
  }

  // 多序列比較（同一組日期）：Candle.multi(容器, 日期陣列, [{name, values, color, bold}], {height, base})
  function multi(el, dates, series, opt = {}) {
    series = (series || []).filter(s => s.values && s.values.some(v => v != null));
    if (!dates || dates.length < 2 || !series.length) { el.innerHTML = '<div style="color:#93a1b3;padding:16px;text-align:center">尚無資料</div>'; return; }
    const H = opt.height || 240, base = opt.base ?? 100;
    el.innerHTML = '<div class="kc"><div class="mc-info"></div><div class="kc-svg"></div></div>';
    const info = el.querySelector(".mc-info"), box = el.querySelector(".kc-svg");
    let hover = null, timer = null, geo = null;
    function show(i) {
      const ord = series.map(s => [s, s.values[i]]).filter(x => x[1] != null).sort((a, b) => b[1] - a[1]);
      info.innerHTML = `<b class="mc-d">${dates[i].replace(/-/g, "/")}</b>` + ord.map(([s, v]) => { const r = v - base;
        return `<span style="${s.bold ? "font-weight:800" : ""}"><i style="background:${s.color}"></i>${s.name} <b style="color:${r > 0 ? UP : r < 0 ? DN : FLAT}">${r > 0 ? "+" : ""}${r.toFixed(1)}%</b></span>`; }).join("");
      const gx = box.querySelector(".kc-x"); if (!gx || !geo) return;
      if (hover == null) { gx.style.display = "none"; return; }
      gx.style.display = ""; const xx = geo.x(i); gx.querySelector("line").setAttribute("x1", xx); gx.querySelector("line").setAttribute("x2", xx);
    }
    function draw() {
      const W = Math.round(box.clientWidth); if (W < 50) return;
      const L = 4, RT = 40, T = 10, B = 20, pH = H - T - B, N = dates.length;
      let lo = Infinity, hi = -Infinity; series.forEach(s => s.values.forEach(v => { if (v != null) { lo = Math.min(lo, v); hi = Math.max(hi, v); } }));
      lo = Math.min(lo, base); hi = Math.max(hi, base); const pad = (hi - lo) * 0.05 || 1; lo -= pad; hi += pad;
      const x = i => L + i * (W - L - RT) / (N - 1), y = v => T + (hi - v) * pH / (hi - lo);
      let g = ""; const tk = nice(lo, hi, 4);
      for (let v = Math.ceil(lo / tk) * tk; v <= hi; v += tk) g += `<line x1="${L}" x2="${W - RT}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" stroke="${v === base ? "#93a1b3" : "#2a3443"}" ${v === base ? 'stroke-dasharray="4 3"' : ""}/><text x="${W - RT + 5}" y="${(y(v) + 4).toFixed(1)}" fill="#93a1b3" font-size="11">${Math.round(v)}</text>`;
      let lastX = -1e9; dates.forEach((d, i) => { if (i && d.slice(5, 7) !== dates[i - 1].slice(5, 7) && x(i) - lastX > 50) { lastX = x(i);
        g += `<line x1="${x(i)}" x2="${x(i)}" y1="${T}" y2="${T + pH}" stroke="#2a3443" stroke-dasharray="2 4"/><text x="${x(i)}" y="${H - 4}" fill="#93a1b3" font-size="11" text-anchor="middle">${+d.slice(5, 7)}月</text>`; } });
      series.slice().sort((a, b) => (a.bold ? 1 : 0) - (b.bold ? 1 : 0)).forEach(s => {
        const pts = []; s.values.forEach((v, i) => { if (v != null) pts.push(x(i).toFixed(1) + "," + y(v).toFixed(1)); });
        g += `<polyline points="${pts.join(" ")}" fill="none" stroke="${s.color}" stroke-width="${s.bold ? 2.8 : 1.5}" opacity="${s.bold ? 1 : .85}" stroke-linejoin="round"/>`;
      });
      g += `<g class="kc-x" style="display:none"><line y1="${T}" y2="${T + pH}" stroke="#e6edf3" stroke-dasharray="3 3" opacity=".6"/></g><rect x="0" y="0" width="${W}" height="${H}" fill="transparent"/>`;
      box.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${opt.label || "比較走勢"}">${g}</svg>`;
      geo = {x};
      const svg = box.querySelector("svg"); svg.style.touchAction = "pan-y";
      const at = e => { const rc = svg.getBoundingClientRect(), px = (e.clientX - rc.left) * W / rc.width; return Math.max(0, Math.min(N - 1, Math.round((px - L) / (W - L - RT) * (N - 1)))); };
      const on = e => { clearTimeout(timer); hover = at(e); show(hover); }, off = () => { hover = null; show(N - 1); };
      svg.addEventListener("pointerdown", on);
      svg.addEventListener("pointermove", e => { if (e.pointerType === "mouse" || e.buttons || hover != null) on(e); });
      svg.addEventListener("pointerleave", e => { if (e.pointerType === "mouse") off(); });
      svg.addEventListener("pointerup", e => { if (e.pointerType !== "mouse") { clearTimeout(timer); timer = setTimeout(off, 3000); } });
      show(hover ?? N - 1);
    }
    draw();
    if (window.ResizeObserver) { let w0 = -1, t; new ResizeObserver(() => { const w = box.clientWidth; if (Math.abs(w - w0) > 2) { w0 = w; clearTimeout(t); t = setTimeout(draw, 60); } }).observe(box); }
  }

  // 各履約價未平倉：Call 往上（紅）、Put 往下（綠），標示現價與 Max Pain。Candle.oi(容器, chain, {height})
  function oi(el, ch, opt = {}) {
    if (!ch || !ch.strikes || !ch.strikes.length) { el.innerHTML = '<div style="color:#93a1b3;padding:16px;text-align:center">尚無未平倉資料</div>'; return; }
    const H = opt.height || 240, K = ch.strikes, C = ch.call_oi, P = ch.put_oi;
    el.innerHTML = '<div class="kc"><div class="mc-info"></div><div class="kc-svg"></div></div>';
    const info = el.querySelector(".mc-info"), box = el.querySelector(".kc-svg");
    let hover = null, timer = null, geo = null;
    const fk = v => v >= 1e4 ? (v / 1e4).toFixed(2) + " 萬" : Math.round(v).toLocaleString();
    function show(i) {
      info.innerHTML = i == null ? `<span class="mute">點選長條查看各履約價未平倉</span>`
        : `<b class="mc-d">履約價 $${K[i]}</b><span>Call <b style="color:${UP}">${fk(C[i])} 口</b></span><span>Put <b style="color:${DN}">${fk(P[i])} 口</b></span><span>P/C <b>${C[i] ? (P[i] / C[i]).toFixed(2) : "—"}</b></span>`;
      const hl = box.querySelector(".oi-hl"); if (!hl || !geo) return;
      if (i == null) { hl.style.display = "none"; return; }
      hl.style.display = ""; hl.setAttribute("x", geo.x(i) - geo.bw / 2 - 1);
    }
    function draw() {
      const W = Math.round(box.clientWidth); if (W < 50) return;
      const L = 4, RT = 44, T = 12, B = 22, mid = T + (H - T - B) / 2, half = (H - T - B) / 2 - 2, N = K.length;
      const mx = Math.max(...C, ...P) || 1, step = (W - L - RT) / N, bw = Math.max(2, step * 0.72);
      const x = i => L + step * (i + 0.5), kx = k => { // 依價格內插 x 座標
        if (k <= K[0]) return x(0); if (k >= K[N - 1]) return x(N - 1);
        const j = K.findIndex(v => v >= k); const a = K[j - 1], b = K[j]; return x(j - 1) + (k - a) / (b - a) * step; };
      let g = `<line x1="${L}" x2="${W - RT}" y1="${mid}" y2="${mid}" stroke="#2a3443"/>`;
      [[mx, "Call"], [mx, "Put"]].forEach(([v, t], k) => g += `<text x="${W - RT + 5}" y="${k ? mid + half : T + 8}" fill="#93a1b3" font-size="10.5">${fk(v)}</text>`);
      g += `<text x="${W - RT + 5}" y="${mid - 4}" fill="${UP}" font-size="10.5">Call</text><text x="${W - RT + 5}" y="${mid + 12}" fill="${DN}" font-size="10.5">Put</text>`;
      g += `<rect class="oi-hl" y="${T}" width="${bw + 2}" height="${half * 2 + 4}" fill="#e6edf3" opacity=".08" style="display:none"/>`;
      K.forEach((k, i) => {
        const hc = C[i] / mx * half, hp = P[i] / mx * half, xx = (x(i) - bw / 2).toFixed(1);
        if (hc > 0) g += `<rect x="${xx}" y="${(mid - hc).toFixed(1)}" width="${bw.toFixed(1)}" height="${hc.toFixed(1)}" fill="${UP}" opacity="${k === ch.call_wall ? 1 : .6}"/>`;
        if (hp > 0) g += `<rect x="${xx}" y="${mid}" width="${bw.toFixed(1)}" height="${hp.toFixed(1)}" fill="${DN}" opacity="${k === ch.put_wall ? 1 : .6}"/>`;
      });
      // X 軸：約每 6 個履約價標一次
      const every = Math.max(1, Math.ceil(N / Math.max(4, Math.floor((W - RT) / 46))));
      K.forEach((k, i) => { if (i % every === 0) g += `<text x="${x(i)}" y="${H - 5}" fill="#93a1b3" font-size="10.5" text-anchor="middle">${k}</text>`; });
      const vline = (k, col, lab, top) => { if (k == null) return ""; const xx = kx(k), right = xx > (W - RT) * 0.62;
        return `<line x1="${xx}" x2="${xx}" y1="${T}" y2="${T + half * 2 + 4}" stroke="${col}" stroke-width="1.5" stroke-dasharray="4 3"/><text x="${right ? xx - 4 : xx + 4}" y="${top}" fill="${col}" font-size="11" font-weight="700" text-anchor="${right ? "end" : "start"}" paint-order="stroke" stroke="#161c26" stroke-width="3">${lab}</text>`; };
      g += vline(ch.spot, "#58a6ff", `現價 ${(+ch.spot).toFixed(2)}`, T + 10) + vline(ch.max_pain, "#f0b429", `Max Pain ${ch.max_pain}`, T + 24);
      g += `<rect x="0" y="0" width="${W}" height="${H}" fill="transparent"/>`;
      box.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="各履約價未平倉量">${g}</svg>`;
      geo = {x, bw};
      const svg = box.querySelector("svg"); svg.style.touchAction = "pan-y";
      const at = e => { const rc = svg.getBoundingClientRect(), px = (e.clientX - rc.left) * W / rc.width; return Math.max(0, Math.min(N - 1, Math.floor((px - L) / step))); };
      const on = e => { clearTimeout(timer); hover = at(e); show(hover); }, off = () => { hover = null; show(null); };
      svg.addEventListener("pointerdown", on);
      svg.addEventListener("pointermove", e => { if (e.pointerType === "mouse" || e.buttons || hover != null) on(e); });
      svg.addEventListener("pointerleave", e => { if (e.pointerType === "mouse") off(); });
      svg.addEventListener("pointerup", e => { if (e.pointerType !== "mouse") { clearTimeout(timer); timer = setTimeout(off, 3000); } });
      show(hover);
    }
    draw();
    if (window.ResizeObserver) { let w0 = -1, t; new ResizeObserver(() => { const w = box.clientWidth; if (Math.abs(w - w0) > 2) { w0 = w; clearTimeout(t); t = setTimeout(draw, 60); } }).observe(box); }
  }

  // 沒有 OHLC 時，以收盤價序列退化成 K 棒（開＝前一日收盤）
  function fromCloses(h) {
    return (h || []).map((p, i, a) => { const o = i ? a[i - 1][1] : p[1]; return [p[0], o, Math.max(o, p[1]), Math.min(o, p[1]), p[1], null]; });
  }

  const css = `.kc{user-select:none;-webkit-user-select:none}
.kc-top{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:8px}
.kc-seg{display:flex;background:#1d2531;border-radius:10px;padding:3px;gap:3px}
.kc-seg button{font:inherit;font-size:13px;font-weight:600;color:#93a1b3;background:none;border:0;border-radius:8px;padding:0 12px;min-height:34px;cursor:pointer}
.kc-seg button.on{background:#161c26;color:#e6edf3;box-shadow:0 0 0 1px #2a3443}
.kc-ma{display:flex;gap:10px;font-size:12px;font-weight:600}
.kc-info{font-size:12.5px;font-variant-numeric:tabular-nums;margin-bottom:8px;border:1px solid #2a3443;border-radius:10px;overflow:hidden}
.kc-row{display:flex;align-items:baseline;gap:10px;padding:5px 10px;border-top:1px solid #2a3443}
.kc-lab{flex:0 0 38px;color:#93a1b3;font-size:11.5px;font-weight:700}
.kc-vals{display:flex;flex-wrap:wrap;gap:2px 14px;min-width:0}
.kc-vals>span{white-space:nowrap}
.kc-note{color:#93a1b3;font-size:11.5px}
@media(max-width:420px){.kc-info{font-size:12px}.kc-row{gap:6px;padding:5px 8px}.kc-lab{flex-basis:34px;font-size:11px}.kc-vals{gap:2px 7px}.kc-vals em{margin-right:2px;font-size:11px}}
@media(max-width:350px){.kc-row{flex-direction:column;align-items:flex-start;gap:1px}.kc-lab{flex-basis:auto}}
.kc-info em{font-style:normal;color:#93a1b3;margin-right:4px}
.kc-info .kc-d{font-weight:700;padding:6px 10px;background:#1d2531}
.lc-info{display:flex;flex-wrap:wrap;gap:2px 14px;font-size:12.5px;font-variant-numeric:tabular-nums;margin-bottom:6px;min-height:20px}
.mc-info{display:flex;flex-wrap:wrap;gap:3px 12px;font-size:12.5px;font-variant-numeric:tabular-nums;margin-bottom:6px;min-height:20px;align-items:center}
.mc-info .mc-d{width:100%}
.mc-info i{display:inline-block;width:10px;height:3px;border-radius:2px;margin-right:4px;vertical-align:3px}
.cds-d{margin-top:12px;border-top:1px solid #2a3443}
.cds-d>summary{list-style:none;cursor:pointer;display:flex;align-items:center;gap:8px;min-height:44px;font-weight:700;font-size:14px;color:#e6edf3}
.cds-d>summary::-webkit-details-marker{display:none}
.cds-d>summary::before{content:"▸";color:#f0b429;transition:transform .2s}
.cds-d[open]>summary::before{transform:rotate(90deg)}
.cds-d>summary small{font-weight:400;color:#93a1b3;margin-left:auto}
.cds-src{font-size:11.5px;color:#93a1b3;margin-top:6px;line-height:1.5}
.kc-svg{width:100%;overflow:hidden}.kc-svg svg{display:block;cursor:crosshair}`;
  const st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);

  window.Candle = {mount, fromCloses, line, multi, oi};
})();
