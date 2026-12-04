# 耿鬼：素材與動畫流程

## 檔案

| 檔案 | 用途 |
|---|---|
| `piskel_parts/*.png` | **素材來源**。Piskel 匯出的部件，每張 128×128，部件畫在原本的位置 |
| `tools/parts_order.json` | 圖層由下到上的順序，以及哪些是「替換用」（站姿隱藏） |
| `gengar3.psd` | 由部件自動組出來的分層圖（不用手動編輯） |
| `gengar3.rigby` | 骨架與動畫（Rigby2D） |
| `rig_steps.json` | 綁骨後的設定與所有動畫數值，重建時照這份套用 |
| `gengar3_sheet.png` + `.json` | **遊戲用**：128×128 一格，錨點在底部正中央 (64,128)，`frameTags` 標記 idle / walk |
| `preview.html` | 預覽（http://localhost:5180） |

## 動畫

| 動畫 | 長度 | 格（12 fps） | 循環 | 說明 |
|---|---|---|---|---|
| `idle` | 1.2 秒 | 0 ~ 13 | 是 | 待機呼吸 |
| `walk` | 0.8 秒 | 14 ~ 23 | 是 | 原地踏步，往畫面右邊走，右腳換 `leg_r_walk` |
| `shadow_ball` | 1.4 秒 | 24 ~ 40 | 否 | 影子球：後仰蓄力（換 `arm_r_2`）→ 張嘴前衝發射（換 `mouth_2`）→ 收招 |

`shadow_ball` 的事件（遊戲在這幾格觸發特效）：

| 事件 | 時間 | 動畫內第幾格 | 用途 |
|---|---|---|---|
| `charge_start` | 0.25 秒 | 第 3 格 | 開始播蓄力特效（手上的能量球、粒子） |
| `release` | 0.8 秒 | 第 10 格 | 發射飛行物，出生點約在錨點右 65、上 70（原尺寸像素） |
| `recover` | 1.0 秒 | 第 12 格 | 收招，之後可被取消或接其他動作 |

## 更新素材

1. 在 Piskel 修改，匯出部件 zip（只匯出有改的部件也可以）。
2. 把 zip 交給 Claude，或自己把 PNG 放進 `piskel_parts/`（檔名去掉 `_sprite_1` / `_1`，覆蓋同名檔）。
3. Claude 重跑：組 PSD → AutoRig → 套 `rig_steps.json` → 輸出 → 128×128 像素化 → 更新預覽。

**規則**（遵守的話，只給有改的部件就行）：

- 畫布固定 128×128，部件畫在角色身上的位置，不要另外裁切。
- 圖層（檔案）名稱固定：`body`、`tail`、`arm_l`、`arm_r`、`leg_l`、`leg_r`、`eye_l`、`eye_r`、`mouth`。`_l` / `_r` 是角色自己的左右（角色面向你時，`_l` 在畫面右邊）。
- 替換用的版本加後綴：`mouth_2`（張嘴）、`arm_r_2`（右手往前）、`leg_r_walk`（走路的右腳）。新增替換版本時，要告訴 Claude 什麼時候用，並加進 `tools/parts_order.json`。
- 不要半透明像素，背景透明。
- 腳底高度刻意不同（3/4 透視：`leg_l` 較遠、較高，`leg_r` / `leg_r_walk` 較近、較低），不需要對齊。
- 部件大幅移動或改大小時，骨頭位置會跟著變，動畫數值仍可直接套用，但效果可能要微調。

## 工具（Node.js）

```
cd tools
node parts_to_psd.js ../piskel_parts parts_order.json ../gengar3.psd ../source/gengar3_preview.png
node fit_canvas.js ../gengar3.psd ../gengar3_sheet_raw.png ../gengar3_sheet_raw.json ../gengar3_sheet.png ../gengar3_sheet.json
node build_preview.js ../gengar3_sheet.json ../preview.html "耿鬼"
```

AutoRig、套用 `rig_steps.json`、輸出 sprite sheet 要透過 Rigby2D 的工具（由 Claude 執行）。
