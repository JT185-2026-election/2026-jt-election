# 2026 地方選舉開票分析網站

115 年（2026-11-28）地方公職人員選舉結果的分析網站：縣市長、議員、鄉鎮市長、鄉鎮市民代表、村里長，
可依 **政黨 / 縣市 / 鄉鎮市區 / 候選人** 檢視，並可切換 **2026 / 2022 / 比較** 三種模式。

- 2026：中選會計票網站（https://vote.cec.gov.tw/2026-local/zh-TW/indexP.html）
- 2022：中選會開放資料「選舉資料庫」votedata.zip（https://data.cec.gov.tw/選舉資料庫/）

## 快速開始

```bash
python3 -m http.server 8000 --directory web
```

然後開啟 http://localhost:8000 。純靜態網站，無需建置；d3 與 topojson-client 由 jsDelivr CDN 載入。

## 網站架構

| 路徑 | 內容 |
|---|---|
| `#/` 總覽 | 縣市長席次、縣市長當選地圖（深淺＝勝選差距）、各層級席次、政黨 × 層級矩陣 |
| `#/mayor` 縣市長 | 地圖、席次、各黨總得票、勝選差距排行、投票率排行、22 縣市卡片、全部候選人表 |
| `#/council` 議員 | 席次點陣圖、得票率 vs 席次率、鄉鎮市區政黨得票率地圖、各縣市議會組成、高票榜；`?c=縣市代碼` 看各選舉區 |
| `#/township` 鄉鎮市長 | 當選政黨地圖、各縣市組成、全部結果（預設最激烈在前）|
| `#/rep` 代表、`#/village` 村里長 | 政黨席次占比地圖、無黨籍比例、同額競選比例、提名當選率、候選人查詢 |
| `#/party/<政黨>` 政黨 | 各層級席次與當選率、鄉鎮市區得票率地圖、各縣市議員得票率／席次率 |
| `#/county/<代碼>?t=<區碼>` 縣市／行政區 | 首長候選人、各區領先者地圖、議會組成、基層席次；選了鄉鎮市區後顯示「該區所有選舉」：縣市長區內開票、議員選區當選名單、鄉鎮市長、代表、村里長 |
| `#/search?q=` 搜尋 | 跨五類選舉的候選人姓名搜尋 |

```
web/
  index.html          # 外殼（頂部導覽、搜尋、深淺色切換）
  css/style.css       # 設計 tokens（淺色/深色）、元件樣式
  js/data.js          # 載入/解碼資料、政黨顏色、彙總函式
  js/ui.js            # DOM helper、tooltip、分段長條、排行長條、堆疊列、點陣、地圖、可排序表格
  js/app.js           # hash router 與各頁面
  data/*.json         # 由爬蟲產生
  data/geo/           # 鄉鎮市區界（taiwan-atlas，含金馬澎內嵌框）
scraper/
  enumerate.html      # 用中選會自己的 tree 引擎列出所有結果頁（輸出 data/links.json）
  server.py           # 本機小伺服器：提供 enumerate.html 並接收其輸出
  cec.py              # fetch（下載，具快取）/ gentle（限流時慢速續抓）/ build（解析 → web/data）
data/raw/             # 下載的原始 HTML（快取）
```

## 更新資料

```bash
python3 scraper/cec.py fetch     # 下載（已取得的頁面會略過）
python3 scraper/cec.py build     # 產生 web/data/*.json
python3 scraper/cec.py gentle 3  # 中選會限流時：單線程、被拒時冷卻 5 分鐘，最多 3 小時，結束後自動 build
python3 scraper/cec2022.py       # 由 data/cec2022/ 的 CSV 產生 web/data/2022/*.json
```

2022 原始 CSV（`data/cec2022/`）取自 votedata.zip 的 `voteData/2022-111年地方公職人員選舉/`
（C1 縣市長、T1–T3 議員、D1/D2 鄉鎮市長/原住民區長、R1–R3 代表、V1 村里長）與
`2022年_嘉義市長重行選舉/`。zip 內檔名為 Big5 編碼。

若中選會網站改版或選區異動，先重新產生連結清單（`data/links.json`）。
`scraper/vendor/` 是中選會網站自己的程式，不放進 repo，需要時先下載：

```bash
mkdir -p scraper/vendor
curl -o scraper/vendor/index_pc2.js https://vote.cec.gov.tw/2026-local/assets/index_pc2.js
curl -o scraper/vendor/tree.json https://vote.cec.gov.tw/2026-local/assets/def/tree-compiled.2026-local.min.json
python3 scraper/server.py        # 然後在瀏覽器開 http://localhost:8765/enumerate.html
```

2022 原始 CSV（`data/cec2022/`）同樣不放進 repo，需要時從中選會開放資料下載 votedata.zip 解壓。

## 公投（`#/referendum`）

2026 全國性公投第 22 案，獨立分頁，不隨年份切換改變。資料來自中選會公投計票網站（https://vote.cec.gov.tw/2026-ref/zh-TW/indexP.html）。

```bash
python3 scraper/ref.py           # 抓全國 + 22 縣市並核對加總，輸出 web/data/referendum.json
```

## 發佈到 GitHub Pages

`.github/workflows/pages.yml` 會在 `web/` 有變動並 push 到 `main` 時，自動把 `web/` 部署到 GitHub Pages。

1. 在 GitHub 建立 repo 並 push。
2. 到 repo 的 **Settings → Pages → Build and deployment → Source** 選 **GitHub Actions**。
3. 網址為 `https://<帳號>.github.io/<repo 名稱>/`。

更新資料的流程：

```bash
python3 scraper/cec.py gentle 3   # 抓取並重建 web/data
python3 scripts/bump_version.py  # 更新 JS/CSS 版本號，避免訪客看到舊版
git add -A && git commit -m "更新開票資料" && git push
```

`data/raw/`（原始 HTML）與 `data/cec2022/`（2022 CSV）體積大且可重新產生，已列在 `.gitignore`。

### 已知限制

- 中選會 CDN 對未快取的頁面在流量大時會回 `307 → 首頁`。爬蟲會把這類回應視為失敗並重試，
  **不會**把首頁當成結果。網站會在資料不完整的頁面頂端顯示「資料尚未完整」與各層級的覆蓋率。
- 地方選舉的完整官方資料，中選會通常會在之後公告於「選舉資料庫」，可作為最終校對來源。
- 直轄市一般區的區長為官派，地圖上顯示為灰色（無此選舉）。

### 當選註記

- 2026 計票網：◎ 當選、● 婦女保障當選、- 排擠、? 同票待抽籤、＜ 未達最低當選票數
- 2022 資料庫：`*` 當選、`!` 婦女保障當選、`?` 同票待抽籤
- 網站以「圈選章」圖示標示當選，名字以政黨文字色呈現（對比 ≥ 4.5:1）
- 「連任／新科」：2026 當選人若於 2022 在同縣市（鄉鎮市長、代表為同鄉鎮；村里長為同村里）同層級當選，即標為連任（姓名比對）
- 比較模式中，2026 尚未完整的層級只比較「兩年資料都完整」的鄉鎮市區

## 設計說明

- **顏色＝政黨身分**（國民黨藍、民進黨綠、民眾黨青、時代力量黃、新黨洋紅、其他紫、無黨籍灰），
  淺色/深色各一組，皆以色盲模擬（protan/deutan）與一般視覺色差檢查過相鄰配對。
- 地圖深淺固定三階表示勝選差距（< 5、5–15、> 15 個百分點），或以單一政黨色的深淺表示得票率／席次占比。
- 所有圖表皆有 hover / 鍵盤 focus 的 tooltip，且數值另可在資料表中取得。
- 支援深色模式（跟隨系統或右上角切換）與手機版面。

## 後續可擴充

- 議員「婦女保障名額」當選分析、連任/新人分析（需候選人簡歷頁 `CT/` 等）
- 村里層級地圖（taiwan-atlas 另有 `villages-*.json`，約 4 MB）
- 開票時的自動更新（定時執行 `cec.py fetch` + `build`）
