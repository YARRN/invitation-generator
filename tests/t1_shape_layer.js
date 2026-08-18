/* 需求1：形状图层（圆角矩形 / 纯色块，z-order 在文字之下） */
'use strict';
const { loadApp } = require('./harness');
const { it, describe, assert } = require('./tt');

module.exports = function run() {
describe('需求1 形状图层', () => {

  it('R1.1 defaultShapeConfig("rect") 生成圆角矩形（rx=ry=24, layerType=shape）', () => {
    const app = loadApp();
    const cfg = app.defaultShapeConfig('rect');
    assert.equal(cfg.layerType, 'shape');
    assert.equal(cfg.shapeType, 'rect');
    assert.equal(cfg.rx, 24);
    assert.equal(cfg.ry, 24);
    assert.equal(cfg.visible, true);
    assert.ok(cfg.id.startsWith('sh_'), 'id 应以 sh_ 前缀');
  });

  it('R1.2 defaultShapeConfig("block") 生成纯色半透明块（rx=ry=0, opacity<1）', () => {
    const app = loadApp();
    const cfg = app.defaultShapeConfig('block');
    assert.equal(cfg.rx, 0);
    assert.equal(cfg.ry, 0);
    assert.equal(cfg.fill, '#000000');
    assert.ok(cfg.opacity < 1, '纯色块应为半透明');
  });

  it('R1.3 createShape 使用 fabric.Rect 且 rx/ry 落到实例上', () => {
    const app = loadApp();
    const cfg = app.defaultShapeConfig('rect');
    const r = app.createShape(cfg, app.mainCanvas, false);
    assert.equal(r.type, 'rect', '必须是 fabric.Rect');
    assert.equal(r.rx, 24);
    assert.equal(r.ry, 24);
    assert.equal(r.layerType, 'shape');
    assert.equal(r.objId, cfg.id);
    assert.equal(r.selectable, true);
  });

  it('R1.4 createShape(isOffscreen=true) 时 selectable=false', () => {
    const app = loadApp();
    const r = app.createShape(app.defaultShapeConfig('rect'), app.offCanvas, true);
    assert.equal(r.selectable, false);
  });

  it('R1.5 形状支持 填充色/透明度/rx/ry/位置/尺寸/旋转 全部字段', () => {
    const app = loadApp();
    const cfg = app.defaultShapeConfig('rect');
    ['fill', 'opacity', 'rx', 'ry', 'left', 'top', 'width', 'height', 'angle', 'scaleX', 'scaleY']
      .forEach(k => assert.ok(k in cfg, '缺少字段 ' + k));
  });

  it('R1.6 addShape 后 state.shapes 增加且画布新增对象', () => {
    const app = loadApp();
    app.addShape('rect');
    assert.equal(app.state.shapes.length, 1);
    assert.equal(app.mainCanvas.getObjects().length, 1);
    assert.equal(app.mainCanvas.getObjects()[0].layerType, 'shape');
  });

  it('R1.7 [关键] 已有文字时 addShape 用 moveTo 插到首个文字之下（文字在形状之上）', () => {
    const app = loadApp();
    app.addTextbox();            // idx0: text
    app.addShape('rect');        // 应被移到 text 之下 -> idx0
    const objs = app.mainCanvas.getObjects();
    assert.equal(objs.length, 2);
    assert.equal(objs[0].layerType, 'shape', '形状应在底层(index 0)');
    assert.equal(objs[1].layerType, 'text', '文字应在顶层(index 1)');
  });

  it('R1.8 [关键] 多文字场景：新形状插到「首个」文字之下，仍位于所有文字之下', () => {
    const app = loadApp();
    app.addTextbox();  // t1
    app.addTextbox();  // t2
    app.addShape('block');
    const types = app.mainCanvas.getObjects().map(o => o.layerType);
    assert.deep(types, ['shape', 'text', 'text'], '形状必须在全部文字之下');
  });

  it('R1.9 无文字时 addShape 直接置顶（无 moveTo，符合预期）', () => {
    const app = loadApp();
    app.addShape('rect');
    app.addShape('block');
    const types = app.mainCanvas.getObjects().map(o => o.layerType);
    assert.deep(types, ['shape', 'shape']);
  });

  it('R1.10 添加形状后属性面板切到「形状属性」段并启用', () => {
    const app = loadApp();
    app.addShape('rect');
    const doc = app.__doc;
    assert.equal(doc.getElementById('shapeSection').style.display, '');
    assert.equal(doc.getElementById('textSection').style.display, 'none');
    assert.equal(app.panel.classList.contains('disabled'), false, '面板应启用');
  });

  it('R1.11 preserveObjectStacking=true（选中不跳层，z-order 才可靠）', () => {
    const app = loadApp();
    assert.equal(app.mainCanvas.preserveObjectStacking, true);
  });

  it('R1.12 findCfgByObj 能按 layerType+objId 双路由取回形状/文字配置', () => {
    const app = loadApp();
    app.addTextbox();
    app.addShape('rect');
    const objs = app.mainCanvas.getObjects();
    objs.forEach(o => {
      const cfg = app.findCfgByObj(o);
      assert.ok(cfg, '应能取回 cfg: ' + o.layerType);
      assert.equal(cfg.id, o.objId);
    });
    assert.equal(app.findCfgByObj(null), null);
    assert.equal(app.findCfgByObj({ layerType: 'shape' }), null, 'objId 缺失应返回 null');
  });

});
};
