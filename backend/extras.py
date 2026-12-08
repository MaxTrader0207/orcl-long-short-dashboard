"""進階分析：財報預期波動、Max Pain／Put-Call 牆、槓桿 ETF 追蹤、相關股比較、空單歷史。

每個函式各自獨立，失敗時由呼叫端記錄錯誤並沿用上一版資料。
"""
from __future__ import annotations

import json
import math
from datetime import date, datetime, timedelta, timezone

from backup_sources import NY, _get, is_trading_day


def _n(v):
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return None if math.isnan(f) or math.isinf(f) else f


def _mid(row) -> float | None:
    """選擇權價格：有買賣報價取中價，否則用最後成交價。"""
    b, a, last = _n(row.get("bid")), _n(row.get("ask")), _n(row.get("lastPrice"))
    if b and a and a >= b > 0:
        return (a + b) / 2
    return last if last and last > 0 else None


# ---------------------------------------------------------------- Max Pain 與 Put/Call 牆
def max_pain(c, p, spot: float, expiry: str) -> dict:
    """c、p 為 yfinance 的 calls／puts DataFrame。"""
    co = {float(k): float(v) for k, v in zip(c["strike"], c["openInterest"].fillna(0))}
    po = {float(k): float(v) for k, v in zip(p["strike"], p["openInterest"].fillna(0))}
    strikes = sorted(set(co) | set(po))
    if not strikes or sum(co.values()) + sum(po.values()) < 1000:
        raise ValueError("未平倉資料不足")

    def payout(s):
        return sum(oi * max(0.0, s - k) for k, oi in co.items()) + sum(oi * max(0.0, k - s) for k, oi in po.items())

    pain = [(payout(s), s) for s in strikes]
    mp = min(pain)[1]
    call_wall = max(co.items(), key=lambda kv: kv[1])[0]
    put_wall = max(po.items(), key=lambda kv: kv[1])[0]
    # 圖表只保留現價 ±60% 內的履約價
    lo, hi = spot * 0.4, spot * 1.6
    ks = [k for k in strikes if lo <= k <= hi]
    return {
        "expiry": expiry, "max_pain": mp, "call_wall": call_wall, "put_wall": put_wall,
        "call_wall_oi": co[call_wall], "put_wall_oi": po[put_wall], "spot": spot,
        "strikes": ks, "call_oi": [co.get(k, 0) for k in ks], "put_oi": [po.get(k, 0) for k in ks],
    }


# ---------------------------------------------------------------- 財報預期波動
def first_expiry_after(expiries: list, earn: str, timing: str) -> str | None:
    """盤後公布（amc）需選財報日之後的到期日；盤前（bmo）可選當天。"""
    for e in sorted(expiries):
        if (e > earn) if timing == "amc" else (e >= earn):
            return e
    return None


def expected_move(tk, spot: float, earn: str, timing: str = "amc") -> dict:
    exp = first_expiry_after(list(tk.options), earn, timing)
    if not exp:
        raise ValueError("找不到財報後的到期日")
    ch = tk.option_chain(exp)
    c, p = ch.calls, ch.puts
    k = float(c.iloc[(c["strike"] - spot).abs().argsort()[:1]]["strike"].iloc[0])
    cr, pr = c[c["strike"] == k], p[p["strike"] == k]
    if cr.empty or pr.empty:
        raise ValueError("價平履約價缺 Call 或 Put")
    cm, pm = _mid(cr.iloc[0].to_dict()), _mid(pr.iloc[0].to_dict())
    if not cm or not pm:
        raise ValueError("價平合約沒有報價")
    straddle = cm + pm
    days = (date.fromisoformat(exp) - date.fromisoformat(earn)).days
    return {
        "earn_date": earn, "timing": timing, "expiry": exp, "days_after": days, "spot": spot, "strike": k,
        "call": round(cm, 2), "put": round(pm, 2), "straddle": round(straddle, 2),
        "move_pct": straddle / spot * 100, "lo": spot - straddle, "hi": spot + straddle,
        "iv": (_n(cr.iloc[0]["impliedVolatility"]) or 0) * 100,
        "priced_by": "mid" if _n(cr.iloc[0].get("bid")) else "last",
    }


def earnings_history(tk, timing: str = "amc", n: int = 8) -> list:
    """過去 n 季財報：EPS 預估／實際／驚喜，與公布後第一個交易日的股價反應。"""
    ed = tk.get_earnings_dates(limit=n + 8)
    if ed is None or ed.empty:
        raise ValueError("無財報日資料")
    closes = tk.history(period="3y", auto_adjust=False)["Close"].dropna()
    cd = [d.strftime("%Y-%m-%d") for d in closes.index]
    cv = [float(v) for v in closes.values]
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    out = []
    for ts, r in ed.sort_index().iterrows():
        rep = _n(r.get("Reported EPS"))
        t = ts.tz_convert(NY) if ts.tzinfo else ts
        d = t.strftime("%Y-%m-%d")
        if rep is None or d >= today:
            continue
        amc = timing == "amc" if t.hour == 0 else t.hour >= 12
        # amc：當日收盤 → 下一交易日收盤；bmo：前一交易日收盤 → 當日收盤
        if amc:
            i0 = max((i for i, x in enumerate(cd) if x <= d), default=None)
            i1 = i0 + 1 if i0 is not None and i0 + 1 < len(cd) else None
        else:
            i1 = next((i for i, x in enumerate(cd) if x >= d), None)
            i0 = i1 - 1 if i1 else None
        if i0 is None or i1 is None:
            continue
        est = _n(r.get("EPS Estimate"))
        out.append({
            "date": d, "eps_est": est, "eps_act": rep,
            "surprise_pct": _n(r.get("Surprise(%)")),
            "ref_date": cd[i0], "ref_close": round(cv[i0], 2), "next_date": cd[i1], "next_close": round(cv[i1], 2),
            "move_pct": (cv[i1] / cv[i0] - 1) * 100,
        })
    out = out[-n:]
    if not out:
        raise ValueError("無可計算的歷史財報")
    return out


# ---------------------------------------------------------------- 槓桿 ETF 追蹤
def lev_tracking(yf, underlying: str, funds: list, sessions: int = 21) -> dict:
    """funds：[(ticker, leverage), ...]。比較近 N 個交易日的實際報酬與理論報酬。"""
    tickers = [underlying] + [t for t, _ in funds]
    px = yf.download(tickers, period="3mo", auto_adjust=True, progress=False, threads=False)["Close"]
    base = px[underlying].dropna()
    rows = []
    for t, lev in funds:
        if t not in px:
            continue
        s = px[t].dropna()
        idx = base.index.intersection(s.index)[-(sessions + 1):]
        if len(idx) < 6:
            continue
        b, f = base.loc[idx], s.loc[idx]
        u_ret = float(b.iloc[-1] / b.iloc[0] - 1)
        actual = float(f.iloc[-1] / f.iloc[0] - 1)
        daily = 1.0
        for r in b.pct_change().dropna():
            daily *= 1 + lev * float(r)
        rows.append({
            "ticker": t, "lev": lev, "from": idx[0].strftime("%Y-%m-%d"), "to": idx[-1].strftime("%Y-%m-%d"),
            "sessions": len(idx) - 1, "underlying": u_ret * 100, "simple": lev * u_ret * 100,
            "theory": (daily - 1) * 100, "actual": actual * 100,
            "decay": (daily - 1 - lev * u_ret) * 100,      # 純粹因每日再平衡（複利）造成的偏離
            "other": (actual - (daily - 1)) * 100,          # 費用、借券、追蹤誤差等其他偏離
        })
    if not rows:
        raise ValueError("槓桿 ETF 無可用價格")
    return {"rows": rows, "sessions": sessions}


# ---------------------------------------------------------------- 相關股比較
def peers(yf, underlying: str, tickers: list, names: dict) -> dict:
    allt = [underlying] + tickers
    px = yf.download(allt, period="1y", auto_adjust=True, progress=False, threads=False)["Close"].dropna(how="all")
    last_year = px.index[-1].year
    rows = []

    def ret(s, n):
        s = s.dropna()
        return float((s.iloc[-1] / s.iloc[-1 - n] - 1) * 100) if len(s) > n else None

    for t in allt:
        if t not in px:
            continue
        s = px[t].dropna()
        if s.empty:
            continue
        prior = s[s.index.year < last_year]
        rows.append({
            "ticker": t, "name": names.get(t, t), "price": float(s.iloc[-1]), "asof": s.index[-1].strftime("%Y-%m-%d"),
            "r1d": ret(s, 1), "r5d": ret(s, 5), "r1m": ret(s, 21), "r3m": ret(s, 63),
            "ytd": float((s.iloc[-1] / prior.iloc[-1] - 1) * 100) if len(prior) else None,
        })
    # 近 3 個月走勢（起點 = 100）
    tail = px.tail(64)
    series = {}
    for t in allt:
        if t in tail and tail[t].notna().sum() > 10:
            s = tail[t].ffill()
            first = s.dropna().iloc[0]
            series[t] = [None if math.isnan(v) else round(float(v / first * 100), 2) for v in s.values]
    peer_rows = [r for r in rows if r["ticker"] != underlying]
    me = next((r for r in rows if r["ticker"] == underlying), None)
    verdict = {}
    for k in ("r5d", "r1m", "r3m"):
        vals = [r[k] for r in peer_rows if r[k] is not None]
        if me and me.get(k) is not None and vals:
            avg = sum(vals) / len(vals)
            verdict[k] = {"orcl": me[k], "peer_avg": float(avg), "gap": float(me[k] - avg)}
    return {"rows": rows, "dates": [d.strftime("%Y-%m-%d") for d in tail.index], "series": series, "verdict": verdict}


# ---------------------------------------------------------------- 空單歷史
def nasdaq_short_interest(ticker: str) -> list:
    """Nasdaq 公布的空單歷史：[[結算日, 空單股數, 回補天數, 日均量], ...]（由舊到新）。"""
    js = json.loads(_get(f"https://api.nasdaq.com/api/quote/{ticker}/short-interest?assetClass=stocks",
                         {"Accept": "application/json", "Origin": "https://www.nasdaq.com", "Referer": "https://www.nasdaq.com/"}))
    rows = ((((js or {}).get("data") or {}).get("shortInterestTable") or {}).get("rows")) or []
    out = []
    for r in rows:
        m, d, y = r["settlementDate"].split("/")
        si = _n(str(r.get("interest", "")).replace(",", ""))
        if si:
            out.append([f"{y}-{m}-{d}", int(si), _n(r.get("daysToCover")), _n(str(r.get("avgDailyShareVolume", "")).replace(",", ""))])
    if not out:
        raise ValueError("Nasdaq 無空單資料")
    return sorted(out)


def finra_short_interest(ticker: str) -> list:
    """FINRA 公開資料 API（consolidatedShortInterest）：含 NYSE 個股，每月兩次結算。"""
    import urllib.request
    # 注意：FINRA 只允許在指定 settlementDate 等於某值時排序，因此改用日期區間篩選、自行排序
    start = (datetime.now(timezone.utc) - timedelta(days=730)).strftime("%Y-%m-%d")
    end = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    body = json.dumps({
        "compareFilters": [{"compareType": "equal", "fieldName": "symbolCode", "fieldValue": ticker.upper()}],
        "dateRangeFilters": [{"fieldName": "settlementDate", "startDate": start, "endDate": end}],
        "limit": 200,
    }).encode()
    req = urllib.request.Request("https://api.finra.org/data/group/otcMarket/name/consolidatedShortInterest", data=body, method="POST",
                                 headers={"Content-Type": "application/json", "Accept": "application/json", "User-Agent": "Mozilla/5.0"})
    rows = json.loads(urllib.request.urlopen(req, timeout=30).read().decode())
    out = []
    for r in rows or []:
        si = _n(r.get("currentShortPositionQuantity"))
        if r.get("settlementDate") and si:
            out.append([r["settlementDate"][:10], int(si), _n(r.get("daysToCoverQuantity")), _n(r.get("averageDailyVolumeQuantity"))])
    if not out:
        raise ValueError("FINRA 無空單資料")
    return sorted(out)


def short_interest_history(ticker: str) -> tuple[list, str]:
    errs = []
    for name, fn in (("FINRA", finra_short_interest), ("Nasdaq", nasdaq_short_interest)):
        try:
            return fn(ticker), name
        except Exception as e:  # noqa: BLE001
            errs.append(f"{name}: {e}")
    raise RuntimeError("；".join(errs))


def merge_short_history(old: list, new: list, current: dict) -> list:
    """合併舊紀錄、Nasdaq 歷史與 Yahoo 本期數字，以結算日去重，保留近 2 年。"""
    m = {r[0]: list(r) for r in (old or [])}
    for r in new or []:
        m[r[0]] = list(r)
    if current.get("asof") and current.get("shares"):
        m.setdefault(current["asof"], [current["asof"], int(current["shares"]), current.get("days_to_cover"), None])
    cutoff = (datetime.now(timezone.utc) - timedelta(days=730)).strftime("%Y-%m-%d")
    return [m[k] for k in sorted(m) if k >= cutoff]


__all__ = ["max_pain", "expected_move", "earnings_history", "lev_tracking", "peers",
           "nasdaq_short_interest", "finra_short_interest", "short_interest_history", "merge_short_history", "is_trading_day"]
