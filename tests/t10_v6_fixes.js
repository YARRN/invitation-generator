/* =============================================================================
 * v6 新增特性验收测试套件（t10_v6_fixes.js）
 * 覆盖项：
 *  1. 模板导出为 JSON（结构、尺寸、对象配置、层序、列绑定）
 *  2. 模板导入 JSON 还原（尺寸、背景、文字、形状、z-order 重建）
 *  3. 键盘快捷键（Delete/Backspace 删除、方向键 1px/10px 微调、编辑态/预览态防误触）
 *  4. 导出格式支持（PNG 高清 / JPEG 轻量选项切换）
 *  5. Toast 提示与拖拽文件处理器抽取
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const { loadApp } = require('./harness');
const { it, describe, assert } = require('./tt');

module.exports = function run() {

describe('v6-1 模板工程持久化（导出 / 导入 JSON）', () => {
  it('T6.1 exportTemplate 导出完整工程配置 JSON，包含尺寸、图层、绑定列与层序', () => {
    const app = loadApp();
    app.applyCanvasSize(1080, 1920);
    app.addShape('rect');
    app.addTextbox();

    let capturedDownload = null;
    let capturedBlob = null;
    const origCreateElement = app.__doc.createElement;
    app.__doc.createElement = (tag) => {
      const el = origCreateElement(tag);
      if (tag === 'a') {
        el.click = () => {
          capturedDownload = el.download;
        };
      }
      return el;
    };

    // 监控 Blob 生成
    const origBlob = app.__sandbox.Blob;
    app.__sandbox.Blob = function (parts, opts) {
      capturedBlob = { parts, opts };
      return new origBlob(parts, opts);
    };

    app.exportTemplate();

    assert.equal(capturedDownload, 'invitation-template.json', '导出文件名应为 invitation-template.json');
    assert.ok(capturedBlob && capturedBlob.parts, '应生成有效 Blob');

    const jsonStr = capturedBlob.parts.join('');
    const tpl = JSON.parse(jsonStr);
    assert.equal(tpl.version, '7.0', '模板版本应为 7.0（v7 起含自定义字体与描边/阴影）');
    assert.equal(tpl.type, 'invitation-template', '模板类型标识正确');
    assert.equal(tpl.width, 1080, '画布宽度应记录');
    assert.equal(tpl.height, 1920, '画布高度应记录');
    assert.equal(tpl.shapes.length, 1, '应包含形状配置');
    assert.equal(tpl.textBoxes.length, 1, '应包含文字配置');
    assert.ok(Array.isArray(tpl.layerOrder) && tpl.layerOrder.length >= 2, '应包含 layerOrder 层序数组');
  });

  it('T6.2 importTemplate 成功将 JSON 模板恢复到主画布与 state', async () => {
    const app = loadApp();
    // 构造一份完整的模板数据，bgOffsetX 设在安全范围内
    const sampleTpl = {
      version: '6.0',
      type: 'invitation-template',
      width: 800,
      height: 1200,
      bgSrc: 'data:image/png;base64,AAA',
      bgVisible: true,
      bgOffsetX: 10,
      bgOffsetY: 0,
      fileNameColumn: '部门',
      nameColumn: '姓名',
      textBoxes: [{
        id: 'tb_test_1',
        layerType: 'text',
        text: '贵宾请柬',
        bindColumn: null,
        left: 100,
        top: 200,
        width: 300,
        fontSize: 48,
        fontFamily: 'SimHei, sans-serif',
        fill: '#ff0000',
        fontWeight: 'bold',
        fontStyle: 'normal',
        textAlign: 'center',
        lineHeight: 1.2,
        opacity: 0.9,
        scaleX: 1,
        scaleY: 1,
        underline: true,
        linethrough: false
      }],
      shapes: [{
        id: 'sh_test_1',
        layerType: 'shape',
        shapeType: 'rect',
        left: 50,
        top: 150,
        width: 400,
        height: 250,
        fill: '#ffffff',
        opacity: 0.8,
        rx: 16,
        ry: 16,
        angle: 0,
        scaleX: 1,
        scaleY: 1,
        visible: true
      }],
      layerOrder: ['sh_test_1', 'tb_test_1']
    };

    await app.importTemplate(JSON.stringify(sampleTpl));

    assert.equal(app.state.width, 800, 'state.width 应还原为 800');
    assert.equal(app.state.height, 1200, 'state.height 应还原为 1200');
    assert.equal(app.state.shapes.length, 1, 'shapes 应还原');
    assert.equal(app.state.textBoxes.length, 1, 'textBoxes 应还原');

    const objs = app.mainCanvas.getObjects();
    assert.equal(objs.length, 2, '主画布应重建 2 个对象');
    assert.equal(objs[0].objId, 'sh_test_1', '底层应为形状');
    assert.equal(objs[1].objId, 'tb_test_1', '顶层应为文字');
    assert.equal(objs[1].text, '贵宾请柬', '文字内容应恢复');
    assert.equal(objs[1].fill, '#ff0000', '文字颜色应恢复');
    assert.equal(objs[1].underline, true, '文字下划线属性应恢复');
  });

  it('T6.3 importTemplate 遇到无效格式时弹错且不崩溃', async () => {
    const app = loadApp();
    const alertCountBefore = app.__alerts.length;
    await app.importTemplate('invalid json string !!!');
    assert.ok(app.__alerts.length > alertCountBefore, '无效 JSON 应触发错误提示');
  });
});

describe('v6-2 键盘快捷键（按键增强与防误触）', () => {
  it('T6.4 handleKeyDown 选中对象时按 Delete 或 Backspace 成功删除', () => {
    const app = loadApp();
    app.addShape('rect');
    assert.equal(app.mainCanvas.getObjects().length, 1, '初始添加 1 个形状');

    let prevented = false;
    const fakeEvent = {
      key: 'Delete',
      preventDefault: () => { prevented = true; }
    };

    app.handleKeyDown(fakeEvent);
    assert.ok(prevented, '按 Delete 应阻止浏览器默认回退行为');
    assert.equal(app.mainCanvas.getObjects().length, 0, '对象应被快捷删除');
    assert.equal(app.state.shapes.length, 0, 'state.shapes 也应同步清空');
  });

  it('T6.5 handleKeyDown 方向键平移微调：常规 1px，按住 Shift 10px', () => {
    const app = loadApp();
    app.addTextbox();
    const active = app.mainCanvas.getActiveObject();
    const initialTop = active.top;
    const initialLeft = active.left;

    // 单击 ArrowDown 步进 1px
    app.handleKeyDown({ key: 'ArrowDown', shiftKey: false, preventDefault: () => {} });
    assert.equal(active.top, initialTop + 1, '常规下方向键应移动 +1px');

    // 单击 Shift + ArrowRight 步进 10px
    app.handleKeyDown({ key: 'ArrowRight', shiftKey: true, preventDefault: () => {} });
    assert.equal(active.left, initialLeft + 10, 'Shift + 右方向键应移动 +10px');

    // 单击 ArrowUp 移动 -1px
    app.handleKeyDown({ key: 'ArrowUp', shiftKey: false, preventDefault: () => {} });
    assert.equal(active.top, initialTop, '上方向键应移动 -1px');
  });

  it('T6.6 handleKeyDown 防误触：正在文本输入框聚焦、正在双击编辑文字、或预览态时不触发删除与微调', () => {
    const app = loadApp();
    app.addTextbox();
    const active = app.mainCanvas.getActiveObject();

    // 1. 模拟正在双击文字编辑态（isEditing = true）
    active.isEditing = true;
    app.handleKeyDown({ key: 'Delete', preventDefault: () => {} });
    assert.equal(app.mainCanvas.getObjects().length, 1, '文字编辑中按 Delete 不应误删图层');
    active.isEditing = false;

    // 2. 模拟聚焦在输入框上
    app.__doc.activeElement = app.__doc.getElementById('textArea');
    app.handleKeyDown({ key: 'Delete', preventDefault: () => {} });
    assert.equal(app.mainCanvas.getObjects().length, 1, '聚焦在属性框 textarea 时按 Delete 不应删图层');
    app.__doc.activeElement = null;

    // 3. 模拟进入表格预览态
    app.state.previewRow = 0;
    app.handleKeyDown({ key: 'Delete', preventDefault: () => {} });
    assert.equal(app.mainCanvas.getObjects().length, 1, '预览态下按键操作应锁死');
    app.state.previewRow = null;
  });
});

describe('v6-3 导出格式选择（PNG / JPEG）与轻量 Toast 提示', () => {
  it('T6.7 getExportOptions 正确切换 PNG 与 JPEG 导出选项', () => {
    const app = loadApp();
    const sel = app.__doc.getElementById('exportFormatSel');

    sel.value = 'png';
    const optsPng = app.getExportOptions();
    assert.equal(optsPng.format, 'png');
    assert.equal(optsPng.ext, 'png');

    sel.value = 'jpeg';
    const optsJpg = app.getExportOptions();
    assert.equal(optsJpg.format, 'jpeg');
    assert.equal(optsJpg.ext, 'jpg');
    assert.equal(optsJpg.toDataUrlOpts.quality, 0.92);
  });

  it('T6.8 showToast 成功向 toastContainer 添加提示元素', () => {
    const app = loadApp();
    app.showToast('测试轻量提示信息', 'success');
    const container = app.__doc.getElementById('toastContainer');
    assert.ok(container, '应存在 toastContainer 容器');
    const items = container._children;
    assert.ok(items.length > 0, '容器中应有新建的 toast 元素');
    assert.equal(items[items.length - 1].textContent, '测试轻量提示信息');
  });

  it('T6.9 拖拽解析函数已解耦抽取为 handleBgFile 与 handleTableFile', () => {
    const app = loadApp();
    assert.equal(typeof app.handleBgFile, 'function', 'handleBgFile 应为独立导出函数');
    assert.equal(typeof app.handleTableFile, 'function', 'handleTableFile 应为独立导出函数');
  });
});

};
