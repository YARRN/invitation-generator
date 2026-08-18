/* 需求3：图层面板（列出/选中/显隐/删除/调序/高亮） */
'use strict';
const { loadApp } = require('./harness');
const { it, describe, assert } = require('./tt');

function layerRows(app) {
  return app.__doc.getElementById('layerList')._children;
}
function rowLabels(app) {
  return layerRows(app).map(r => {
    const m = r.innerHTML.match(/<span class="layer-name">([\s\S]*?)<\/span>/);
    return m ? m[1] : '';
  });
}

module.exports = function run() {
describe('需求3 图层面板', () => {

  it('R3.1 初始只有「背景」行，且仅提供显隐按钮（不可调序/删除）', () => {
    const app = loadApp();
    app.renderLayerPanel();
    const rows = layerRows(app);
    assert.equal(rows.length, 1);
    assert.deep(rows[0]._dataActs, ['toggleBg'], '背景行只应有 toggleBg，不含 up/down/del');
  });

  it('R3.2 列出三类图层：背景 + 形状 + 文字', () => {
    const app = loadApp();
    app.addTextbox();
    app.addShape('rect');
    app.renderLayerPanel();
    const labels = rowLabels(app);
    assert.equal(labels.length, 3, '应有 3 行，实际 ' + labels.length + ' -> ' + JSON.stringify(labels));
    // 渲染顺序：背景行最先 append（index 0），其后是对象（顶->底）
    assert.equal(labels[0], '背景', '背景行应最先渲染(index 0)');
    assert.ok(labels.some(l => l.indexOf('形状') === 0), '缺少形状行');
    assert.ok(labels.some(l => l.indexOf('文字') === 0), '缺少文字行');
  });

  it('R3.3 图层列表按「顶 -> 底」显示（背景在最后一行）', () => {
    const app = loadApp();
    app.addTextbox();
    app.addShape('rect');   // shape 在 index0（底），text 在 index1（顶）
    app.renderLayerPanel();
    const labels = rowLabels(app);
    // 渲染顺序：背景先 append，然后 objs 从顶到底
    assert.equal(labels[0], '背景');
    assert.ok(labels[1].indexOf('文字') === 0, '第二行应是顶层文字，实际 ' + labels[1]);
    assert.ok(labels[2].indexOf('形状') === 0, '第三行应是底层形状，实际 ' + labels[2]);
  });

  it('R3.4 形状标签按 rx 区分「圆角矩形」/「纯色块」', () => {
    const app = loadApp();
    app.addShape('rect');
    app.renderLayerPanel();
    assert.ok(rowLabels(app).some(l => l.indexOf('圆角矩形') >= 0), '缺少圆角矩形标签');
    const app2 = loadApp();
    app2.addShape('block');
    app2.renderLayerPanel();
    assert.ok(rowLabels(app2).some(l => l.indexOf('纯色块') >= 0), '缺少纯色块标签');
  });

  it('R3.5 每个形状/文字行都有 vis/up/down/del 四个操作', () => {
    const app = loadApp();
    app.addTextbox();
    app.addShape('rect');
    app.renderLayerPanel();
    const rows = layerRows(app).slice(1);
    rows.forEach((r, i) => {
      assert.deep(r._dataActs, ['vis', 'up', 'down', 'del'], '第 ' + i + ' 个对象行操作不全');
    });
  });

  it('R3.6 当前选中图层高亮（active class）', () => {
    const app = loadApp();
    app.addTextbox();
    app.addShape('rect');   // 选中态 = shape
    app.renderLayerPanel();
    const rows = layerRows(app);
    const activeRows = rows.filter(r => /\bactive\b/.test(r.className));
    assert.equal(activeRows.length, 1, '应恰有 1 行高亮，实际 ' + activeRows.length);
    assert.ok(activeRows[0].innerHTML.indexOf('形状') >= 0, '高亮行应为当前选中的形状');
  });

  it('R3.7 selectLayer 选中图层 -> activeObject 切换 + 面板回显', () => {
    const app = loadApp();
    app.addTextbox();
    app.addShape('rect');
    const textObj = app.mainCanvas.getObjects().find(o => o.layerType === 'text');
    app.selectLayer(textObj);
    assert.equal(app.mainCanvas.getActiveObject(), textObj);
    assert.equal(app.__doc.getElementById('textSection').style.display, '', '应切到文字属性段');
  });

  it('R3.8 toggleLayerVisible 切换 obj.visible 与 cfg.visible 双写', () => {
    const app = loadApp();
    app.addShape('rect');
    const obj = app.mainCanvas.getObjects()[0];
    assert.equal(obj.visible, true);
    app.toggleLayerVisible(obj);
    assert.equal(obj.visible, false, 'fabric 对象未隐藏');
    assert.equal(app.state.shapes[0].visible, false, 'state cfg 未同步隐藏');
    app.toggleLayerVisible(obj);
    assert.equal(obj.visible, true);
    assert.equal(app.state.shapes[0].visible, true);
  });

  it('R3.9 隐藏行渲染 hidden-layer 样式 + 按钮文案切换', () => {
    const app = loadApp();
    app.addShape('rect');
    app.toggleLayerVisible(app.mainCanvas.getObjects()[0]);
    app.renderLayerPanel();
    const row = layerRows(app)[1];
    assert.ok(/hidden-layer/.test(row.className), '隐藏图层应带 hidden-layer 类');
    assert.ok(row.innerHTML.indexOf('>隐<') >= 0, '按钮文案应显示「隐」');
  });

  it('R3.10 toggleBgVisible 切换背景显隐并更新 state.bgVisible', () => {
    const app = loadApp();
    app.state.bgSrc = 'data:image/png;base64,AAA';
    assert.equal(app.state.bgVisible, true);
    app.toggleBgVisible();
    assert.equal(app.state.bgVisible, false);
    assert.equal(app.mainCanvas._backgroundImage, null, '背景图应被移除');
    app.toggleBgVisible();
    assert.equal(app.state.bgVisible, true);
  });

  it('R3.11 deleteLayer 同步删除 state 配置 + 画布对象 + 禁用面板', () => {
    const app = loadApp();
    app.addTextbox();
    app.addShape('rect');
    const shapeObj = app.mainCanvas.getObjects().find(o => o.layerType === 'shape');
    app.deleteLayer(shapeObj);
    assert.equal(app.state.shapes.length, 0, 'state.shapes 未清理');
    assert.equal(app.mainCanvas.getObjects().length, 1);
    assert.equal(app.panel.classList.contains('disabled'), true, '删除后面板应禁用');
    const textObj = app.mainCanvas.getObjects()[0];
    app.deleteLayer(textObj);
    assert.equal(app.state.textBoxes.length, 0, 'state.textBoxes 未清理');
  });

  it('R3.12 [关键] moveLayer up/down 正确改变 z-order（bringForward/sendBackwards）', () => {
    const app = loadApp();
    app.addTextbox();
    app.addShape('rect');
    let types = () => app.mainCanvas.getObjects().map(o => o.layerType);
    assert.deep(types(), ['shape', 'text']);
    const shapeObj = app.mainCanvas.getObjects()[0];
    app.moveLayer(shapeObj, 'up');
    assert.deep(types(), ['text', 'shape'], 'up 应把形状升到文字之上');
    app.moveLayer(shapeObj, 'down');
    assert.deep(types(), ['shape', 'text'], 'down 应把形状降回文字之下');
  });

  it('R3.13 moveLayer 到边界不越界（顶层再 up / 底层再 down 无副作用）', () => {
    const app = loadApp();
    app.addTextbox();
    app.addShape('rect');
    const shapeObj = app.mainCanvas.getObjects()[0];
    app.moveLayer(shapeObj, 'down');   // 已在底
    assert.deep(app.mainCanvas.getObjects().map(o => o.layerType), ['shape', 'text']);
    const textObj = app.mainCanvas.getObjects()[1];
    app.moveLayer(textObj, 'up');      // 已在顶
    assert.deep(app.mainCanvas.getObjects().map(o => o.layerType), ['shape', 'text']);
  });

  it('R3.14 object:added / object:removed 自动刷新图层面板', () => {
    const app = loadApp();
    const before = layerRows(app).length;
    app.addTextbox();
    const after = layerRows(app).length;
    assert.equal(after, before + 1, '新增对象后图层面板未自动增行');
  });

  it('R3.15 图层面板行数与 state（shapes+textBoxes）数量一致', () => {
    const app = loadApp();
    app.addTextbox(); app.addTextbox(); app.addShape('rect'); app.addShape('block');
    app.renderLayerPanel();
    const objRows = layerRows(app).length - 1; // 减背景行
    assert.equal(objRows, app.state.textBoxes.length + app.state.shapes.length);
  });

});
};
