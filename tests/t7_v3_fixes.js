/* v3 四项修正验收（回归 + 新功能） */
'use strict';
const { loadApp } = require('./harness');
const { it, describe, assert } = require('./tt');

module.exports = function run() {
describe('v3 修正1 新增文字框默认「无绑定」', () => {
  it('F1.1 defaultTextboxConfig 默认 bindColumn 为 null（不再默认绑定姓名列）', () => {
    const app = loadApp();
    const cfg = app.defaultTextboxConfig();
    assert.equal(cfg.bindColumn, null, '默认 bindColumn 应为 null');
  });

  it('F1.2 addTextbox 后 state 文字框 bindColumn 为 null，面板 bindSel 显示「无绑定」', () => {
    const app = loadApp();
    app.addTextbox();
    const cfg = app.state.textBoxes[0];
    assert.equal(cfg.bindColumn, null);
    assert.equal(app.bindSel.value, '', 'bindSel 应显示「无绑定」(空值)');
  });

  it('F1.3 [v4] 切换文件名列不会把 null 绑定的文字框误改（绑定列与文件名列相互独立）', () => {
    const app = loadApp({ sheetJson: [{ 姓名: '甲', 公司: 'A' }, { 姓名: '乙', 公司: 'B' }] });
    // 需导入表格以触发列选项与 nameColumn
    app.state.tableData = { headers: ['姓名', '公司'], rows: [{ 姓名: '甲', 公司: 'A' }, { 姓名: '乙', 公司: 'B' }] };
    app.buildColumnOptions();
    app.state.nameColumn = '姓名';
    app.addTextbox();
    const cfg = app.state.textBoxes[0];
    // 改文件名列到「公司」
    app.fileNameColSel.value = '公司';
    app.fileNameColSel.dispatch('change');
    assert.equal(cfg.bindColumn, null, '切换文件名列不应影响文字框的绑定列(bindColumn)');
  });

  it('F1.4 新增文字框默认下划线/删除线为 false', () => {
    const app = loadApp();
    const cfg = app.defaultTextboxConfig();
    assert.equal(cfg.underline, false);
    assert.equal(cfg.linethrough, false);
  });
});

describe('v3 修正4 下划线 / 删除线', () => {
  it('F4.1 点击下划线按钮切换 obj.underline 与按钮 active，并写回 state', () => {
    const app = loadApp();
    app.addTextbox();
    const obj = app.mainCanvas.getActiveObject();
    app.underlineBtn.dispatch('click');
    assert.equal(obj.underline, true);
    assert.ok(app.underlineBtn.classList.contains('active'));
    assert.equal(app.state.textBoxes[0].underline, true, 'state 未同步 underline');
    app.underlineBtn.dispatch('click');
    assert.equal(obj.underline, false);
    assert.ok(!app.underlineBtn.classList.contains('active'));
    assert.equal(app.state.textBoxes[0].underline, false);
  });

  it('F4.2 点击删除线按钮切换 obj.linethrough 与按钮 active，并写回 state', () => {
    const app = loadApp();
    app.addTextbox();
    const obj = app.mainCanvas.getActiveObject();
    app.strikethroughBtn.dispatch('click');
    assert.equal(obj.linethrough, true);
    assert.ok(app.strikethroughBtn.classList.contains('active'));
    assert.equal(app.state.textBoxes[0].linethrough, true, 'state 未同步 linethrough');
    app.strikethroughBtn.dispatch('click');
    assert.equal(obj.linethrough, false);
    assert.equal(app.state.textBoxes[0].linethrough, false);
  });

  it('F4.3 createTextbox 把 underline/linethrough 带入离屏对象', () => {
    const app = loadApp();
    const cfg = app.defaultTextboxConfig();
    cfg.underline = true;
    cfg.linethrough = true;
    const tb = app.createTextbox(cfg, app.offCanvas, true);
    assert.equal(tb.underline, true);
    assert.equal(tb.linethrough, true);
  });

  it('F4.4 导出重建文字对象继承 underline/linethrough（批量生成路径）', () => {
    const app = loadApp({ sheetJson: [{ 姓名: '甲' }] });
    app.state.tableData = { headers: ['姓名'], rows: [{ 姓名: '甲' }] };
    app.state.fileNameColumn = '姓名';
    app.buildColumnOptions();
    app.addTextbox();
    // 走真实交互路径：点击按钮 -> obj.underline=true 且 syncActiveFromObj 写回 cfg
    app.underlineBtn.dispatch('click');
    app.strikethroughBtn.dispatch('click');
    const cfg = app.state.textBoxes[0];
    assert.equal(cfg.underline, true, '按钮点击应写回 cfg.underline');
    assert.equal(cfg.linethrough, true, '按钮点击应写回 cfg.linethrough');
    // 直接复用 createTextbox 路径（与 batchGenerate 内部一致，展开 cfg）
    const rebuilt = app.createTextbox({ ...cfg, text: '甲' }, app.offCanvas, true);
    assert.equal(rebuilt.underline, true, '导出对象缺少下划线');
    assert.equal(rebuilt.linethrough, true, '导出对象缺少删除线');
  });

  it('F4.5 syncPanelFromActive 把下划线/删除线状态镜像到按钮', () => {
    const app = loadApp();
    app.addTextbox();
    const obj = app.mainCanvas.getActiveObject();
    obj.underline = true;
    obj.linethrough = false;
    app.syncPanelFromActive();
    assert.ok(app.underlineBtn.classList.contains('active'));
    assert.ok(!app.strikethroughBtn.classList.contains('active'));
  });
});

describe('v3 修正3 字体颜色即时同步 + 编辑文字不丢样式', () => {
  it('F3.1 colorInput 的 change 监听把 fill 写入活动对象并重绘', () => {
    const app = loadApp();
    app.addTextbox();
    const obj = app.mainCanvas.getActiveObject();
    app.colorInput.value = '#00ff00';
    const before = app.mainCanvas._renderCount;
    app.colorInput.dispatch('change');
    assert.equal(obj.fill, '#00ff00', 'change 后 fill 未更新');
    assert.ok(app.mainCanvas._renderCount > before, 'change 后未重绘');
  });

  it('F3.2 colorInput 的 input 监听同样即时写入 fill', () => {
    const app = loadApp();
    app.addTextbox();
    const obj = app.mainCanvas.getActiveObject();
    app.colorInput.value = '#123456';
    app.colorInput.dispatch('input');
    assert.equal(obj.fill, '#123456');
  });

  it('F3.3 编辑文字内容后颜色不被清空（cfg 样式回灌）', () => {
    const app = loadApp();
    app.addTextbox();
    const obj = app.mainCanvas.getActiveObject();
    const cfg = app.state.textBoxes[0];
    // 先改颜色
    obj.fill = '#abcdef';
    cfg.fill = '#abcdef';
    obj.underline = true;
    cfg.underline = true;
    // 编辑文字内容
    app.textArea.value = '新内容';
    app.textArea.dispatch('input');
    assert.equal(obj.text, '新内容');
    assert.equal(obj.fill, '#abcdef', '编辑文字后颜色被丢失');
    assert.equal(obj.underline, true, '编辑文字后下划线被丢失');
  });

  it('F3.4 预览态下属性面板锁定，textArea 编辑早退（不写回 cfg，样式不丢）', () => {
    const app = loadApp({ sheetJson: [{ 姓名: '甲' }] });
    app.state.tableData = { headers: ['姓名'], rows: [{ 姓名: '甲' }] };
    app.state.nameColumn = '姓名';
    app.buildColumnOptions();
    app.addTextbox();
    const obj = app.mainCanvas.getActiveObject();
    const cfg = app.state.textBoxes[0];
    obj.fill = '#111111'; cfg.fill = '#111111';
    app.setPreviewRow(0); // 进入预览态：discardActiveObject + disablePanel
    assert.ok(app.panel.classList.contains('disabled'), '预览态面板应禁用');
    const before = cfg.text;
    app.textArea.value = '预览不写回';
    app.textArea.dispatch('input'); // 预览态无 active object，监听应早退
    assert.equal(cfg.text, before, '预览态不应写回 cfg.text');
    assert.equal(cfg.fill, '#111111', '预览态不应清空颜色');
  });
});

describe('v3 修正2 下载/导出不再滚动页面', () => {
  it('F2.1 triggerDownload 创建的锚点为 fixed 离屏定位（不撑高文档）', () => {
    const app = loadApp();
    const body = app.__doc.body;
    body._children = [];
    app.triggerDownload(new app.__sandbox.Blob(['x'], { type: 'image/png' }), 'test.png');
    const anchor = body._children[body._children.length - 1];
    assert.equal(anchor.style.position, 'fixed', '下载锚点应为 position:fixed');
    assert.equal(anchor.style.pointerEvents, 'none');
    assert.equal(anchor.style.left, '-99999px');
  });
});
};
