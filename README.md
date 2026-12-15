# ORCL 多空標的 Dashboard

Oracle (NYSE: ORCL) 相關可交易標的總表（多空分立），含股價、基本面與籌碼面。

- **前端**：桌機版 `docs/index.html`、手機版 `docs/m/index.html`（GitHub Pages，皆讀取 `docs/data/data.json`）
- **後端**：`backend/fetch_data.py`（GitHub Actions 每個美股交易日收盤後執行；主來源 yfinance，缺資料時以 `backend/backup_sources.py` 的 Stooq／Nasdaq 補上）

## 結構

```
.github/workflows/update.yml   排程：週一至週五 22:30 UTC（台北 06:30）＋手動觸發
backend/fetch_data.py          抓取行情／估值／空單／股權／選擇權 → data.json
backend/requirements.txt
config/instruments.json        標的清單（代號、多空、類型、曝險、備註）
config/manual.json             人工維護內容（財報、CDS、13F、論點、未確認標的）
docs/index.html                前端
docs/data/data.json            後端輸出（目前為 2026/12/04 種子資料）
```

## 部署

1. 建立 repo 並 push 本專案。
2. Settings → Pages → Source 選 **Deploy from a branch**，Branch 選 `main`、資料夾選 `/docs`。
3. Settings → Actions → General → Workflow permissions 選 **Read and write permissions**。
4. Actions → *Update ORCL dashboard data* → **Run workflow** 手動跑第一次。

## 維護

- 新增／移除標的：編輯 `config/instruments.json`（`side` 為 `long` 或 `short`）。
- 更新財報、CDS、論點：編輯 `config/manual.json`。
- 修改 `config/` 或 `backend/` 後 push 會自動重跑後端。
- 本機測試：`pip install -r backend/requirements.txt && python backend/fetch_data.py`，再 `python -m http.server -d docs` 開 http://localhost:8000。
- 只想把 config 併入、不連網：`python backend/fetch_data.py --offline`。

## 資料說明

- 自動：股價、漲跌、成交量、市值、本益比、52 週區間、分析師目標價、機構／內部人持股、空單餘額、選擇權未平倉與 Put/Call 比、各 ETF 價格／規模／費用率。
- 人工：財報數字、CDS 與債券殖利率、13F 動向、多空論點、ETF 內 ORCL 權重。
- 任一標的抓取失敗時沿用舊值，並在頁面上方顯示提示；ORCL 主資料完全沒有時 workflow 才會失敗。

本專案為資訊整理，不構成投資建議。

## 準時觸發（Cloudflare Worker）

GitHub 自帶排程常延遲數小時甚至整天沒跑，主要觸發改由 Cloudflare Worker `orcl-dashboard-trigger`（程式在 `cloudflare/orcl-trigger/`）呼叫 workflow_dispatch；`update.yml` 裡的 GitHub 排程保留作備援。

- 只用 1 個 Cron Trigger（每小時第 7 分），程式依 UTC 時間決定是否觸發：15、17 點（未平倉，週一至五）、22 點（收盤行情，週一至五）、01 點（行情備援，週二至六）。
- 設定：變數 `REPO`、密鑰 `GITHUB_TOKEN`（fine-grained token，只授權本 repo 的 Actions: Read and write）。
- 打開 Worker 網址可檢查 token 是否可用並列出最近執行，不會觸發執行。
