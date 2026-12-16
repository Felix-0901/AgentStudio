# Agent Studio

Felix 的個人 Orca 外掛（macOS、Orca 1.4.300 以上）。融合幾個 MIT 授權外掛的功能，並加上可直播的 Agent Team 畫面。

- **右側邊欄「Agent Studio」**：最上方顯示「等你／工作中／未讀」，分頁切換：
  - 總覽：依序分區列出等你、完成未讀、工作中與背景執行；上方四顆按鈕可只看單一類別。用 Orca 的派工紀錄辨識由其他 Agent 派出的 Agent：主管連同派工只算一列，派工正常完成收進「派工」區，等你與中斷仍會提醒。也列出各 worktree 與 PR 狀態
  - 資源：整台電腦與各 worktree 的 CPU、記憶體（沒有停止按鈕）
  - 收尾：沒 commit、沒 push、有 stash 的 worktree
  - Skill：Claude、Codex、Gemini 的 skill／MCP／agent 在本機紀錄裡用了幾次、哪些沒用到（只讀名稱與次數，不讀對話內容）
- 各分頁都能在 Orca「設定 → 外掛 → Agent Studio」關閉，關閉後停止對應的背景取樣。
- **Agent Team 畫面（暫停）**：`src/studio/`（匿名資料層、本機網頁伺服器）與 `viewer/`（2.5D 工作室）已有雛形，但第一版不載入；之後重新設計多種場景時再啟用。

## 開發

```sh
orca plugin types .            # 產生 .orca/types
npx -p typescript@5 tsc -p . --noEmit
orca plugin validate . --json
orca plugin test . --json
orca plugin check . --json
orca plugin dev watch . --json # 載入 Orca，需要 Felix 核准權限
```

Agent Team 雛形的展示模式：用本機靜態伺服器開 `viewer/index.html?demo=1`。

## 授權

本專案採 MIT 授權（見 `LICENSE`）。沿用的第三方程式與素材，授權全文放在 `licenses/`，清單見 `THIRD_PARTY_NOTICES.md`。
