# Agent Studio

Felix 的個人 Orca 外掛（macOS、Orca 1.4.300 以上）。融合幾個 MIT 授權外掛的功能，並加上可直播的 Agent Team 畫面。

- **右側邊欄「Agent Studio」**：最上方顯示「等你／工作中」，分頁切換：
  - 總覽：誰在等你、誰在工作、各 worktree 與 PR 狀態
  - 資源：整台電腦與各 worktree 的 CPU、記憶體（沒有停止按鈕）
  - 收尾：沒 commit、沒 push、有 stash 的 worktree
- **Agent Team 畫面**：點狀態列「Agent Team」會在 Orca 開分頁；直播時 OBS 瀏覽器來源使用 `http://127.0.0.1:47321/`。畫面只收匿名代號、角色、狀態與時間。
- 各分頁與 Agent Team 畫面都能在 Orca「設定 → 外掛 → Agent Studio」關閉，關閉後停止對應的背景取樣。

## 開發

```sh
orca plugin types .            # 產生 .orca/types
npx -p typescript@5 tsc -p . --noEmit
orca plugin validate . --json
orca plugin test . --json
orca plugin check . --json
orca plugin dev watch . --json # 載入 Orca，需要 Felix 核准權限
```

Agent Team 畫面不連 Orca 的展示模式：開 `viewer/index.html?demo=1`。

## 授權

本專案 MIT。沿用的第三方程式與素材，授權全文放在 `licenses/`，清單見 `THIRD_PARTY_NOTICES.md`。
