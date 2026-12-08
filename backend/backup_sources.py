"""備援行情來源與交易日判斷。

yfinance（Yahoo）偶爾會缺最新一日收盤，這裡提供兩個備援（依序嘗試）：
1. Nasdaq 歷史行情 API（2026/12 實測可用，含 ETF）
2. Stooq 日線 CSV（2026/12 實測從 GitHub Actions 取得的是網頁而非 CSV，保留作最後手段）
兩者都只用來「補上 Yahoo 沒有的較新交易日」，不覆蓋 Yahoo 已有的資料。
"""
from __future__ import annotations

import csv
import io
import json
import urllib.request
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

NY = ZoneInfo("America/New_York")
UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"

# 美股休市日（NYSE）；只列 2026–2027，過期後需補
US_HOLIDAYS = {
    "2026-01-01", "2026-01-19", "2026-02-16", "2026-04-03", "2026-05-25", "2026-06-19",
    "2026-07-03", "2026-09-07", "2026-11-26", "2026-12-25",
    "2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26", "2027-05-31", "2027-06-18",
    "2027-07-05", "2027-09-06", "2027-11-25", "2027-12-24",
}


def is_trading_day(d: date) -> bool:
    return d.weekday() < 5 and d.isoformat() not in US_HOLIDAYS


def last_closed_session(now: datetime | None = None) -> str:
    """最近一個「已收盤且資料應已公布」的美股交易日（紐約 16:30 後才算）。"""
    ny = (now or datetime.now(timezone.utc)).astimezone(NY)
    d = ny.date()
    if not (is_trading_day(d) and ny.time() >= time(16, 30)):
        d -= timedelta(days=1)
        while not is_trading_day(d):
            d -= timedelta(days=1)
    return d.isoformat()


def sessions_behind(asof: str | None, expected: str) -> int:
    """asof 落後 expected 幾個交易日。"""
    if not asof:
        return 99
    a, e = date.fromisoformat(asof), date.fromisoformat(expected)
    n, d = 0, a + timedelta(days=1)
    while d <= e:
        n += is_trading_day(d)
        d += timedelta(days=1)
    return n


def _get(url: str, headers: dict | None = None, timeout: int = 20) -> str:
    req = urllib.request.Request(url, headers={"User-Agent": UA, **(headers or {})})
    return urllib.request.urlopen(req, timeout=timeout).read().decode("utf-8", "replace")


def _f(x):
    try:
        return float(str(x).replace("$", "").replace(",", "").strip())
    except (TypeError, ValueError):
        return None


def stooq_daily(ticker: str) -> list:
    """回傳 [[日期, 開, 高, 低, 收, 量], ...]（由舊到新）。"""
    text = _get(f"https://stooq.com/q/d/l/?s={ticker.lower()}.us&i=d")
    rows = []
    for r in csv.DictReader(io.StringIO(text)):
        d, c = r.get("Date"), _f(r.get("Close"))
        if d and len(d) == 10 and c is not None:
            rows.append([d, _f(r.get("Open")), _f(r.get("High")), _f(r.get("Low")), c, int(_f(r.get("Volume")) or 0)])
    if not rows:
        raise ValueError("Stooq 無資料：" + text[:60].replace("\n", " "))
    return rows[-30:]


def nasdaq_daily(ticker: str, assetclass: str = "stocks") -> list:
    today = datetime.now(timezone.utc).date()
    url = (f"https://api.nasdaq.com/api/quote/{ticker.upper()}/historical?assetclass={assetclass}"
           f"&fromdate={(today - timedelta(days=40)).isoformat()}&todate={today.isoformat()}&limit=60")
    js = json.loads(_get(url, {"Accept": "application/json", "Origin": "https://www.nasdaq.com", "Referer": "https://www.nasdaq.com/"}))
    tbl = (((js or {}).get("data") or {}).get("tradesTable") or {}).get("rows") or []
    rows = []
    for r in tbl:
        m, d, y = r["date"].split("/")
        c = _f(r.get("close"))
        if c is not None:
            rows.append([f"{y}-{m}-{d}", _f(r.get("open")), _f(r.get("high")), _f(r.get("low")), c, int(_f(r.get("volume")) or 0)])
    if not rows:
        if assetclass == "stocks":
            return nasdaq_daily(ticker, "etf")
        raise ValueError("Nasdaq 無資料")
    return sorted(rows)


def backup_daily(ticker: str) -> tuple[list, str]:
    """依序嘗試備援來源，回傳 (rows, 來源名稱)。全部失敗則拋出例外。"""
    errs = []
    for name, fn in (("Nasdaq", nasdaq_daily), ("Stooq", stooq_daily)):
        try:
            return fn(ticker), name
        except Exception as e:  # noqa: BLE001
            errs.append(f"{name}: {e}")
    raise RuntimeError("；".join(errs))
