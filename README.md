# Agent Studio

Orca 的右側邊欄外掛（macOS、Orca 1.4.300 以上），一眼看懂所有 Agent 在做什麼。融合幾個 MIT 授權外掛的功能，跟著 Orca 的深色／淺色主題顯示。

- **最上方四顆數字**：等你、完成未讀、工作中、背景執行；按一下只看該類，再按一次回總覽。
- **分頁**：
  - 總覽：依序分區列出等你、完成未讀、工作中與背景執行，每列下方一條近 2 小時的狀態細條。用 Orca 的派工紀錄辨識由其他 Agent 派出的 Agent：主管連同派工只算一列，派工正常完成收進「派工」區，等你與中斷仍會提醒。也列出閒置、PR 與各工作區
  - 時間線：每個 Agent 一條狀態帶（30 分／2 小時／今天），派工縮排在主管下面。外掛開啟後才開始記錄，紀錄存在本機 7 天；沒有紀錄的時段畫成斜紋
  - 資源：整台電腦與各工作區的 CPU、記憶體（沒有停止按鈕）
  - 收尾：疑似機密、沒 commit、沒 push、還在跑的工作區
  - Skill：Claude、Codex、Gemini 的 skill／MCP／agent 在本機紀錄裡用了幾次、哪些沒用到（只讀名稱與次數，不讀對話內容）
  - 日誌：今天或本週各專案的 Agent 對話（來自 Orca 的對話紀錄）與 Git 提交，兩者分開列，不推論是誰做的；遠端主機標示讀不到
- 點列可跳到對應的工作區；側邊欄不放停止、刪除或改動工作的按鈕。
- 各分頁都能在 Orca「設定 → 外掛 → Agent Studio」關閉，關閉後停止對應的背景取樣。
- **Agent Team 畫面（暫停）**：`src/studio/`（匿名資料層、本機網頁伺服器）與 `viewer/`（2.5D 工作室）已有雛形，但目前不載入；之後設計成獨立視窗的工作動畫時再啟用。

## 開發

```sh
orca plugin types .            # 產生 .orca/types
npx -p typescript@5 tsc -p . --noEmit
orca plugin validate . --json
orca plugin test . --json
orca plugin check . --json
orca plugin dev watch . --json # 載入 Orca，需要使用者核准權限
```

側邊欄預覽（假資料，不需載入 Orca）：

```sh
npx esbuild preview/main.ts --bundle --outfile=preview/bundle.js
# 再用瀏覽器開 preview/index.html?tab=timeline&theme=light
# tab：overview、timeline、resources、cleanup、skills、journal；state：normal、focus、empty、error、loading
```

Agent Team 雛形的展示模式：用本機靜態伺服器開 `viewer/index.html?demo=1`。

## 授權

本專案採 MIT 授權（見 `LICENSE`）。沿用的第三方程式與素材，授權全文放在 `licenses/`，清單見 `THIRD_PARTY_NOTICES.md`。
