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

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "docs" / "data" / "data.json"
CFG_INSTRUMENTS = ROOT / "config" / "instruments.json"
CFG_MANUAL = ROOT / "config" / "manual.json"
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


def fetch_quote(yf, ticker: str) -> dict:
    """單一標的的最新價、漲跌、量、規模、費用率。"""
    tk = yf.Ticker(ticker)
    # Yahoo 偶爾會回傳收盤價為空的最新一列（資料尚未定稿），先剔除
    hist = tk.history(period="5d", auto_adjust=False).dropna(subset=["Close"])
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

    hist = tk.history(period="1y", auto_adjust=False).dropna(subset=["Close"])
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


def fetch_options(tk, spot) -> dict:
    """彙總全部到期日的 Call/Put 未平倉與成交量，並列出未平倉最大的到期日前幾大合約。"""
    call_oi = put_oi = call_vol = put_vol = 0.0
    per_exp = {}
    for exp in list(tk.options):
        try:
            ch = tk.option_chain(exp)
        except Exception:
            continue
        c, p = ch.calls, ch.puts
        coi, poi = c["openInterest"].fillna(0).sum(), p["openInterest"].fillna(0).sum()
        call_oi += coi
        put_oi += poi
        call_vol += c["volume"].fillna(0).sum()
        put_vol += p["volume"].fillna(0).sum()
        per_exp[exp] = (coi + poi, c, p)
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
        "top_expiry": exp, "top": rows[:6], "atm_iv": atm_iv,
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


def build(market: dict, old: dict, errors: list, source: str) -> dict:
    """把行情資料與 config/ 的設定合併成前端使用的單一 JSON。"""
    meta = load(CFG_INSTRUMENTS, [])
    manual = load(CFG_MANUAL, {})
    old_inst = {i["ticker"]: i for i in old.get("instruments", [])}
    new_inst = market.get("instruments", {})
    market_keys = ("price", "change", "change_pct", "volume", "aum", "expense", "asof", "price_note")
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
    return data


def main() -> int:
    old = load(OUT, {})
    errors: list = []
    market: dict = {}
    offline = "--offline" in sys.argv

    if not offline:
        import yfinance as yf

        try:
            market.update(fetch_underlying(yf))
        except Exception as e:  # noqa: BLE001
            errors.append(f"{UNDERLYING} 主資料抓取失敗：{e}")
        try:
            market["cds_history"] = fetch_cds_history()
        except Exception as e:  # noqa: BLE001
            errors.append(f"CDS 歷史抓取失敗：{e}")
        market["instruments"] = {}
        for m in load(CFG_INSTRUMENTS, []):
            t = m["ticker"]
            try:
                q = fetch_quote(yf, t)
                q.pop("_info", None)
                if q.get("price") is None:
                    errors.append(f"{t} 無報價（沿用舊值）")
                market["instruments"][t] = q
            except Exception as e:  # noqa: BLE001
                errors.append(f"{t} 抓取失敗：{e}")

    data = build(market, old, errors, "offline" if offline else "yfinance")
    if offline or not market.get("quote"):  # 沒抓到新行情就不更新時間戳，避免舊資料看起來像新的
        data["updated_at"] = old.get("updated_at", data["updated_at"])
        data["source"] = old.get("source", "seed")
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"wrote {OUT.relative_to(ROOT)}  instruments={len(data['instruments'])}  errors={len(errors)}")
    for e in errors:
        print("  !", e)
    # 主標的完全沒有資料才視為失敗，讓 Actions 亮紅燈
    return 0 if data.get("quote", {}).get("price") is not None else 1


if __name__ == "__main__":
    sys.exit(main())
