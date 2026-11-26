/* =============================================================================
 * v7 新增特性验收测试套件（t11_v7_fixes.js）
 * 覆盖项：
 *  1. 自定义字体上传（注册 / 去重 / 自动应用 / 文件名清洗 / 拖拽画布）
 *  2. 字体描边（颜色 + 粗细即时生效、归零清除、面板回显）
 *  3. 阴影与一键发光（发光预设开/关、自定义颜色/模糊/偏移）
 *  4. 模板持久化与批量导出（customFonts 内嵌、描边/阴影还原与离屏继承）
 * ========================================================================== */
'use strict';
const { loadApp } = require('./harness');
const { it, describe, assert } = require('./tt');

function fontOptionValues(app) {
  return app.fontFamilySel._children.map(o => o.value);
}

module.exports = function run() {

describe('v7-1 自定义字体上传', () => {
  it('T7.1 handleFontFile 注册字体到 state.customFonts 并加入字体下拉', async () => {
    const app = loadApp();
    const ok = await app.handleFontFile({ name: '站酷庆科黄油体.ttf' });
    assert.equal(ok, true, '字体应注册成功');
    assert.equal(app.state.customFonts.length, 1, 'customFonts 应记录 1 个字体');
    assert.equal(app.state.customFonts[0].family, '站酷庆科黄油体', 'font-family 应取自文件名（去扩展名）');
    assert.ok(app.state.customFonts[0].base64, '应保存 base64 供模板导出复用');
    assert.ok(fontOptionValues(app).includes('站酷庆科黄油体'), '字体下拉应包含新字体选项');
  });

  it('T7.2 相同字体重复上传自动去重，不产生重复注册', async () => {
    const app = loadApp();
    await app.handleFontFile({ name: 'MyFont.ttf' });
    await app.handleFontFile({ name: 'MyFont.ttf' });
    assert.equal(app.state.customFonts.length, 1, '重复上传同名字体应去重');
    assert.equal(fontOptionValues(app).filter(v => v === 'MyFont').length, 1, '下拉不应出现重复选项');
  });

  it('T7.3 上传字体自动应用到当前选中的文字对象', async () => {
    const app = loadApp();
    app.addTextbox();
    const obj = app.mainCanvas.getActiveObject();
    await app.handleFontFile({ name: 'Poppins-Bold.ttf' });
    assert.equal(obj.fontFamily, 'Poppins-Bold', '选中文字应立即应用新字体');
    assert.equal(app.state.textBoxes[0].fontFamily, 'Poppins-Bold', 'state 中 cfg.fontFamily 也应同步');
  });

  it('T7.4 字体文件名中的非法字符被清洗为合法 font-family', async () => {
    const app = loadApp();
    await app.handleFontFile({ name: 'My Font 2!.ttf' });
    const fam = app.state.customFonts[0].family;
    assert.ok(fam && !/[!\s]/.test(fam), '空格与感叹号应被清洗：' + fam);
  });

  it('T7.5 字体文件可直接拖入画布完成注册', async () => {
    const app = loadApp();
    const stage = app.__doc.getElementById('canvasStage');
    stage.dispatch('drop', {
      preventDefault() {},
      dataTransfer: { files: [{ name: 'DroppedFont.woff2', type: 'font/woff2' }] }
    });
    await new Promise(r => setTimeout(r, 5));
    assert.equal(app.state.customFonts.length, 1, '拖入字体文件应完成注册');
    assert.equal(app.state.customFonts[0].family, 'DroppedFont');
  });
});

describe('v7-2 字体描边', () => {
  it('T7.6 默认文字配置不含描边与阴影（新字段默认关闭）', () => {
    const app = loadApp();
    const cfg = app.defaultTextboxConfig();
    assert.ok(cfg.stroke == null, '默认无描边颜色');
    assert.equal(cfg.strokeWidth, 0, '默认描边粗细为 0');
    assert.ok(cfg.shadow == null, '默认无阴影');
  });

  it('T7.7 面板设置描边颜色与粗细即时生效并写回 state', () => {
    const app = loadApp();
    app.addTextbox();
    app.strokeColorInput.value = '#ff0000';
    app.strokeWidthInput.value = '3';
    app.strokeWidthInput.dispatch('input');
    const obj = app.mainCanvas.getActiveObject();
    assert.equal(obj.stroke, '#ff0000', '对象描边颜色应即时生效');
    assert.equal(obj.strokeWidth, 3, '对象描边粗细应即时生效');
    assert.equal(app.state.textBoxes[0].stroke, '#ff0000', 'cfg.stroke 应写回');
    assert.equal(app.state.textBoxes[0].strokeWidth, 3, 'cfg.strokeWidth 应写回');
  });

  it('T7.8 描边粗细归零时自动清除描边', () => {
    const app = loadApp();
    app.addTextbox();
    app.strokeColorInput.value = '#00ff00';
    app.strokeWidthInput.value = '2';
    app.strokeWidthInput.dispatch('input');
    app.strokeWidthInput.value = '0';
    app.strokeWidthInput.dispatch('input');
    const obj = app.mainCanvas.getActiveObject();
    assert.ok(!obj.stroke, '粗细为 0 时描边应被清除');
    assert.equal(app.state.textBoxes[0].strokeWidth, 0, 'cfg.strokeWidth 应归零');
  });

  it('T7.9 选中带描边的文字后面板正确回显', () => {
    const app = loadApp();
    app.addTextbox();
    const obj = app.mainCanvas.getActiveObject();
    obj.set('stroke', '#123456');
    obj.set('strokeWidth', 4);
    app.__doc.activeElement = null;
    app.syncPanelFromActive();
    assert.equal(app.strokeColorInput.value, '#123456', '描边颜色应回显');
    assert.equal(app.strokeWidthInput.value, 4, '描边粗细应回显');
  });
});

describe('v7-3 阴影与一键发光', () => {
  it('T7.10 一键发光：以文字颜色为光晕、模糊 30、零偏移，再次点击关闭', () => {
    const app = loadApp();
    app.addTextbox();
    const obj = app.mainCanvas.getActiveObject();
    obj.set('fill', '#ffd700');

    app.glowBtn.dispatch('click');
    assert.ok(obj.shadow, '应生成阴影对象');
    assert.equal(obj.shadow.color, '#ffd700', '光晕颜色应取文字填充色');
    assert.equal(obj.shadow.blur, 30, '发光模糊度应为 30');
    assert.equal(obj.shadow.offsetX, 0, '发光应零偏移（X）');
    assert.equal(obj.shadow.offsetY, 0, '发光应零偏移（Y）');
    assert.ok(app.glowBtn.classList.contains('active'), '发光按钮应处于激活态');
    const cfg = app.state.textBoxes[0];
    assert.equal(cfg.shadow.color, '#ffd700', 'cfg.shadow 应同步保存');
    assert.equal(cfg.shadow.blur, 30, 'cfg.shadow.blur 应同步保存');

    app.glowBtn.dispatch('click');
    assert.ok(!obj.shadow, '再次点击应关闭发光');
    assert.ok(app.state.textBoxes[0].shadow == null, 'cfg.shadow 应同步清除');
    assert.ok(!app.glowBtn.classList.contains('active'), '发光按钮应退出激活态');
  });

  it('T7.11 自定义阴影：颜色/模糊/偏移 X/Y 输入即时生效并写回 state', () => {
    const app = loadApp();
    app.addTextbox();
    app.shadowColorInput.value = '#000000';
    app.shadowBlurInput.value = '12';
    app.shadowXInput.value = '5';
    app.shadowYInput.value = '8';
    app.shadowBlurInput.dispatch('input');
    app.shadowXInput.dispatch('input');
    app.shadowYInput.dispatch('input');
    const obj = app.mainCanvas.getActiveObject();
    assert.equal(obj.shadow.blur, 12, '模糊度应生效');
    assert.equal(obj.shadow.offsetX, 5, '偏移 X 应生效');
    assert.equal(obj.shadow.offsetY, 8, '偏移 Y 应生效');
    const cfg = app.state.textBoxes[0];
    assert.equal(cfg.shadow.blur, 12, 'cfg.shadow.blur 应写回');
    assert.equal(cfg.shadow.offsetX, 5, 'cfg.shadow.offsetX 应写回');
    assert.equal(cfg.shadow.offsetY, 8, 'cfg.shadow.offsetY 应写回');
  });

  it('T7.12 模糊与偏移全为零时视为关闭阴影', () => {
    const app = loadApp();
    app.addTextbox();
    app.shadowBlurInput.value = '10';
    app.shadowBlurInput.dispatch('input');
    assert.ok(app.mainCanvas.getActiveObject().shadow, '先建立阴影');
    app.shadowBlurInput.value = '0';
    app.shadowXInput.value = '0';
    app.shadowYInput.value = '0';
    app.shadowBlurInput.dispatch('input');
    assert.ok(!app.mainCanvas.getActiveObject().shadow, '全部归零应清除阴影');
  });

  it('T7.13 选中带阴影的文字后面板正确回显描边与阴影各控件', () => {
    const app = loadApp();
    app.addTextbox();
    const obj = app.mainCanvas.getActiveObject();
    obj.set('shadow', { color: '#654321', blur: 9, offsetX: 3, offsetY: 6 });
    app.__doc.activeElement = null;
    app.syncPanelFromActive();
    assert.equal(app.shadowColorInput.value, '#654321', '阴影颜色应回显');
    assert.equal(app.shadowBlurInput.value, 9, '阴影模糊应回显');
    assert.equal(app.shadowXInput.value, 3, '偏移 X 应回显');
    assert.equal(app.shadowYInput.value, 6, '偏移 Y 应回显');
  });
});

describe('v7-4 模板持久化与批量导出', () => {
  it('T7.14 exportTemplate 内嵌自定义字体与描边/阴影配置（版本 7.0）', async () => {
    const app = loadApp();
    app.addTextbox();
    await app.handleFontFile({ name: 'Zcool.ttf' });
    app.strokeColorInput.value = '#00ff00';
    app.strokeWidthInput.value = '2';
    app.strokeWidthInput.dispatch('input');

    let capturedBlob = null;
    const origBlob = app.__sandbox.Blob;
    app.__sandbox.Blob = function (parts, opts) {
      capturedBlob = { parts };
      return new origBlob(parts, opts);
    };
    app.exportTemplate();
    assert.ok(capturedBlob && capturedBlob.parts, '应生成模板 Blob');
    const tpl = JSON.parse(capturedBlob.parts.join(''));
    assert.equal(tpl.version, '7.0', '模板版本应为 7.0');
    assert.ok(Array.isArray(tpl.customFonts) && tpl.customFonts.length === 1, '模板应内嵌自定义字体');
    assert.equal(tpl.customFonts[0].family, 'Zcool');
    assert.equal(tpl.textBoxes[0].stroke, '#00ff00', '描边颜色应随模板保存');
    assert.equal(tpl.textBoxes[0].strokeWidth, 2, '描边粗细应随模板保存');
  });

  it('T7.15 importTemplate 还原自定义字体与描边/阴影文字', async () => {
    const app = loadApp();
    const tpl = {
      version: '7.0',
      type: 'invitation-template',
      width: 800,
      height: 1200,
      customFonts: [{ family: 'MagicFont', base64: 'AAAA', fileName: 'MagicFont.ttf' }],
      textBoxes: [{
        id: 'tb_v7', layerType: 'text', text: '发光字', bindColumn: null,
        left: 10, top: 20, width: 300, fontSize: 48,
        fontFamily: 'MagicFont', fill: '#ffaa00', fontWeight: 'normal', fontStyle: 'normal',
        textAlign: 'center', lineHeight: 1.2, opacity: 1, scaleX: 1, scaleY: 1,
        underline: false, linethrough: false,
        stroke: '#ffffff', strokeWidth: 2,
        shadow: { color: '#ffaa00', blur: 25, offsetX: 0, offsetY: 0 }
      }],
      shapes: [],
      layerOrder: ['tb_v7']
    };
    await app.importTemplate(JSON.stringify(tpl));
    assert.equal(app.state.customFonts.length, 1, '自定义字体应随模板还原');
    assert.ok(fontOptionValues(app).includes('MagicFont'), '字体下拉应含还原的自定义字体');
    assert.equal(app.state.textBoxes[0].stroke, '#ffffff', 'cfg 描边颜色应还原');
    assert.equal(app.state.textBoxes[0].shadow.blur, 25, 'cfg 阴影模糊应还原');
    const obj = app.mainCanvas.getObjects()[0];
    assert.equal(obj.stroke, '#ffffff', '画布对象描边颜色应还原');
    assert.equal(obj.strokeWidth, 2, '画布对象描边粗细应还原');
    assert.equal(obj.shadow.blur, 25, '画布对象阴影应还原');
    assert.equal(obj.fontFamily, 'MagicFont', '文字应使用模板中的自定义字体');
  });

  it('T7.16 批量导出的离屏文字继承描边与阴影', async () => {
    const app = loadApp();
    app.applyTableData(['姓名'], [{ '姓名': '张三' }, { '姓名': '李四' }]);
    app.addTextbox();
    const cfg = app.state.textBoxes[0];
    cfg.bindColumn = '姓名';
    cfg.stroke = '#0000ff';
    cfg.strokeWidth = 3;
    cfg.shadow = { color: '#0000ff', blur: 18, offsetX: 2, offsetY: 4 };
    await app.batchGenerate();
    const offObjs = app.offCanvas.getObjects();
    const tb = offObjs.find(o => o.layerType === 'text');
    assert.ok(tb, '离屏画布应存在文字对象');
    assert.equal(tb.stroke, '#0000ff', '离屏文字应继承描边颜色');
    assert.equal(tb.strokeWidth, 3, '离屏文字应继承描边粗细');
    assert.equal(tb.shadow.blur, 18, '离屏文字应继承阴影模糊');
    assert.equal(tb.shadow.offsetY, 4, '离屏文字应继承阴影偏移');
    assert.equal(tb.text, '李四', '最后一行应填充该行的列数据');
  });
});

};
