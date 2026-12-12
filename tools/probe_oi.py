"""診斷：比較各來源的 ORCL 12/18 到期未平倉與資料時間（只在 GitHub Actions 上執行）。"""
import json, re, urllib.request
UA = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) Chrome/124.0", "Accept": "application/json"}
def get(u, h=None):
    return json.loads(urllib.request.urlopen(urllib.request.Request(u, headers={**UA, **(h or {})}), timeout=30).read().decode())
# 1) CBOE delayed quotes
try:
    js = get("https://cdn.cboe.com/api/global/delayed_quotes/options/ORCL.json")
    print("CBOE keys:", list(js.keys()), "timestamp:", js.get("timestamp"))
    opts = js["data"]["options"]; print("CBOE n options:", len(opts), "sample:", opts[0])
    sel = [o for o in opts if o["option"].startswith("ORCL261218")]
    tot = {"C": 0, "P": 0}
    for o in sel:
        t = re.match(r"ORCL\d{6}([CP])", o["option"]).group(1); tot[t] += o.get("open_interest") or 0
    print("CBOE 12/18 OI totals:", tot, "n", len(sel))
    for k in ("ORCL261218P00090000", "ORCL261218C00150000", "ORCL261218P00100000"):
        o = next((x for x in sel if x["option"] == k), None); print(" ", k, o and {kk: o.get(kk) for kk in ("open_interest", "volume", "last_trade_time", "last_trade_price")})
except Exception as e:
    print("CBOE FAIL", e)
# 2) Nasdaq option chain
try:
    js = get("https://api.nasdaq.com/api/quote/ORCL/option-chain?assetclass=stocks&limit=500&fromdate=2026-12-18&todate=2026-12-18&excode=oprac&callput=callput&money=all&type=all",
             {"Origin": "https://www.nasdaq.com", "Referer": "https://www.nasdaq.com/"})
    d = js.get("data") or {}; rows = ((d.get("table") or {}).get("rows")) or []
    print("NASDAQ lastTrade:", d.get("lastTrade"), "rows", len(rows), "sample:", rows[1] if len(rows) > 1 else rows)
    n = lambda x: int(str(x).replace(",", "")) if str(x).replace(",", "").isdigit() else 0
    rows = [r for r in rows if r.get("strike")]
    print("NASDAQ 12/18 OI totals:", {"C": sum(n(r["c_Openinterest"]) for r in rows), "P": sum(n(r["p_Openinterest"]) for r in rows)}, "n", len(rows))
    for k in ("90.00", "150.00", "100.00"):
        r = next((x for x in rows if x["strike"] == k), {}); print("  NASDAQ", k, "C oi", r.get("c_Openinterest"), "vol", r.get("c_Volume"), "| P oi", r.get("p_Openinterest"), "vol", r.get("p_Volume"))
except Exception as e:
    print("NASDAQ FAIL", e)
# 3) Yahoo（現在的值）
try:
    import yfinance as yf
    ch = yf.Ticker("ORCL").option_chain("2026-12-18")
    print("YAHOO 12/18 OI totals:", {"C": int(ch.calls.openInterest.fillna(0).sum()), "P": int(ch.puts.openInterest.fillna(0).sum())})
    for typ, df, k in (("P", ch.puts, 90), ("C", ch.calls, 150), ("P", ch.puts, 100)):
        r = df[df.strike == k]; print("  YAHOO", typ, k, r[["openInterest", "volume", "lastTradeDate", "lastPrice"]].to_dict("records"))
except Exception as e:
    print("YAHOO FAIL", e)
