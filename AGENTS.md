# AGENTS.md

> 給所有 AI 程式代理（OpenAI Codex、Gemini、Cursor、GitHub Copilot、Claude 等）的入口說明。
> Entry point for any AI coding agent. The full working rules are in CLAUDE.md (the file name is Claude Code’s convention; the content applies to every agent).

## 工作規則

這個 repo 還沒有詳細的工作規則。動手前先讀 README 與主要程式檔；做完第一輪後，請把結構、規則、驗證與部署方式寫成 CLAUDE.md（或直接擴充本檔），之後接手的人與 AI 都會順很多。

## 這個 repo

| 項目 | 內容 |
|---|---|
| App | 檢核 · 棲共生 Qi-Coexistence |
| 網址 | https://eco4design.healsdesign.org |
| 部署 | Netlify（site ID 19059ce2-380d-4f0a-ac52-5c2c97470e1f）；推送 main 是否會自動部署、要怎麼驗證，以 CLAUDE.md 為準 |

生態共存設計工作流：OSM／iNaturalist＋Claude 產生報告；食住育架構、資源利用矩陣、棲地斷面。是 Claude API 花費的主要來源之一。

## 共通慣例

- 作者：張俊彥（Chun-Yen Chang），國立臺灣大學園藝暨景觀學系特聘教授，cycmail@ntu.edu.tw。作者不寫程式：回報時用白話說明改了什麼、怎麼驗證的、還有什麼要他決定。
- 介面、說明與回報用繁體中文（台灣用語），日期用西元。提到樹林裡的活動寫「樹林活動」，不寫「森林浴」。
- 金鑰、權杖、密碼不寫進程式碼與 commit；需要的設定用環境變數，文件只寫變數名稱。
- 只改文件、不想觸發部署時，commit 訊息加上 `[skip ci]`。
- 更多交接資料：作者 Google 雲端硬碟「工作接手包」最上層的「00 接手總說明」（作者是誰、工作偏好、所有 App 與例行排程），以及「工作接手包／App 交接資料庫」裡這個 App 的資料夾（交接說明、程式碼快照、開發時的提示詞與對話紀錄）。
