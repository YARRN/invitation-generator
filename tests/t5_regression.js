/* 历史 Bug 回归（A 缩放 / B 预览态锁定 / C 离屏独立背景实例）+ 导出 z-order */
'use strict';
const { loadApp } = require('./harness');
const { it, describe, assert } = require('./tt');

const ROWS = [
  { 姓名: '张三', 公司: 'A公司' },
  { 姓名: '李四', 公司: 'B公司' }
];
function importTable(app, rows) {
  const data = rows || ROWS;                      // 修复：允许省略 rows，默认用 ROWS
  app.state.tableData = { headers: Object.keys(data[0]), rows: data };
  app.state.nameColumn = Object.keys(data[0])[0];
  app.buildColumnOptions();
}

module.exports = function run() {

describe('回归 Bug A：缩放保留 scaleX/scaleY + fontSize（不烘焙进 width 后重置 1）', () => {

  it('A.1 文字缩放后 cfg 保留 scaleX/scaleY，且未被重置为 1', () => {
    const app = loadApp();
    app.addTextbox();
    const obj = app.mainCanvas.getActiveObject();
    const origWidth = obj.width, origFont = obj.fontSize;
    obj.scaleX = 2.5; obj.scaleY = 2.5;
    app.mainCanvas.fire('object:modified', { target: obj });
    const cfg = app.state.textBoxes[0];
    assert.equal(cfg.scaleX, 2.5, 'scaleX 被吞');
    assert.equal(cfg.scaleY, 2.5, 'scaleY 被吞');
    assert.equal(cfg.width, origWidth, 'width 不应被烘焙放大');
    assert.equal(cfg.fontSize, origFont, 'fontSize 不应被改写');
  });

  it('A.2 导出重建的文字对象继承 scaleX/scaleY/fontSize/width，几何与主画布一致', async () => {
    const app = loadApp();
    importTable(app);
    app.addTextbox();
    const obj = app.mainCanvas.getActiveObject();
    obj.scaleX = 1.7; obj.scaleY = 1.4; obj.left = 111; obj.top = 222; obj.angle = 15;
    app.mainCanvas.fire('object:modified', { target: obj });
    await app.batchGenerate();
    const rebuilt = app.offCanvas.getObjects().find(o => o.layerType === 'text');
    assert.equal(rebuilt.scaleX, 1.7);
    assert.equal(rebuilt.scaleY, 1.4);
    assert.equal(rebuilt.left, 111);
    assert.equal(rebuilt.top, 222);
    assert.equal(rebuilt.angle, 15);
    assert.equal(rebuilt.fontSize, obj.fontSize);
    assert.equal(rebuilt.width, obj.width);
  });

  it('A.3 形状缩放同样分离保存（width/height 与 scale 不混淆，rx 不联动）', () => {
    const app = loadApp();
    app.addShape('rect');
    const obj = app.mainCanvas.getActiveObject();
    const w0 = obj.width, h0 = obj.height, rx0 = obj.rx;
    obj.scaleX = 3; obj.scaleY = 0.5;
    app.mainCanvas.fire('object:scaling', { target: obj });
    const cfg = app.state.shapes[0];
    assert.equal(cfg.width, w0, 'width 被烘焙');
    assert.equal(cfg.height, h0, 'height 被烘焙');
    assert.equal(cfg.scaleX, 3);
    assert.equal(cfg.scaleY, 0.5);
    assert.equal(cfg.rx, rx0, 'rx 不应随缩放改变');
  });

});

describe('回归 Bug B：预览态锁定（不污染模板）', () => {

  it('B.1 syncActiveFromObj 在预览态早退，不写回模板', () => {
    const app = loadApp();
    importTable(app);
    app.addTextbox();
    const obj = app.mainCanvas.getActiveObject();
    const snapshot = JSON.stringify(app.state.textBoxes[0]);
    app.state.previewRow = 0;
    obj.left = 999; obj.top = 999; obj.scaleX = 9; obj.text = '被污染';
    app.syncActiveFromObj();
    assert.equal(JSON.stringify(app.state.textBoxes[0]), snapshot, '预览态下模板被污染');
  });

  it('B.2 syncPanelFromActive 在预览态早退且强制禁用面板', () => {
    const app = loadApp();
    importTable(app);
    app.addTextbox();
    app.state.previewRow = 0;
    app.enablePanel();
    app.syncPanelFromActive();
    assert.equal(app.panel.classList.contains('disabled'), true, '预览态属性面板未锁死');
  });

  it('B.3 setPreviewRow 锁定画布 selection/skipTargetFind + 清空选中', () => {
    const app = loadApp();
    importTable(app);
    app.addTextbox();
    app.setPreviewRow(0);
    assert.equal(app.mainCanvas.selection, false, 'selection 未锁');
    assert.equal(app.mainCanvas.skipTargetFind, true, 'skipTargetFind 未开');
    assert.equal(app.mainCanvas.getActiveObject(), null, '选中未清空');
    assert.equal(app.panel.classList.contains('disabled'), true, '属性面板未禁用');
  });

  it('B.4 [关键] 预览态图层面板整体禁用（CSS disabled）', () => {
    const app = loadApp();
    importTable(app);
    app.addTextbox();
    app.setPreviewRow(0);
    assert.equal(app.layerPanel.classList.contains('disabled'), true, '预览态图层面板未禁用');
  });

  it('B.5 [关键] 预览态图层面板各操作函数逐个早退（双保险）', () => {
    const app = loadApp();
    importTable(app);
    app.addTextbox();
    app.addShape('rect');
    const objs = app.mainCanvas.getObjects().slice();
    const orderBefore = objs.map(o => o.objId);
    app.setPreviewRow(0);

    app.selectLayer(objs[0]);
    assert.equal(app.mainCanvas.getActiveObject(), null, 'selectLayer 未早退');

    app.toggleLayerVisible(objs[0]);
    assert.equal(objs[0].visible, true, 'toggleLayerVisible 未早退');

    app.moveLayer(objs[0], 'up');
    assert.deep(app.mainCanvas.getObjects().map(o => o.objId), orderBefore, 'moveLayer 未早退');

    app.deleteLayer(objs[0]);
    assert.equal(app.mainCanvas.getObjects().length, 2, 'deleteLayer 未早退');

    const bgBefore = app.state.bgVisible;
    app.toggleBgVisible();
    assert.equal(app.state.bgVisible, bgBefore, 'toggleBgVisible 未早退');
  });

  it('B.6 exitPreview 完整恢复交互（selection / 图层面板 / 退出按钮）', () => {
    const app = loadApp();
    importTable(app);
    app.addTextbox();
    app.setPreviewRow(0);
    app.exitPreview();
    assert.equal(app.state.previewRow, null);
    assert.equal(app.mainCanvas.selection, true);
    assert.equal(app.mainCanvas.skipTargetFind, false);
    assert.equal(app.layerPanel.classList.contains('disabled'), false, '图层面板未恢复');
    assert.equal(app.__doc.getElementById('exitPreviewBtn').style.display, 'none');
  });

  it('B.7 预览态下 refreshCanvasText 用行数据显示但 cfg.text 保持占位', () => {
    const app = loadApp();
    importTable(app);
    app.addTextbox();
    app.state.textBoxes[0].bindColumn = '姓名';
    app.mainCanvas.getObjects()[0].bindColumn = '姓名';
    const placeholder = app.state.textBoxes[0].text;
    app.setPreviewRow(0);
    assert.equal(app.mainCanvas.getObjects()[0].text, '张三', '预览未替换显示文字');
    assert.equal(app.state.textBoxes[0].text, placeholder, '占位文字被覆盖');
    assert.equal(app.mainCanvas.getObjects()[0].editable, false, '预览态文字仍可编辑');
  });

  it('B.8 退出预览后画布文字回到占位文字', () => {
    const app = loadApp();
    importTable(app);
    app.addTextbox();
    app.state.textBoxes[0].bindColumn = '姓名';
    app.mainCanvas.getObjects()[0].bindColumn = '姓名';
    const placeholder = app.state.textBoxes[0].text;
    app.setPreviewRow(0);
    app.exitPreview();
    assert.equal(app.mainCanvas.getObjects()[0].text, placeholder);
    assert.equal(app.mainCanvas.getObjects()[0].editable, true);
  });

});

describe('回归 Bug C：离屏使用独立 fabric.Image 实例', () => {

  it('C.1 [关键] 批量导出的背景实例 !== 主画布 cachedBgImage', async () => {
    const app = loadApp();
    importTable(app);
    app.state.bgSrc = 'data:image/png;base64,AAA';
    await app.setBackgroundOnCanvas(app.mainCanvas, app.state.bgSrc);
    const mainBg = app.mainCanvas._backgroundImage;
    assert.ok(mainBg, '主画布应有背景实例');
    app.addTextbox();
    await app.batchGenerate();
    const offBg = app.offCanvas._backgroundImage;
    assert.ok(offBg, '离屏应有背景实例');
    assert.notEqual(offBg, mainBg, '离屏与主画布共用了同一个 fabric.Image 实例（Bug C 复发）');
    assert.notEqual(offBg._instanceId, mainBg._instanceId, '实例 id 相同 -> 同一对象');
  });

  it('C.2 主画布背景实例在批量导出后未被离屏改写（left/top/scale 不被污染）', async () => {
    const app = loadApp();
    importTable(app);
    app.state.bgSrc = 'data:image/png;base64,AAA';
    await app.setBackgroundOnCanvas(app.mainCanvas, app.state.bgSrc);
    const mainBg = app.mainCanvas._backgroundImage;
    const snap = JSON.stringify({ l: mainBg.left, t: mainBg.top, sx: mainBg.scaleX, sy: mainBg.scaleY });
    app.addTextbox();
    app.offCanvas.setDimensions({ width: 800, height: 800 }); // 让离屏尺寸不同以放大污染影响
    await app.batchGenerate();
    const after = JSON.stringify({ l: mainBg.left, t: mainBg.top, sx: mainBg.scaleX, sy: mainBg.scaleY });
    assert.equal(after, snap, '主画布背景实例被离屏渲染污染');
  });

  it('C.3 loadFabricImage 只在导出开始时加载一次（不逐行重复加载）', async () => {
    const app = loadApp();
    importTable(app, [{ 姓名: 'a' }, { 姓名: 'b' }, { 姓名: 'c' }, { 姓名: 'd' }]);
    app.state.bgSrc = 'data:image/png;base64,AAA';
    app.addTextbox();
    const before = app.__fabric.Image._seq;
    await app.batchGenerate();
    const created = app.__fabric.Image._seq - before;
    assert.equal(created, 1, '4 行数据应只创建 1 个离屏背景实例，实际创建 ' + created);
  });

  it('C.4 bgVisible=false 时离屏不设置背景', async () => {
    const app = loadApp();
    importTable(app);
    app.state.bgSrc = 'data:image/png;base64,AAA';
    app.state.bgVisible = false;
    app.addTextbox();
    await app.batchGenerate();
    assert.equal(app.offCanvas._backgroundImage, null, 'bgVisible=false 时离屏仍设了背景');
  });

  it('C.5 [遗留项复核] loadFabricImage 位于 try 内：加载失败走统一 alert 且按钮不卡死', async () => {
    const app = loadApp();
    importTable(app);
    app.state.bgSrc = 'data:image/png;base64,BAD';
    app.addTextbox();
    app.__fabric.__failImageLoad = true;
    await app.batchGenerate();
    const msg = app.__alerts.join(' | ');
    assert.ok(/批量生成出错/.test(msg), '背景加载失败未走统一 alert 分支，实际 alerts: ' + JSON.stringify(app.__alerts));
    assert.equal(app.batchBtn.disabled, false, '按钮卡在 disabled（finally 未复原）');
    assert.equal(app.batchBtn.textContent, '批量生成 ZIP', '按钮文案未复原，实际 ' + app.batchBtn.textContent);
  });

});

describe('导出 z-order：文字必须在形状之上', () => {

  it('Z.1 [关键] 导出遍历 mainCanvas.getObjects() 顺序重建，形状在文字之下', async () => {
    const app = loadApp();
    importTable(app);
    app.addTextbox();
    app.addShape('rect');
    assert.deep(app.mainCanvas.getObjects().map(o => o.layerType), ['shape', 'text'], '前置条件');
    await app.batchGenerate();
    const offTypes = app.offCanvas.getObjects().map(o => o.layerType);
    assert.deep(offTypes, ['shape', 'text'], '导出层序错误：文字未在形状之上');
  });

  it('Z.2 [关键] 图层面板调序后，导出层序跟随（任意 z-order 保真）', async () => {
    const app = loadApp();
    importTable(app);
    app.addTextbox();
    app.addShape('rect');
    const shapeObj = app.mainCanvas.getObjects()[0];
    app.moveLayer(shapeObj, 'up');   // 形状升到文字之上
    assert.deep(app.mainCanvas.getObjects().map(o => o.layerType), ['text', 'shape']);
    await app.batchGenerate();
    assert.deep(app.offCanvas.getObjects().map(o => o.layerType), ['text', 'shape'],
      '调序后导出层序未跟随主画布');
  });

  it('Z.3 复杂层序（形状-文字-形状-文字）逐一保真', async () => {
    const app = loadApp();
    importTable(app);
    app.addTextbox();  app.addShape('rect');
    app.addTextbox();  app.addShape('block');
    const mainIds = app.mainCanvas.getObjects().map(o => o.objId);
    await app.batchGenerate();
    const offIds = app.offCanvas.getObjects().map(o => o.objId);
    assert.deep(offIds, mainIds, '导出对象顺序与主画布不一致');
  });

  it('Z.4 隐藏图层（cfg.visible=false）不进入导出', async () => {
    const app = loadApp();
    importTable(app);
    app.addTextbox();
    app.addShape('rect');
    const shapeObj = app.mainCanvas.getObjects().find(o => o.layerType === 'shape');
    app.toggleLayerVisible(shapeObj);
    await app.batchGenerate();
    const offTypes = app.offCanvas.getObjects().map(o => o.layerType);
    assert.deep(offTypes, ['text'], '隐藏的形状仍被导出');
  });

  it('Z.5 形状无绑定列也能正常导出（不依赖 row 数据）', async () => {
    const app = loadApp();
    importTable(app);
    app.addShape('rect');   // 只有形状，没有文字
    await app.batchGenerate();
    assert.equal(app.offCanvas.getObjects().length, 1);
    assert.equal(app.offCanvas.getObjects()[0].layerType, 'shape');
    assert.ok(/已生成 2 张/.test(app.__alerts.join(' ')), '导出未成功完成: ' + JSON.stringify(app.__alerts));
  });

  it('Z.6 导出的形状继承 rx/ry/fill/opacity/angle', async () => {
    const app = loadApp();
    importTable(app);
    app.addShape('rect');
    const obj = app.mainCanvas.getActiveObject();
    obj.set({ rx: 33, ry: 11, fill: '#abcdef', opacity: 0.42, angle: 30 });
    app.mainCanvas.fire('object:modified', { target: obj });
    await app.batchGenerate();
    const r = app.offCanvas.getObjects()[0];
    assert.equal(r.rx, 33); assert.equal(r.ry, 11);
    assert.equal(r.fill, '#abcdef'); assert.equal(r.opacity, 0.42);
    assert.equal(r.angle, 30);
  });

});
};
