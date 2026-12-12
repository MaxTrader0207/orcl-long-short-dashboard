#!/usr/bin/env python3
"""ORCL 多空 Dashboard 後端：抓取行情／基本面／籌碼面，輸出 docs/data/data.json。

用法：
    python backend/fetch_data.py            # 線上抓取（GitHub Actions 每日執行）
    python backend/fetch_data.py --offline  # 不連網，只把 config/ 重新併入既有 data.json

設計原則：任何一項抓取失敗都不中斷，沿用上一版 data.json 的舊值，
並在 data.json 的 errors 欄位記錄，前端會顯示提示。
"""
from __future__ import annotations

import json
import math
import sys
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from backup_sources import backup_daily, last_closed_session, nasdaq_option_oi, oi_session, sessions_behind  # noqa: E402
import extras  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "docs" / "data" / "data.json"
OI_HIST = ROOT / "docs" / "data" / "oi_history.json"
OI_KEEP_DAYS = 45
OI_MIN_CHANGED = 0.15  # 有成交的履約價中，未平倉有變動的比例低於此值，視為資料源尚未更新（與前一份相同）
OI_DROP_RATIO = 0.5   # 單一到期日 Call 或 Put 總量比前一份快照掉超過一半，視為資料源更新中途的部分歸零
EXPECTED = None       # 最近一個已收盤交易日；比它新的 K 棒是盤中資料，一律捨棄
CFG_INSTRUMENTS = ROOT / "config" / "instruments.json"
CFG_MANUAL = ROOT / "config" / "manual.json"
CFG_ANALYSIS = ROOT / "config" / "analysis.json"
UNDERLYING = "ORCL"
HISTORY_DAYS = 30


def load(path: Path, default):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return default


def num(v):
    """轉成可序列化的數字；NaN/None/非數字 → None。"""
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return None if math.isnan(f) or math.isinf(f) else f


def keep(new: dict, old: dict) -> dict:
    """new 中為 None 的欄位沿用 old 的值。"""
    merged = dict(old or {})
    merged.update({k: v for k, v in (new or {}).items() if v is not None})
    return merged


def closed_only(hist):
    """移除比最近收盤日還新的列（盤中尚未收盤的 K 棒）。"""
    if EXPECTED is None or hist is None or hist.empty:
        return hist
    return hist[[d.strftime("%Y-%m-%d") <= EXPECTED for d in hist.index]]


def fetch_quote(yf, ticker: str) -> dict:
    """單一標的的最新價、漲跌、量、規模、費用率。"""
    tk = yf.Ticker(ticker)
    # Yahoo 偶爾會回傳收盤價為空的最新一列（資料尚未定稿），先剔除
    hist = closed_only(tk.history(period="5d", auto_adjust=False).dropna(subset=["Close"]))
    out: dict = {}
    if len(hist) >= 1:
        last = hist.iloc[-1]
        out["price"] = num(last["Close"])
        out["volume"] = num(last["Volume"])
        out["asof"] = hist.index[-1].strftime("%Y-%m-%d")
        if len(hist) >= 2:
            prev = num(hist.iloc[-2]["Close"])
            if prev:
                out["change"] = out["price"] - prev
                out["change_pct"] = (out["price"] / prev - 1) * 100
    try:
        info = tk.info or {}
    except Exception:
        info = {}
    out["aum"] = num(info.get("totalAssets"))
    exp = num(info.get("netExpenseRatio") or info.get("annualReportExpenseRatio"))
    out["expense"] = exp
    out["_info"] = info
    return out


def fetch_underlying(yf) -> dict:
    tk = yf.Ticker(UNDERLYING)
    res: dict = {}

    hist = closed_only(tk.history(period="1y", auto_adjust=False).dropna(subset=["Close"]))
    closes = hist["Close"].dropna()
    last, prev = num(closes.iloc[-1]), num(closes.iloc[-2])
    year = closes.index[-1].year
    before = closes[closes.index.year < year]
    info = tk.info or {}
    res["quote"] = {
        "price": last,
        "change": last - prev,
        "change_pct": (last / prev - 1) * 100,
        "prev_close": prev,
        "asof": closes.index[-1].strftime("%Y-%m-%d"),
        "volume": num(hist["Volume"].iloc[-1]),
        "avg_volume": num(info.get("averageVolume")),
        "market_cap": num(info.get("marketCap")),
        "shares_out": num(info.get("sharesOutstanding")),
        "high52": num(info.get("fiftyTwoWeekHigh")) or num(hist["High"].max()),
        "low52": num(info.get("fiftyTwoWeekLow")) or num(hist["Low"].min()),
        "pe": num(info.get("trailingPE")),
        "forward_pe": num(info.get("forwardPE")),
        "ps": num(info.get("priceToSalesTrailing12Months")),
        "eps": num(info.get("trailingEps")),
        "div_rate": num(info.get("dividendRate")),
        "div_yield": (num(info.get("dividendRate")) / last * 100) if num(info.get("dividendRate")) and last else None,
        "ytd_pct": ((last / num(before.iloc[-1]) - 1) * 100) if len(before) else None,
    }
    res["history"] = [[d.strftime("%Y-%m-%d"), round(float(c), 2)] for d, c in closes.tail(HISTORY_DAYS).items()]
    ohlc = hist[["Open", "High", "Low", "Close", "Volume"]].dropna()
    res["ohlc"] = [[d.strftime("%Y-%m-%d"), round(float(r.Open), 2), round(float(r.High), 2), round(float(r.Low), 2),
                    round(float(r.Close), 2), int(r.Volume)] for d, r in ohlc.iterrows()]

    res["analyst"] = {
        "target_mean": num(info.get("targetMeanPrice")),
        "target_low": num(info.get("targetLowPrice")),
        "target_high": num(info.get("targetHighPrice")),
        "count": num(info.get("numberOfAnalystOpinions")),
        "rating": info.get("recommendationKey"),
    }

    def pct(key):
        v = num(info.get(key))
        return v * 100 if v is not None else None

    res["ownership"] = {"inst_pct": pct("heldPercentInstitutions"), "insider_pct": pct("heldPercentInsiders")}
    try:
        ih = tk.institutional_holders
        res["ownership"]["top_holders"] = [
            {"name": str(r.get("Holder")), "shares": num(r.get("Shares")), "pct": (num(r.get("pctHeld")) or 0) * 100}
            for _, r in ih.head(8).iterrows()
        ]
    except Exception:
        pass

    def ts(key):
        v = num(info.get(key))
        return datetime.fromtimestamp(v, tz=timezone.utc).strftime("%Y-%m-%d") if v else None

    res["short"] = {
        "shares": num(info.get("sharesShort")),
        "prior_shares": num(info.get("sharesShortPriorMonth")),
        "pct_float": pct("shortPercentOfFloat"),
        "pct_out": pct("sharesPercentSharesOut"),
        "days_to_cover": num(info.get("shortRatio")),
        "asof": ts("dateShortInterest"),
    }

    res["options"] = fetch_options(tk, last)
    return res


_SNAP: dict = {}
_OI_SRC: dict = {}


def snap_chain(c, p) -> dict:
    """單一到期日的各履約價未平倉、最後成交價與成交量（供每日快照比較變化）。"""
    def side(df):
        return {str(num(r["strike"])): [int(num(r["openInterest"]) or 0), num(r["lastPrice"]), int(num(r["volume"]) or 0)]
                for _, r in df.iterrows()}
    return {"call": side(c), "put": side(p)}


def _side_total(snap: dict, side: str) -> int:
    return sum(v[0] or 0 for v in snap.get(side, {}).values())


def save_oi_snapshot(ohlc: list, notes: list) -> str | None:
    """把目前的各到期日未平倉存成快照，以「未平倉所屬交易日」為鍵，保留近 OI_KEEP_DAYS 天。

    - 資料源更新中（紐約交易日 05:00–09:30）不存
    - 任一到期日的 Call 或 Put 總量比前一份快照掉超過一半：該到期日不採用（沿用既有的值或略過）
    - 股價記錄為該交易日的收盤價
    """
    session = oi_session()
    if not _SNAP:
        return None
    if session is None:
        notes.append("未平倉：資料源更新中（紐約 05:00–09:30），本次不存快照")
        return None
    hist = load(OI_HIST, {"snapshots": {}})
    snaps = hist.setdefault("snapshots", {})
    prev_key = max((k for k in snaps if k < session), default=None)
    prev = snaps[prev_key]["expiries"] if prev_key else {}
    existing = (snaps.get(session) or {}).get("expiries", {})
    if prev and session not in snaps:
        tot = chg = 0
        for exp, snap in _SNAP.items():
            for side in ("call", "put"):
                for k, v in snap.get(side, {}).items():
                    pv = prev.get(exp, {}).get(side, {}).get(k)
                    if pv is not None and (v[2] or 0) > 0:
                        tot += 1
                        chg += (v[0] or 0) != (pv[0] or 0)
        if tot >= 20 and chg / tot < OI_MIN_CHANGED:
            notes.append(f"未平倉：與 {prev_key} 幾乎相同（{chg}/{tot} 個有成交的合約有變動），資料源尚未更新，本次不存 {session}")
            return None
    good, rejected = {}, []
    for exp, snap in _SNAP.items():
        bad = [s for s in ("call", "put") if exp in prev and _side_total(prev[exp], s) > 1000
               and _side_total(snap, s) < _side_total(prev[exp], s) * OI_DROP_RATIO]
        if bad:
            rejected.append(f"{exp} {'/'.join(bad)}")
            if exp in existing:
                good[exp] = existing[exp]
        else:
            good[exp] = snap
    if rejected:
        notes.append(f"未平倉：{session} 以下到期日疑似部分歸零，未採用：{'、'.join(rejected)}")
    if not good:
        return None
    close = {r[0]: r[4] for r in (ohlc or [])}.get(session)
    srcs = sorted(set(_OI_SRC.get(e, "Yahoo") for e in good))
    snaps[session] = {"spot": close, "expiries": good, "rejected": rejected, "source": "/".join(srcs),
                      "saved_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")}
    keep = sorted(hist["snapshots"])[-OI_KEEP_DAYS:]
    hist["snapshots"] = {k: hist["snapshots"][k] for k in keep}
    OI_HIST.write_text(json.dumps(hist, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    return session


def fetch_options(tk, spot) -> dict:
    """彙總全部到期日的 Call/Put 未平倉與成交量，並列出未平倉最大的到期日前幾大合約。"""
    call_oi = put_oi = call_vol = put_vol = 0.0
    per_exp = {}
    for exp in list(tk.options):
        try:
            ch = tk.option_chain(exp)
        except Exception:
            continue
        c, p = ch.calls.copy(), ch.puts.copy()
        # 未平倉改用 Nasdaq（較新）；抓不到才用 Yahoo
        if exp <= (datetime.now(timezone.utc) + timedelta(days=70)).strftime("%Y-%m-%d"):
            try:
                nq = nasdaq_option_oi(UNDERLYING, exp)
                for df, side in ((c, "call"), (p, "put")):
                    df["openInterest"] = [nq[side].get(str(float(k)), [None])[0] for k in df["strike"]]
                _OI_SRC[exp] = "Nasdaq"
            except Exception:  # noqa: BLE001
                _OI_SRC[exp] = "Yahoo"
        coi, poi = c["openInterest"].fillna(0).sum(), p["openInterest"].fillna(0).sum()
        call_oi += coi
        put_oi += poi
        call_vol += c["volume"].fillna(0).sum()
        put_vol += p["volume"].fillna(0).sum()
        per_exp[exp] = (coi + poi, c, p)
    _SNAP.clear()
    for e2, (_, c2, p2) in per_exp.items():
        if e2 <= (datetime.now(timezone.utc) + timedelta(days=70)).strftime("%Y-%m-%d"):
            _SNAP[e2] = snap_chain(c2, p2)
    # Yahoo 在美股開盤前會把未平倉量歸零；數字不合理時視為沒抓到，沿用上一版
    if not per_exp or call_oi + put_oi < 10000 or call_oi == 0 or put_oi == 0:
        return {}
    exp, (_, c, p) = max(per_exp.items(), key=lambda kv: kv[1][0])
    rows = []
    for typ, df in (("Call", c), ("Put", p)):
        for _, r in df.nlargest(4, "openInterest").iterrows():
            rows.append({"type": typ, "strike": num(r["strike"]), "oi": num(r["openInterest"]),
                         "last": num(r["lastPrice"]), "iv": (num(r["impliedVolatility"]) or 0) * 100})
    rows.sort(key=lambda r: -(r["oi"] or 0))
    chain = None
    try:
        chain = extras.max_pain(c, p, spot, exp)
    except Exception:  # noqa: BLE001
        pass
    atm_iv = None
    try:
        atm = c.iloc[(c["strike"] - spot).abs().argsort()[:1]]
        atm_iv = num(atm["impliedVolatility"].iloc[0]) * 100
        if atm_iv < 1:
            atm_iv = None
    except Exception:
        pass
    return {
        "total_oi": call_oi + put_oi, "call_oi": call_oi, "put_oi": put_oi,
        "pc_oi": put_oi / call_oi if call_oi else None,
        "pc_vol": put_vol / call_vol if call_vol else None,
        "top_expiry": exp, "top": rows[:6], "atm_iv": atm_iv, "chain": chain,
        "asof": datetime.now(timezone.utc).strftime("%Y-%m-%d"),
    }


CDS_CSV = "https://irates.today/name/oracle.csv"


def fetch_cds_history() -> list:
    """ORCL 5 年期 CDS 近一年日資料（SEC 公開交換交易紀錄，由 irates.today 整理）。

    為成交價（print）而非報價；沒有 5 年期成交的日子在 CSV 中為空白，直接略過。
    """
    req = urllib.request.Request(CDS_CSV, headers={"User-Agent": "Mozilla/5.0 (orcl-long-short-dashboard)"})
    text = urllib.request.urlopen(req, timeout=30).read().decode("utf-8", "replace")
    cutoff = (datetime.now(timezone.utc) - timedelta(days=366)).strftime("%Y-%m-%d")
    lines = [ln for ln in text.splitlines() if ln.strip() and not ln.startswith("#")]
    header = [h.strip() for h in lines[0].split(",")]
    di, vi = header.index("date"), header.index("cds_5y_bp")
    out = []
    for ln in lines[1:]:
        cols = ln.split(",")
        if len(cols) <= vi or len(cols[di]) != 10 or cols[di] < cutoff:
            continue
        v = num(cols[vi])
        if v is not None:
            out.append([cols[di], round(v, 1)])
    out.sort()
    if len(out) < 20:
        raise ValueError(f"CDS 資料筆數過少（{len(out)}）")
    return out


def patch_underlying(market: dict, expected: str, notes: list, errors: list) -> None:
    """Yahoo 的 ORCL 缺最新交易日時，用備援來源補上較新的日線，並重算報價欄位。"""
    q = market.get("quote") or {}
    if sessions_behind(q.get("asof"), expected) == 0:
        return
    try:
        rows, src = backup_daily(UNDERLYING)
    except Exception as e:  # noqa: BLE001
        errors.append(f"{UNDERLYING} 備援來源也無法取得：{e}")
        return
    ohlc = market.get("ohlc") or []
    last = ohlc[-1][0] if ohlc else (q.get("asof") or "")
    new = [r for r in rows if r[0] > last and r[0] <= expected]
    if not new:
        notes.append(f"{UNDERLYING}：備援來源（{src}）也尚無 {expected} 資料")
        return
    ohlc.extend([[r[0]] + [round(v, 2) if isinstance(v, float) else v for v in r[1:]] for r in new])
    market["ohlc"] = ohlc
    hist = market.get("history") or []
    hist.extend([[r[0], round(r[4], 2)] for r in new])
    market["history"] = hist[-30:]
    prev, cur = ohlc[-2][4], ohlc[-1]
    q.update({"price": cur[4], "prev_close": prev, "change": cur[4] - prev, "change_pct": (cur[4] / prev - 1) * 100,
              "asof": cur[0], "volume": cur[5] or q.get("volume")})
    if q.get("low52") is not None:
        q["low52"] = min(q["low52"], min(r[3] for r in new if r[3]))
    if q.get("high52") is not None:
        q["high52"] = max(q["high52"], max(r[2] for r in new if r[2]))
    if q.get("shares_out"):
        q["market_cap"] = q["shares_out"] * cur[4]
    market["quote"] = q
    notes.append(f"{UNDERLYING}：Yahoo 缺 {', '.join(r[0] for r in new)}，已由 {src} 補上")


def patch_instrument(t: str, qd: dict, expected: str, notes: list) -> dict:
    """單一 ETF 缺最新交易日時以備援來源補價。失敗就維持原樣（之後沿用舊值）。"""
    if sessions_behind(qd.get("asof"), expected) == 0:
        return qd
    try:
        rows, src = backup_daily(t)
    except Exception:  # noqa: BLE001
        return qd
    rows = [r for r in rows if r[0] <= expected]
    if len(rows) < 2 or (qd.get("asof") and rows[-1][0] <= qd["asof"]):
        return qd
    prev, cur = rows[-2][4], rows[-1]
    notes.append(f"{t}：由 {src} 補上 {cur[0]}")
    return {**qd, "price": cur[4], "change": cur[4] - prev, "change_pct": (cur[4] / prev - 1) * 100,
            "volume": cur[5] or qd.get("volume"), "asof": cur[0], "src": src}


def run_extras(yf, market: dict, errors: list) -> None:
    """進階分析；任一項失敗只記錄錯誤，前端沿用上一版。"""
    cfg = load(CFG_ANALYSIS, {})
    manual = load(CFG_MANUAL, {})
    timing = cfg.get("earnings_timing", "amc")
    spot = (market.get("quote") or {}).get("price")
    tk = yf.Ticker(UNDERLYING)
    earn = (manual.get("next_event") or {}).get("date")
    market["earnings"] = {}
    if earn and spot and earn >= datetime.now(timezone.utc).strftime("%Y-%m-%d"):
        try:
            market["earnings"]["next"] = extras.expected_move(tk, spot, earn, timing)
        except Exception as e:  # noqa: BLE001
            errors.append(f"財報預期波動計算失敗：{e}")
    try:
        market["earnings"]["history"] = extras.earnings_history(tk, timing)
    except Exception as e:  # noqa: BLE001
        errors.append(f"歷史財報反應抓取失敗：{e}")
    try:
        market["lev_tracking"] = extras.lev_tracking(yf, UNDERLYING, [tuple(x) for x in cfg.get("lev_funds", [])], cfg.get("lev_sessions", 21))
    except Exception as e:  # noqa: BLE001
        errors.append(f"槓桿 ETF 追蹤計算失敗：{e}")
    try:
        market["peers"] = extras.peers(yf, UNDERLYING, cfg.get("peers", []), cfg.get("peer_names", {}))
    except Exception as e:  # noqa: BLE001
        errors.append(f"相關股比較抓取失敗：{e}")
    try:
        market["short_hist_new"], _src = extras.short_interest_history(UNDERLYING)
    except Exception as e:  # noqa: BLE001
        errors.append(f"空單歷史抓取失敗：{e}")


def build(market: dict, old: dict, errors: list, source: str) -> dict:
    """把行情資料與 config/ 的設定合併成前端使用的單一 JSON。"""
    meta = load(CFG_INSTRUMENTS, [])
    manual = load(CFG_MANUAL, {})
    old_inst = {i["ticker"]: i for i in old.get("instruments", [])}
    new_inst = market.get("instruments", {})
    market_keys = ("price", "change", "change_pct", "volume", "aum", "expense", "asof", "price_note", "src")
    instruments = []
    for m in meta:
        t = m["ticker"]
        prev = {k: old_inst.get(t, {}).get(k) for k in market_keys}
        fresh = new_inst.get(t, {})
        if fresh.get("price") is not None:
            prev["price_note"] = None  # 有新報價就清掉種子資料的備註
        instruments.append({**m, **keep(fresh, prev)})
    data = {
        "updated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "source": source,
        "errors": errors,
        "instruments": instruments,
        "manual": manual,
    }
    for key in ("quote", "analyst", "ownership", "short", "options"):
        data[key] = keep(market.get(key, {}), old.get(key, {}))
    data["history"] = market.get("history") or old.get("history", [])
    data["ohlc"] = market.get("ohlc") or old.get("ohlc", [])
    data["cds_history"] = market.get("cds_history") or old.get("cds_history", [])
    oe = old.get("earnings", {})
    ne = market.get("earnings", {})
    data["earnings"] = {"next": ne.get("next") or oe.get("next"), "history": ne.get("history") or oe.get("history", [])}
    # 財報日已過就不再顯示舊的預期波動
    nxt = (manual.get("next_event") or {}).get("date")
    if data["earnings"]["next"] and nxt and data["earnings"]["next"].get("earn_date") != nxt:
        data["earnings"]["next"] = None
    for k in ("lev_tracking", "peers"):
        data[k] = market.get(k) or old.get(k)
    data["short_history"] = extras.merge_short_history(old.get("short_history", []), market.get("short_hist_new", []), data.get("short", {}))
    return data


def main() -> int:
    old = load(OUT, {})
    errors: list = []
    notes: list = []
    market: dict = {}
    offline = "--offline" in sys.argv
    expected = last_closed_session()
    global EXPECTED
    EXPECTED = expected

    if not offline:
        import yfinance as yf

        try:
            market.update(fetch_underlying(yf))
        except Exception as e:  # noqa: BLE001
            errors.append(f"{UNDERLYING} 主資料抓取失敗：{e}")
        if market.get("quote"):
            patch_underlying(market, expected, notes, errors)
        try:
            market["cds_history"] = fetch_cds_history()
        except Exception as e:  # noqa: BLE001
            errors.append(f"CDS 歷史抓取失敗：{e}")
        run_extras(yf, market, errors)
        market["instruments"] = {}
        for m in load(CFG_INSTRUMENTS, []):
            t = m["ticker"]
            try:
                q = fetch_quote(yf, t)
                q.pop("_info", None)
                q = patch_instrument(t, q, expected, notes)
                if q.get("price") is None:
                    errors.append(f"{t} 無報價（沿用舊值）")
                market["instruments"][t] = q
            except Exception as e:  # noqa: BLE001
                errors.append(f"{t} 抓取失敗：{e}")

    data = build(market, old, errors, "offline" if offline else "yfinance")
    if offline or not market.get("quote"):  # 沒抓到新行情就不更新時間戳，避免舊資料看起來像新的
        data["updated_at"] = old.get("updated_at", data["updated_at"])
        data["source"] = old.get("source", "seed")
    # 資料新鮮度：主標的與各 ETF 落後最近收盤日幾個交易日
    q_asof = data.get("quote", {}).get("asof")
    lag_inst = {i["ticker"]: sessions_behind(i.get("asof"), expected) for i in data["instruments"] if i.get("price") is not None}
    data["freshness"] = {
        "expected": expected, "asof": q_asof, "lag": sessions_behind(q_asof, expected),
        "stale_instruments": sorted(t for t, n in lag_inst.items() if n >= 1),
        "notes": notes if not offline else old.get("freshness", {}).get("notes", []),
        "checked_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    if not offline and market.get("options"):
        # 快照日期為未平倉所屬的交易日（見 backup_sources.oi_session）
        saved = save_oi_snapshot(data.get("ohlc", []), notes)
        if saved:
            print(f"oi snapshot saved for {saved}: {len(_SNAP)} expiries")
    print(f"wrote {OUT.relative_to(ROOT)}  instruments={len(data['instruments'])}  errors={len(errors)}")
    for e in errors:
        print("  !", e)
    for n in notes:
        print("  ·", n)
    print(f"freshness: expected={expected} asof={q_asof} lag={data['freshness']['lag']} stale={data['freshness']['stale_instruments']}")
    # 主標的完全沒有資料才視為失敗，讓 Actions 亮紅燈
    return 0 if data.get("quote", {}).get("price") is not None else 1


if __name__ == "__main__":
    sys.exit(main())
