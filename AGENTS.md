# Agent Studio 開發規則

## 結構與負責範圍
- `orca-plugin.json`、`src/worker.ts`、`src/panel/*`、`src/contracts/*`、`src/core/*`、`THIRD_PARTY_NOTICES.md`、`README.md`、`AGENTS.md`：只由主管修改。需要新增設定、capability、事件或共用請求時，在回報中列出要加的內容。
- `src/features/<id>/`：單一功能模組。背景程式部分 export 一個 `WorkerFeature`（`src/contracts/feature.ts`），側邊欄分頁的畫面寫在 `view.ts`（輸出 HTML，所有外部字串都要跳脫，要能在 node 測試裡驗證），由 `src/panel/` 的 HTML 外殼呼叫。
- 功能自己的 panel 請求寫在 `src/features/<id>/protocol.ts`（module augmentation），名稱以 `<id>.` 開頭。
- `src/studio/`：Agent Team 資料層、隱私過濾、本機網頁伺服器。`viewer/`：Agent Team 網頁與場景。兩者只透過 `src/contracts/public-snapshot.ts` 溝通。

## 必守
- 隱私：送到 `viewer/` 的資料只能是 `PublicSnapshot` 的白名單欄位，不得含任意字串。
- 側邊欄不放會停止、刪除或改動工作的按鈕；點列跳到對應 workspace 可以。
- 不做音效與快捷鍵。
- 側邊欄是 HTML 面板：顏色只用 `src/panel/style.ts` 定義的主題變數與四種狀態色，深色、淺色都要檢查；不載入外部網路資源。
- 不引入 npm 執行期依賴；需要第三方程式就放進自己的目錄並附授權。不提交 `node_modules/`。
- 沿用 MIT 外掛的程式碼時，在檔案開頭註明來源 repo 與 commit，並把對方 LICENSE 全文存成 `licenses/<來源名>.txt`。

## 檢查
```sh
orca plugin types . && npx -p typescript@5 tsc -p . --noEmit
orca plugin validate . --json && orca plugin test . --json && orca plugin check . --json
```
改到畫面時，另用 `preview/` 的預覽頁截圖檢查深淺兩色與 300px、360px 寬度（指令見 README）。
`orca plugin dev watch` 會要求使用者核准權限，worker 不得自行加 `--approve`。
