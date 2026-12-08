"""診斷 FINRA 空單 API 的可用請求格式（只在 GitHub Actions 上執行）。"""
import json, urllib.request, urllib.error
URL = "https://api.finra.org/data/group/otcMarket/name/consolidatedShortInterest"
H = {"Content-Type": "application/json", "Accept": "application/json", "User-Agent": "Mozilla/5.0"}
tries = {
    "filter_only": {"compareFilters": [{"compareType": "equal", "fieldName": "symbolCode", "fieldValue": "ORCL"}], "limit": 5},
    "filter_sort": {"compareFilters": [{"compareType": "equal", "fieldName": "symbolCode", "fieldValue": "ORCL"}], "sortFields": ["-settlementDate"], "limit": 5},
    "no_filter": {"limit": 2},
}
for name, body in tries.items():
    try:
        req = urllib.request.Request(URL, data=json.dumps(body).encode(), method="POST", headers=H)
        r = urllib.request.urlopen(req, timeout=30); txt = r.read().decode()
        print("OK ", name, r.status, txt[:700])
    except urllib.error.HTTPError as e:
        print("ERR", name, e.code, e.read().decode()[:400])
    except Exception as e:
        print("ERR", name, e)
try:
    r = urllib.request.urlopen(urllib.request.Request(URL + "?limit=2", headers=H), timeout=30); print("OK  GET", r.read().decode()[:500])
except urllib.error.HTTPError as e:
    print("ERR GET", e.code, e.read().decode()[:300])
