# Agent Team 場景介面

每個場景在自己的子目錄內提供原生 ES module，從 `index.js` 匯出 `createScene(canvas, { hud = true } = {})`。傳入已掛載、由 CSS 決定顯示尺寸的 canvas。回傳物件提供三個方法。

- `update(snapshot)` 接收完整的 `PublicSnapshot`，型別見 `src/contracts/public-snapshot.ts`。不得修改快照。以匿名 id 保留角色位置，時間使用 epoch 毫秒。
- `resize()` 依 canvas 顯示尺寸與裝置像素比例調整畫布，保留角色與動畫進度。
- `destroy()` 停止動畫並清除畫布。切換場景時由呼叫端移除舊的 resize 監聽、呼叫 destroy，再建立新場景、註冊 resize 並傳入最近一份快照。

連線、展示模式、數量和背景由 `viewer/main.js` 與頁面管理。場景只使用通過白名單檢查的資料，在透明畫布繪製。hud 關閉時隱藏角色計時，保留場景內的團隊標誌及狀態動作。

## 本機驗證

在專案根目錄執行 `orca plugin test . --json` 檢查展示資料結構、計數與額外欄位。執行 `python3 -m http.server 8000 --bind 127.0.0.1 --directory viewer` 後開啟 `http://127.0.0.1:8000/?demo=1`。可加上 `&bg=transparent&hud=0`。展示每 6.5 秒切換一次，第 39 秒交件，第 45.5 秒收拾離場。移除 demo 參數可檢查無 API 時的連線提示。測完以 Ctrl+C 停止伺服器。
