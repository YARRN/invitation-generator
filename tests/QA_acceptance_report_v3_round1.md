# 验收报告：邀请函生成器 v3 四项修正（第 1 轮 QA 独立复核）

- **QA**：严过关（Yan）
- **待测**：`index.html`（v2 增量，单文件）
- **结论**：4 项修正 **全部 PASS**；实测 `Total 109 / Passed 109 / Failed 0`；智能路由判定 **NoOne（成功，无需退回工程师）**。
- **语法校验**：`node --check tests/inline_1.js` → SYNTAX_OK（提取自 index.html 的唯一内联 script）。

---

## 一、逐条修正证据（独立源码核对）

### 修正 1：文字图层默认「无绑定」 —— ✅ PASS
| 子项 | 证据（index.html 行号） | 结论 |
|---|---|---|
| `defaultTextboxConfig.bindColumn` 为 `null` | L515 `bindColumn: null, // 默认「无绑定（固定文字）」` | ✅ |
| 新增文字框 `bindSel` 默认空 | `addTextbox()`(L564)→`defaultTextboxConfig()`→bindColumn=null；`syncPanelFromActive`(L1116) `setIfNotFocused(bindSel, obj.bindColumn \|\| '')` → `''` | ✅ |
| 图层名显示文字内容 | `renderLayerPanel`(L988) `cfg.bindColumn ? String(cfg.bindColumn) : (cfg.text ? cfg.text.slice(0,6) : '文字')` | ✅ |
| `nameColSel` change 重绑只动原本绑旧姓名列的框 | L877 `state.textBoxes.forEach(t => { if (t.bindColumn === oldName) t.bindColumn = newName; });`（null 框 `t.bindColumn===oldName` 恒 false） | ✅ |

- 测试覆盖：F1.1 ~ F1.4 全绿（含「切换姓名列不误改 null 框」F1.3）。

### 修正 2：页面不跳底 —— ✅ PASS（含 1 点信息级说明）
| 子项 | 证据 | 结论 |
|---|---|---|
| 下载锚点 `position:fixed` 离屏 | `triggerDownload`(L485) `a.style.position='fixed'`(L491) **在** `document.body.appendChild(a)`(L495) **之前**；`left='-99999px'`(L492)、`top='0'`(L493)、`pointerEvents='none'`(L494) | ✅ |
| 点击不触发文档滚动 | fixed + 负偏移离屏，元素不进入文档流 | ✅ |
| `<canvas id="offscreen">` 为 `position:fixed` | L378 `style="position:fixed; left:-99999px; top:0; pointer-events:none;"`（**grep 确认**，非仅看报告） | ✅ |

- 测试 F2.1 覆盖锚点 `position/pointerEvents/left`。
- ⚠️ **信息级说明（非缺陷、非回归）**：Fabric.js 5 初始化时会把该 `<canvas>` 包进 `.canvas-container`（`position:relative`，尺寸=画布）并把 canvas 元素自身的 position 覆盖为 `absolute`。因此内联的 `position:fixed` 在**真实浏览器运行时**可能被 fabric 覆盖为 `absolute`；但 `absolute`/`fixed` 均不占文档流，且 wrapper 行为与 v2 一致，不会比 v2 更糟，也**不会导致下载时跳底**（跳底由锚点 fixed 修复）。建议真实浏览器冒烟一次确认无任何滚动。

### 修正 3：字体颜色即时同步 + 编辑文字不丢样式 —— ✅ PASS
| 子项 | 证据 | 结论 |
|---|---|---|
| `colorInput` 的 `change` 与 `input` 共用处理函数 | L1162 `colorInput.addEventListener('input', ...)`；L1164 `colorInput.addEventListener('change', ...)`；两者均 `applyToActive(o => { o.fill = colorInput.value; })` | ✅ |
| `applyToActive` 即时写 `obj.fill` + `renderAll` | L1131-1138（mutate → `setCoords` → `renderAll` → `syncActiveFromObj`） | ✅ |
| `textArea` 编辑后从 cfg 回灌全部样式并 `renderAll` | L1212-1238：`obj.set('text', ...)`(L1220) → `obj.set({ fill,fontWeight,fontStyle,underline,linethrough,fontFamily,fontSize,textAlign,lineHeight,opacity })`(L1222-1233) → `mainCanvas.renderAll()`(L1235)。**10 项样式与需求逐字对应** | ✅ |
| 预览态（getActiveObject 为空）早退 | L1213 `obj = mainCanvas.getActiveObject()`；L1214 `cfg = obj && ...`；L1215 `if (!cfg) return;` | ✅ |
| 选色后 `obj.fill` 立即等于所选、画布重绘 | F3.1/F3.2 证实 | ✅ |
| 编辑文字后颜色/粗斜体不丢（含下划线/删除线） | F3.3 证实（编辑后 `obj.fill==='#abcdef'`、`obj.underline===true`） | ✅ |
| 预览态锁定行为（disablePanel/skipTargetFind）仍有效 | F3.4 + B 系列回归全绿 | ✅ |

### 修正 4：下划线 / 删除线 —— ✅ PASS
| 子项 | 证据 | 结论 |
|---|---|---|
| `defaultTextboxConfig` 与 `createTextbox` options 含 `underline`/`linethrough` | L530-531（`underline:false, linethrough:false`）；L548-549（`underline: cfg.underline, linethrough: cfg.linethrough`） | ✅ |
| 右侧面板 toggle-group 含 `#underlineBtn`/`#strikethroughBtn` | L302-303 | ✅ |
| `syncActiveFromObj` 文字分支回写 `cfg.underline/cfg.linethrough` | L687-688 | ✅ |
| `syncPanelFromActive` 文字分支 toggle 按钮 active | L1110-1111 `underlineBtn.classList.toggle('active', !!obj.underline)` 等 | ✅ |
| 点击可切换且写回 | L1187-1202（underline/strikethrough 各自 handler） | ✅ |
| 离屏导出 `createTextbox({...cfg, text}, offCanvas, true)` 带入 | L1334（展开 cfg，含 underline/linethrough） | ✅ |

- 测试 F4.1 ~ F4.5 全绿（切换/写回/离屏继承/批量导出路径/面板镜像）。

---

## 二、历史 Bug 回归（独立实跑用例，全绿）

- **Bug A（缩放保留 scaleX/scaleY+fontSize，不烘焙进 width）**：A.1 / A.2 / A.3 ✅
- **Bug B（预览态锁定模板）**：B.1~B.8 ✅（syncActiveFromObj/syncPanelFromActive 早退、selection/skipTargetFind 锁定、图层面板禁用、退出恢复）
- **Bug C（离屏独立 fabric.Image 实例，不共用主画布 cachedBgImage）**：C.1/C.2/C.3/C.4/C.5 ✅
- **v2 五个 Bug**：文件名去重 R4.11；setIfNotFocused 跳过聚焦回写 R2.11/2.12/2.13；预览中导入新表复位 E.15；面板改角 setCoords E.16；图层标签刷新 E.17 ✅
- 其余 R1/R2/R3/R4/Z/E 共 109 项用例全部 PASS。

---

## 三、Bug 列表
- **源码缺陷：0 个**（无 FAIL、无源码 Bug）。

## 四、测试资产建议（非缺陷，QA 自修范畴，本轮未改动）
1. 无自动化用例断言 `#offscreen` 的 `position:fixed`（目前仅源码 grep 确认）；建议补一条样式断言防回归改写。
2. 无自动化用例断言「无绑定文字框图层名显示文字内容」（L988 行为仅源码确认）；建议补一条图层名断言。
3. F2.1 未断言锚点 `top`；需求措辞为「left/top 负」，实现 `top:'0'`。`top:'0'` 在 `position:fixed` 下仍离屏且安全，属轻微偏离需求措辞，功能无碍。

## 五、智能路由判定
- **源码 Bug → Engineer**：无（寇豆码 N/A，无失败点需交回）。
- **测试资产自身缺陷 → QA 自修**：无导致失败者；上述为覆盖度增强建议，不阻塞本轮。
- **结论**：全过 → **NoOne / 成功**。本轮（第 1 轮）即可收口，无需进入第 2 轮。
