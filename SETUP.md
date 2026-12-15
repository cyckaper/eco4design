# 棲共生 v1.28 · 部署與設定指南（伺服器端金鑰版）

## 這版改了什麼

使用者**不再需要自備 API 金鑰**，只要輸入你發給的**通行碼**即可使用。
金鑰存在 Netlify 伺服器端的環境變數，瀏覽器完全看不到（檢視原始碼、F12 都看不到）。

架構：瀏覽器 → 本站 `/api/analyze`（Edge Function，補上金鑰）→ Anthropic API

---

## ⚠️ 部署前必做：設定環境變數

**沒設定環境變數，分析功能不會運作。**

1. Netlify Dashboard → 你的 site → **Site configuration** → **Environment variables**
2. 新增兩個變數：

| Key | Value | 說明 |
|---|---|---|
| `ANTHROPIC_API_KEY` | `sk-ant-...` | 你的 Anthropic 金鑰 |
| `QI_PASSCODE` | 自訂通行碼 | 發給學生用，例如 `ntu2026eco` |

3. 存檔後**重新部署一次**（環境變數要重新部署才會生效）

> 若沒設 `QI_PASSCODE`，通行碼檢查會停用 = **任何人都能用你的帳戶**。務必設定。

### 選填：有期限的來賓通行碼 `QI_GUEST_PASSCODES`

要讓審查委員或工作坊學員在一段時間內試用，又不想把課程通行碼給出去，就另外設這個變數：

| Key | Value | 說明 |
|---|---|---|
| `QI_GUEST_PASSCODES` | `通行碼@到期日` | 例如 `review-xxxx@2027-07-31`；多組用逗號或換行分開 |

- 到期日寫 `YYYY-MM-DD`，當天（臺灣時間）結束後自動失效，畫面會顯示「這組通行碼已過期」。
- 每組至少 8 個字；沒有到期日、日期不存在、或與課程通行碼相同的項目一律不放行（寫錯不會變成永久通行碼）。
- 只在設了 `QI_PASSCODE` 時有效；課程通行碼不受影響、沒有期限。
- 要提前收回：把那一組從變數裡刪掉，重新部署一次。
- 來賓通行碼只管期限，不管用量；用量的上限請在 Anthropic Console 設每月花費上限。

### 建議再設一個：`OVERPASS_ENDPOINT`（OSM 環境資源查詢）

兩種帶法,挑一種就好。**標頭式比較不容易設錯,建議用這種**:

| Key | Value |
|---|---|
| `OVERPASS_API_KEY` | 只貼金鑰本身,例如 `k7Qm2xR9vTb4` |

路徑式(金鑰放在網址裡):

| Key | Value |
|---|---|
| `OVERPASS_ENDPOINT` | `https://api.overpass.ch/v1/k7Qm2xR9vTb4/interpreter` |

> ⚠️ 上面的 `k7Qm2xR9vTb4` 是**假的範例值**,換成你自己的金鑰。
> 不要寫成 `/v1/<金鑰>/interpreter` —— 那組角括號是佔位符號,連著貼進去會讓
> overpass.ch 回 `malformed API key`,而且從錯誤訊息看不出是自己的值有問題。
> (現在程式會擋下這種值並直接告訴你,不會再讓你猜。)

不設也能用，但會退回公用 Overpass 伺服器——那些伺服器常常壅塞，
一天失敗好幾次就是這個原因（實測過整整一分鐘都不回應）。
設了之後走 overpass.ch 的專屬額度，`/api/osm` 會優先打它，失敗才退回公用伺服器。

金鑰在網址路徑裡，所以**只能**放環境變數，不能寫進前端或 repo。
設定後要 **Trigger deploy → Clear cache and deploy site**。

確認有生效（在站上開 Console 執行）：

```js
const q = '[out:json][timeout:25];(node["natural"="peak"](24.77,121.53,24.80,121.57););out tags center;';
const r = await fetch('/api/osm', { method:'POST',
  headers:{'content-type':'application/x-www-form-urlencoded'},
  body:'data=' + encodeURIComponent(q) });
console.log(r.status, r.headers.get('x-osm-source'));
```

### 其他站台共用這個代查

`/api/osm` 同時服務多個站台，金鑰與快取只有這一份：

| 站台 | repo |
|---|---|
| 棲共生(本站) | eco4design |
| 基地分析工作站(讀地) | la-maps |
| 分區與動線 | zoning8circulation |
| 小布路書 | Cycling-almanac |

其他站台不需要自己放一份 `osm.js`，只要把 Overpass 網址指向
`https://eco4design.healsdesign.org/api/osm`，並保留公用伺服器作為後備即可。

**來源限制**:只有自家站台能用，否則等於開放代理、額度會被陌生人燒掉。
預設放行 `*.healsdesign.org`、`eco4design.netlify.app`（分支部署與 deploy preview 用）與 `cycling-roadbook.netlify.app`，本機開發
(`localhost`／`127.0.0.1`)也放行。要追加站台可改程式裡的預設清單，
或設環境變數 `OSM_ALLOWED_ORIGINS`(逗號分隔，不必改程式):

```
OSM_ALLOWED_ORIGINS=some-site.netlify.app,another.example.org
```

被擋的來源會在**轉給上游之前**就收到 403 —— 這一步才是真正保住額度的地方。
只靠 CORS 標頭是沒用的：查詢用的 content-type 在 CORS 安全名單內，
瀏覽器不會發預檢，請求照樣會打到上游、額度照樣被吃，只是回應讀不到。

改動這個代查前請先跑測試(43 項，約 80 秒，不需網路):

```
node test/osm.test.mjs
```

---

`x-osm-source` 要顯示 `api.overpass.ch`。另外看 `x-osm-keyed`：

| 看到 | 意思 |
|---|---|
| `x-osm-keyed: yes` ＋ `x-osm-source: api.overpass.ch` | 設定正確，金鑰確實在用 |
| `x-osm-keyed: no` | 變數沒設、沒重新部署，或值的格式有問題——看回應裡的 `config` 欄位，會寫明原因 |
| `x-osm-keyed: yes` 但 `attempts` 裡 `api.overpass.ch → 401` | 金鑰被拒（值不完整或帳號未啟用） |

這些標頭只給主機名與 yes/no，不會洩漏金鑰。

---

## TBN 物種紀錄（`/api/tbn`）— 不必設定任何東西

TBN 臺灣生物多樣性網絡的公開資料不需要金鑰，所以這個端點**沒有環境變數要設**，部署後就能用。

它是 Netlify **Function**（不是 Edge Function），路由寫在 `netlify/functions/tbn.mjs`
自己的 `export const config = { path: '/api/tbn' }`，`netlify.toml` 不必列。

為什麼需要伺服器端代查（不是為了藏金鑰）：

1. **TBN 不開放 CORS**。2026-11-01 從 `eco4design.healsdesign.org` 實測，瀏覽器直接
   `fetch('https://www.tbn.org.tw/api/v26/occurrence?…')` 會得到 `TypeError: Failed to fetch`。
2. **一次查詢要打 21 次**（每個類群一次）。彙整後只回一份小小的物種清單；
   在瀏覽器做等於把好幾 MB 的原始紀錄下載到手機上，學生在野外用 4G 不可行。

### 為什麼逐類群查詢

實測溪頭（120.795 23.673，半徑 3 km）共 **93,632 筆**紀錄，其中**鳥類 73,210 筆（78 %）**。
TBN 單次上限 1000 筆，所以不分類群直接抓一千筆的話，大約 780 筆是鳥，植物、兩棲、昆蟲
幾乎看不到——對「這塊地有什麼」是誤導。逐類群各取樣，清單才會跨到各個類群。

### 預設只查 12 個類群（不是全部 21 個）

面板上的「類群範圍」預設是**設計常用 12 類**（鳥、哺乳、爬行、兩棲、魚、蝶、蜻蛉、甲蟲、
被子植物、裸子植物、蕨類、蛾），可切成**全部 21 類**。預設砍一半有兩個理由：

1. **TBN 撐不住。** 連續查詢之後 TBN 自己會回 503（實測 277 ms 就回，明顯是負載保護）。
   它是公家單位的服務、不是 CDN，一個基地查 22 次、每次都要在最多四十萬筆上做計數，
   要求太重。代查遇到 503 會等 1.5 秒重試一次，但少打一半仍是基本禮貌。
2. 原藻類、苔蘚、真菌、其他無脊椎在設計討論裡幾乎用不到，卻要付同樣的查詢成本。

### 速度：跟紀錄密度有關，也跟 TBN 的快取有關

2026-11-01 線上實測（deploy preview 對真實 TBN）：

| 基地 | 半徑 | 紀錄數 | 結果 |
|---|---|---|---|
| 溪頭 | 3 km | 9.3 萬 | 5–6 秒，21 個類群全部成功，619 個分類群 |
| 臺大校園 | 2 km | 41 萬 | 5 秒（TBN 計數已暖），628 個分類群 |
| 臺大校園（冷） | 2 km | 41 萬 | 單一類群就要 9 秒 |
| 台中市區（冷） | 3 km | — | 單一類群超過 14 秒 |
| 高雄市區（冷） | 3 km | — | 全部逾時，回 503 並建議縮小半徑 |

延遲幾乎與筆數無關，直到結果集非常大才飆高；**同一個範圍查第二次會快很多**（TBN 自己
快取了計數），所以一班學生分析同一個基地時只有第一個人要等。

紀錄極密集的都市基地第一次查可能逾時。這時代查回的是
`reason: "time_budget"` 與一句中文「紀錄筆數太多，請縮小半徑再試」，
面板會直接顯示那句話並建議改用 12 類或縮小半徑——而不是含糊的「連線失敗」。
縮到 1–2 km 通常就查得動。

有類群沒回應時，清單裡不會有那些類群的物種。這件事會寫在面板的警告裡
（「不是那裡沒有，而是這次沒查到」），因為少掉一整個類群而畫面不說，
使用者會誤以為基地真的沒有那類生物。

### 不是每個分類群都鑑定到種

溪頭 3 km 的 619 個分類群裡只有 **512 個是種**，其餘是屬（45）、種下階層（46）、
科（13），還有一筆是「真菌界」。卡片會標出階層，提示詞也明寫「其餘只到屬、科或
更高階層，不可當成物種寫進報告」——否則報告會把整個真菌界當成一個物種。

### 物種清單一定是取樣（這件事會寫在畫面與提示詞上）

附近動輒數萬筆而單次上限一千筆，所以清單**必然是取樣**，而且是「TBN 回傳的前 N 筆」
而非隨機樣本（API 沒有隨機或排序參數）。因此：

- 可以說「這些分類群在基地有紀錄」
- **不可以**說「基地只有這些物種」，不可以據此判斷何者最常見，
  也不可以把分類群數量當成基地的物種豐富度

各類群的**紀錄筆數**取自 TBN 的 `meta.total`，那些數字是完整範圍的真實筆數、是準的。
這些話由 `/api/tbn` 隨資料一起回傳（`notes`），面板與分析提示詞都會原樣顯示——
看報告的人看不到這份文件，所以警告必須跟著資料走。

### 敏感物種

保育類等敏感物種的座標會被 TBN 模糊化。這一版**只做彙整、不回個別紀錄的座標**，
完全避開「把模糊過的座標畫成精確點位」與「幫人定位受保護物種」兩個問題。
卡片上的「位置模糊」標籤來自 `dataGeneralizations` 與 `coordinateUncertaintyInMeters`。

### 授權與引用

資料為政府資料開放授權條款（OGDL-1.0），需標示來源；面板右下角會列出資料集數量與授權，
滑鼠移上去可看每個資料集的名稱與筆數。提示詞附上現成的 APA 7 參考文獻，
其描述會寫明清單是取樣而來。

### 改動前請先跑測試

```bash
node test/tbn.test.mjs      # 彙整、參數、來源限制、取樣標示、503 重試（109 項，不需網路）
node test/tbn-ui.mjs        # 面板真的繪得出來（45 項，需要 playwright）
```

`tbn-ui.mjs` 是用 playwright 把面板實際繪一遍（填座標 → 事件 → 假的 /api/tbn → 繪製），
中英文兩條路都走。保育等級標籤那個 bug 就是這樣抓到的：TBN 實際回的字串與文件不同，
單元測試用文件的值測不出來。

---

## 分析背景工作（`/api/jobs`、`/api/analyze-bg`）— 不必設定任何東西

分析改在 Netlify Background Function 裡跑、結果寫進 Netlify Blobs（store `qi-analysis-jobs`），瀏覽器輪詢取回。
Blobs 與 Background Functions 都包含在站台的方案裡，Function 執行環境會自動帶 Blobs 的憑證，沒有環境變數要設。

- 選填 `JOB_SECRET`：`/api/jobs` 叫 `/api/analyze-bg` 時帶的密鑰（背景 Function 只接受帶密鑰的呼叫）。
  沒設就從 `ANTHROPIC_API_KEY` 導出（SHA-256），兩個 Function 讀同一組環境變數即可。
- 驗證與 `/api/analyze` 相同：`QI_PASSCODE`、提示詞 ≤ 50,000 字元、模型只能是目錄中的。
- 單次背景執行上限 15 分鐘；跑到 13.5 分鐘未完成會把目前的 assistant 內容存進 `meta.resume` 再叫自己一次接力，最多 4 棒。
  Netlify 對「出錯」的背景呼叫會在 1、2 分鐘後重試；這裡所有錯誤都寫進 meta 後正常結束，不觸發重試；
  被強制終止後若真的被重試，看到心跳停了就標失敗（不從頭重跑，免得已寫出的塊與新內容接在一起）。
- 保留 2 天（`cleanupOldJobs`，每建立 20 次清一次）：報告早已存在瀏覽器歷史裡，Blobs 裡的只是為了斷線重接。
- 除錯：Netlify → Logs → Functions，選 `jobs` 或 `analyze-bg`；或直接 GET `/api/jobs/<id>?from=0` 看 meta 與塊。

```bash
node test/jobs.test.mjs       # 建立／輪詢／長輪詢、背景執行者的完成、pause_turn 接續、上游錯誤、接力續跑、冪等、清理（27 項，不需網路）
node test/jobs-ui.mjs         # 前端：背景工作完整流程、重新載入接續、退回串流、通行碼錯、伺服器端失敗（15 項，需要 playwright）
```

---

## 植生與景觀結構（`/api/ndvi`）— 不必設定任何東西

Sentinel-2 影像是公開資料：STAC 查詢打 Earth Search（Element 84，不需金鑰），影像本身是 AWS 上的
Cloud-Optimized GeoTIFF，用 HTTP Range 只讀視窗需要的 tile。沒有環境變數要設。

### 它做什麼

近 12（或 24）個月、整景雲量 < 70% 的 Level-2A 景，分季各取雲量最低的（最多 8 景）；以基地點為中心
20 km 見方、10 m 像元的視窗，讀 B04、B08 與 SCL；SCL 保留類別 2、4、5、6、7（暗區、植生、無植生、水、未分類），
其餘（無資料、瑕疵、雲影、雲、卷雲、雪）遮掉；逐像元取 NDVI 中位數；再算 500 m、1 km、5 km、10 km 四個半徑的
組成比例與塊區指標（`radii[].patch.{water,bare,low,dense}`：四種覆蓋類型各自切塊、各自算，不合併）。
回應裡 `notes` 的那幾句話（NDVI 不是棲地品質、門檻是通用值、塊區依類型分別計算、不是土地覆蓋圖）會原樣進面板與提示詞。

### 跨圖幅拼接（2026-11-15 起）

Sentinel-2 圖幅 109.8 km 見方、彼此只重疊 9.8 km，20 km 的視窗只要基地離圖幅邊不到 10 km 就會跨過去。
STAC 用整個視窗（不是基地那一點）查景，一次 1,000 筆、只留 red／nir／scl 三個資產（每筆約 2 KB；兩個 UTM 帶各兩個圖幅、
兩年約 470 筆，一頁就夠）。`planScenes` 先挑 UTM 帶（涵蓋最完整、要拼的圖幅最少、基地所在的標準帶優先；不同帶的格網互相旋轉，不混用），
再把同一天、同一軌道的圖幅併成一景，依「雲量 + (1 − 涵蓋率) × 100」分季挑。`mosaicPlan` 讓每個圖幅只讀
「視窗 ∩ 圖幅 − 前面圖幅已負責的部分」，順序排列組合試一次，取要抓的 COG tile 最少的。同一帶圖幅原點都是 20 m 的倍數，
10 m 與 20 m 格網對齊，直接寫進同一張陣列。回應的 `source.grid` 是用到的圖幅（例如 `51QTF+51QTG`），
`source.windowCoverage` 是 10 km 圓內有圖幅涵蓋的比例（外海才會小於 1，面板會提醒）。

預覽圖與分析同為 10 m（約 2,050 像元見方的調色盤 PNG，每列挑 PNG 濾波；投影只在每 64 像元的控制點上精確計算、中間內插）。

### 時間預算

函式上限 26 秒。半徑 10 km 的視窗每景要抓約 9+9 個 1024×1024 的 tile（2026-11-09 實測平均 1.3 MB 一個）加 SCL，
8 景約 190 MB；三景並行，12 秒後不再開始新的景，16 秒強制中止還沒抓完的（合成、指標與預覽圖約需 2–3 秒）。
跨圖幅的景每個圖幅多 3 個檔頭請求，影像 tile 數大致不變（只讀沒涵蓋的部分）。
抓到幾景就合成幾景，`scenes` 列出用了哪些、`skipped` 列出跳過的與原因；少於 3 景不進快取，面板會提醒。

### 快取

回應帶 `Netlify-CDN-Cache-Control: public, max-age=86400, durable` 與 `Netlify-Vary: query=lat|lon|months|v`，
所以用 GET、不用 POST：同一個基地（經緯度四位小數）、同一個月，CDN 只讓函式算一次。`v` 是回應格式版本（前端目前送 `v=3`）：
格式改變時前端換 v，durable 快取裡舊格式的回應就不會再被拿到，不必手動清快取。
期間取「本月 1 日往前 N 個月」，鍵值一個月內不變；跨月之後第一個人會等 10–20 秒重算。

### 改動前請先跑測試

```bash
node test/ndvi.test.mjs       # 投影、COG 讀取、雲遮罩、各類塊區指標手算對照、跨圖幅拼接、預覽圖讀回、逾時只少幾景、HTTP 層（49 項，不需網路）
node test/ndvi-ui.mjs         # 面板、小地圖（含縮放）、手機寬度不溢出、跨圖幅標示、提示詞、報告表、判讀依據、匯出、附錄、語言切換（54 項，需要 playwright 與 /tmp/lf 的 Leaflet）
node test/tool-datasets.test.mjs   # 查證把 Sentinel-2 認成本工具資料集（與 TBN 一起，40 項）
```

`ndvi.test.mjs` 不打網路：fetch 換成假的，影像是在記憶體裡現做的 COG（tile、deflate、predictor 2，
與 Earth Search 上的檔案同一種寫法），所以 COG 讀取那一層測的是真的解碼路徑；景觀指標用一塊 20×20 像元的
密植生與一塊 10×10 的水手算對照（覆蓋、塊區數、面積、邊緣密度、有效網目）。
`NDVI_FIXTURE=1 node test/ndvi.test.mjs` 會把這份結果存成 `test/fixtures/ndvi_sample.json`，給 `ndvi-ui.mjs` 當假回應。

---

## 🛡️ 三道防線（請全部設定）

### 1. 通行碼（門鎖）— 已內建
唯一能區分「你的學生」與「路過機器人」的機制，且不受校園 NAT 影響。
換通行碼只要改環境變數再重新部署即可。

### 2. Anthropic Console 花費上限（煞車）— **請自行設定**
Console → Settings → Limits → 設定每月上限。
這是最後保險：即使通行碼外流，損失有天花板。

### 3. 模型選擇（省錢）
預設已改為 **Claude Sonnet 4.6**（品質足夠、速度快、費用約 Opus 的 1/5、較少遇到 529 壅塞）。

---

## 關於 IP 速率限制（為何沒做）

原本考慮加「同 IP 每小時 N 次」，但**校園網路通常做 NAT，50 個學生對外可能是同一個 IP**。
這會導致：設太嚴 → 全班共用額度、課堂卡死；設太寬 → 對攻擊者無效（換 IP 很容易）。

因此改以**通行碼為主要控管** + **Console 花費上限為硬性後盾**。
Edge Function 另有內建防護：只允許三個指定模型、提示詞長度上限 50,000 字元（算字元不算 token：英文提示詞的字元數約是中文的 2.7 倍，英文版帶活動、NDVI 與三組資料約 38,000 字元；2026-11-10 由 24,000 放寬，舊上限會擋掉正常的英文分析）。

---

## 部署方式

### 方式 A · 拖拉部署
拖拉部署時，**必須包含 `netlify/edge-functions/` 資料夾**（zip 已含）。
Edge Function 跑在 Deno 上，不需要 build 步驟或 npm install。

### 方式 B · GitHub 連動部署（建議）

架構完全不用改，Edge Function 就是 repo 裡的一個檔案，Netlify 會自動偵測。

**🚨 唯一紅線：金鑰永遠不可進入 repo。**

環境變數只設在 Netlify Dashboard，**不要**寫進任何被提交的檔案。
GitHub 有自動掃描機制，Anthropic 金鑰一旦被提交（即使是 private repo、即使幾分鐘後刪掉），
都可能被偵測並自動撤銷；而且**刪 commit 沒用，git 歷史仍保留**。
若不慎提交，唯一正解是立刻到 Console 撤銷該金鑰並重新產生一把。

repo 應有的結構：

```
your-repo/
├── index.html
├── netlify.toml
├── .gitignore          ← 已附，排除 .env
├── .env.example        ← 範本，不含真值，可安全提交
├── README.md
├── SETUP.md
└── netlify/
    ├── edge-functions/
    │   ├── analyze.js
    │   ├── models.js
    │   ├── taxon-status.js
    │   └── verify.js
    └── shared/
        ├── model-catalog.js
        └── sse-relay.js
```

**Netlify 端設定**（Site configuration → Build & deploy）：

| 項目 | 值 |
|---|---|
| Build command | 留空 |
| Publish directory | `.`（repo 根目錄，因為 index.html 在根目錄）|

> ⚠️ Publish directory 必須對應 `index.html` 實際所在位置。
> 若之後把檔案移到 `public/`，這裡也要一起改成 `public`，
> 否則會出現「部署成功但頁面是舊的／404」這類難查的問題。

環境變數仍在 **Site configuration → Environment variables** 設定
（同前述 `ANTHROPIC_API_KEY`、`QI_PASSCODE`）。
改動環境變數後要 **Trigger deploy → Clear cache and deploy site** 才會生效。

**日常更新流程**：GitHub 上拖檔覆蓋 → commit → Netlify 自動部署 → Cmd+Shift+R 驗證頁首版號。

**Public 還是 Private repo？**
程式碼本身不含任何祕密，設 public 沒有安全問題（適合學術公開）。
但 public repo 會讓網址與通行碼機制被更多人看到；若在意就設 private。
無論哪種，「金鑰不進 repo」這條規則都不變。

**本機開發（選用）**：`netlify dev` 會讀取 `.env`；
複製 `.env.example` 成 `.env` 填入真值即可，`.gitignore` 已排除它。

部署後檢查：
1. 頁首版號應顯示 **v1.33**
2. Netlify Dashboard → Edge Functions 應看到 `analyze`、`models`、`taxon-status`、`verify`

---

## 給學生的說明範本

> 網址：https://eco4design.healsdesign.org
> 通行碼：（你設定的 QI_PASSCODE）
>
> 第一次使用請在「5 執行分析與結果」的通行碼欄位輸入通行碼，勾選「記住通行碼」即可。
> 不需要申請任何 API 金鑰。

---

## 疑難排解

| 現象 | 原因與處理 |
|---|---|
| 「伺服器尚未設定 API 金鑰」 | 環境變數沒設或沒重新部署 |
| 「通行碼不正確」 | 檢查大小寫、前後空白；確認 `QI_PASSCODE` 值 |
| 「這組通行碼已過期」 | 來賓通行碼過了到期日；在 `QI_GUEST_PASSCODES` 改日期或換一組，重新部署 |
| 429 錯誤 | 同時使用人數多，等 1–5 分鐘 |
| 529 錯誤 | Anthropic 端壅塞，非本站問題，稍後重試 |
| 分析中途斷線 | 網路不穩；重新按「開始分析」 |

若要停止服務：直接刪除 `ANTHROPIC_API_KEY` 環境變數並重新部署。

---
NTU 園藝暨景觀學系 · HEALS Design System · v1.28
