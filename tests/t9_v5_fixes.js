/* v5 两项增强验收（独立复核，第 1 轮）
 * A. 背景图可平移选择裁剪区域（applyBgOffset / bgMoveBtn / 滑块 / 离屏同步）
 * B. 快速输入名单（免表格），与文件导入共用 applyTableData
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { loadApp } = require('./harness');
const { it, describe, assert } = require('./tt');

const CODE_PATH = path.join(__dirname, 'inline_1.js');
function readCode() { return fs.readFileSync(CODE_PATH, 'utf8'); }

// 让 mock 的 Image.fromURL 返回指定自然尺寸的图（便于控制 cover 溢出轴，避免被 clamp 截断位移）
function stubImageLoader(app, w, h) {
  app.__fabric.Image.fromURL = (src, cb) => cb(new app.__fabric.Image({ nodeName: 'IMG', src }, { width: w, height: h }));
}

module.exports = function run() {

describe('v5-A 背景可平移裁剪（源码结构 A-1）', () => {
  it('A-1 源码结构：applyBgOffset / bgMoveBtn / bgXInput / bgYInput / updateBgSliders 齐备，setBackgroundOnCanvas 内部调用 applyBgOffset', () => {
    const code = readCode();
    assert.ok(/function applyBgOffset\(/.test(code), '缺少 applyBgOffset 函数');
    assert.ok(/getElementById\('bgMoveBtn'\)/.test(code), '缺少 bgMoveBtn 元素引用');
    assert.ok(/getElementById\('bgXInput'\)/.test(code), '缺少 bgXInput 元素引用');
    assert.ok(/getElementById\('bgYInput'\)/.test(code), '缺少 bgYInput 元素引用');
    assert.ok(/function updateBgSliders\(/.test(code), '缺少 updateBgSliders 函数');
    assert.ok(/async function setBackgroundOnCanvas[\s\S]{0,600}applyBgOffset\(canvas, img\)/.test(code),
      'setBackgroundOnCanvas 内部应调用 applyBgOffset(canvas, img)');
  });
});

describe('v5-A 溢出轴计算与 clamp（逻辑 A-2）', () => {
  it('A-2 1240×1754 画布 + 2000×1000 横图：仅水平溢出 maxX=1134, maxY=0；偏移按溢出轴 clamp 不露白边', () => {
    const app = loadApp();
    const img = new app.__fabric.Image(null, { width: 2000, height: 1000 });
    app.applyBgOffset(app.mainCanvas, img);

    // scale = max(1240/2000, 1754/1000) = 1.754；dispW=3508, dispH=1754
    // maxX = (3508-1240)/2 = 1134；maxY = (1754-1754)/2 = 0
    assert.equal(app.state.bgMaxX, 1134, 'maxX 应为 1134（横图仅水平溢出）');
    assert.equal(app.state.bgMaxY, 0, 'maxY 应为 0（垂直已铺满）');

    // 设 bgOffsetX=500（< maxX）→ 不 clamp，left = baseLeft + 500
    const baseLeft = (1240 - 3508) / 2; // -634
    app.state.bgOffsetX = 500;
    app.applyBgOffset(app.mainCanvas, img);
    assert.equal(app.state.bgOffsetX, 500, 'bgOffsetX=500 在范围内不应被 clamp');
    assert.equal(img.left, baseLeft + 500, 'left 应为 baseLeft + 500');
    assert.equal(app.state.bgMaxX, 1134, 'bgMaxX 仍应为 1134');

    // 设 bgOffsetY=100，但 maxY=0 → 被 clamp 到 0（不露白边）
    app.state.bgOffsetY = 100;
    app.applyBgOffset(app.mainCanvas, img);
    assert.equal(app.state.bgOffsetY, 0, 'bgOffsetY 因 maxY=0 应被 clamp 到 0');
    const baseTop = (1754 - 1754) / 2; // 0
    assert.equal(img.top, baseTop, 'top 应回到 baseTop（不露白边）');
  });
});

describe('v5-A 移动背景交互（模拟 A-3）', () => {
  it('A-3 开启「移动背景」后空白拖拽 100px → bgOffsetX 增加约 100 且背景 left 实时平移', async () => {
    const app = loadApp();
    stubImageLoader(app, 5000, 1000); // 宽图，确保 100px 位移不被 clamp
    app.state.bgSrc = 'data:image/png;base64,AAA';
    await app.setBackgroundOnCanvas(app.mainCanvas, app.state.bgSrc); // 装载 cachedBgImage

    const btn = app.__doc.getElementById('bgMoveBtn');
    btn.dispatch('click');

    assert.ok(app.mainCanvas.skipTargetFind === true, 'bgMoveMode 应禁用对象命中（skipTargetFind=true）');
    assert.ok(app.mainCanvas.selection === false, 'bgMoveMode 应禁用框选（selection=false）');
    assert.ok(btn.classList.contains('active'), 'bgMoveBtn 应高亮 active 类');

    // 注入 getPointer（mock canvas 无该方法，真实 fabric 有）
    app.mainCanvas.getPointer = () => ({ x: 300, y: 200 });
    app.mainCanvas.fire('mouse:down', { e: {} });
    const before = app.state.bgOffsetX;
    app.mainCanvas.getPointer = () => ({ x: 400, y: 200 });
    app.mainCanvas.fire('mouse:move', { e: {} });

    const delta = app.state.bgOffsetX - before;
    assert.ok(delta >= 99 && delta <= 101, '水平拖拽 100px 应使 bgOffsetX 增加约 100，实际增加 ' + delta);

    // applyBgOffset 已把偏移落到背景图 left：宽图 scale=max(1240/5000,1754/1000)=1.754, baseLeft=(1240-8770)/2=-3765
    const expectedLeft = (1240 - 5000 * Math.max(1240 / 5000, 1754 / 1000)) / 2 + 100;
    const bgImg = app.mainCanvas._backgroundImage;
    assert.ok(bgImg && typeof bgImg.left === 'number', '背景图应已应用 left 偏移');
    assert.ok(Math.abs(bgImg.left - expectedLeft) < 0.5,
      '背景图 left 应 = baseLeft + 100，期望≈' + expectedLeft.toFixed(1) + ' 实际 ' + bgImg.left);

    app.mainCanvas.fire('mouse:up', {});
  });
});

describe('v5-A 导出一致性（离屏 A-4）', () => {
  it('A-4 设 bgOffsetX=200 后批量生成 → 离屏背景 left 同步应用相同偏移', async () => {
    const app = loadApp();
    stubImageLoader(app, 5000, 1000);
    app.state.bgSrc = 'data:image/png;base64,AAA';
    await app.setBackgroundOnCanvas(app.mainCanvas, app.state.bgSrc);

    app.state.bgOffsetX = 200; // 落在主画布后设置偏移
    app.state.tableData = { headers: ['姓名'], rows: [{ 姓名: '张三' }] };
    app.state.nameColumn = '姓名';
    app.state.fileNameColumn = '姓名';

    await app.batchGenerate();

    const offBg = app.offCanvas._backgroundImage;
    assert.ok(offBg, '离屏画布应含背景图');
    const scale = Math.max(1240 / 5000, 1754 / 1000);
    const dispW = 5000 * scale;
    const baseLeft = (1240 - dispW) / 2;
    const expectedLeft = baseLeft + 200; // maxX=(dispW-1240)/2=3765，200 不越界
    assert.ok(Math.abs(offBg.left - expectedLeft) < 0.5,
      '离屏背景 left 应含 200 偏移，期望≈' + expectedLeft.toFixed(1) + ' 实际 ' + offBg.left);
    assert.ok(Math.abs(offBg.left - baseLeft) > 50,
      '离屏背景应体现平移偏移，而非居中 baseLeft（' + baseLeft + '）');
    // 一致性：离屏与主画布均读 state.bgOffsetX，offCanvas 应比居中态多 +200
    const mainLeft = app.mainCanvas._backgroundImage.left; // 此处仍为居中（baseLeft）
    assert.ok(Math.abs(offBg.left - (mainLeft + 200)) < 0.5,
      '离屏背景应 = 主画布居中 left + 200，验证同一偏移被共用');
  });
});

describe('v5-B 快速名单（功能 B-1 / B-2 / B-3）', () => {
  it('B-1 快速名单：逗号/换行/中英逗号分隔解析为 4 行；nameColumn / fileNameColumn = 姓名；bindSel 含选项', () => {
    const app = loadApp();
    const ta = app.__doc.getElementById('quickNamesInput');
    const btn = app.__doc.getElementById('quickNamesApply');
    ta.value = '张三, 李四\n王五 ，赵六';
    btn.dispatch('click');

    assert.equal(app.state.tableData.rows.length, 4, '应解析出 4 行');
    assert.equal(app.state.tableData.headers[0], '姓名', '表头应为 [姓名]');
    assert.equal(app.state.nameColumn, '姓名', '姓名列应自动识别为 姓名');
    assert.equal(app.state.fileNameColumn, '姓名', '文件名列应默认跟随姓名列');
    assert.equal(app.state.tableData.rows[0]['姓名'], '张三');
    assert.equal(app.state.tableData.rows[1]['姓名'], '李四');
    assert.equal(app.state.tableData.rows[2]['姓名'], '王五');
    assert.equal(app.state.tableData.rows[3]['姓名'], '赵六');

    const bindOpts = app.bindSel._children.map(o => o.value);
    assert.ok(bindOpts.includes('姓名'), 'bindSel 应含「姓名」选项，实际 ' + JSON.stringify(bindOpts));
  });

  it('B-2 空输入（仅空格/逗号/分号）触发点击应 alert 且不建表', () => {
    const app = loadApp();
    const ta = app.__doc.getElementById('quickNamesInput');
    const btn = app.__doc.getElementById('quickNamesApply');
    ta.value = '   ,  ，  \t ; ； ';
    const before = app.__alerts.length;
    btn.dispatch('click');
    assert.ok(app.__alerts.length > before, '空输入应弹 alert 提示先输入名字');
    assert.ok(app.state.tableData === null, '空输入不应建立表格（tableData 应保持 null）');
  });

  it('B-3 文件导入与快速名单共用 applyTableData（两处 handler 均调用，且已抽取为独立函数）', () => {
    const code = readCode();
    assert.ok(/function applyTableData\(/.test(code), 'applyTableData 应已抽取为独立函数');
    assert.ok(/getElementById\('tableInput'\)[\s\S]{0,700}applyTableData\(headers, json\)/.test(code),
      '文件导入 change handler 应调用 applyTableData(headers, json)');
    assert.ok(/getElementById\('quickNamesApply'\)[\s\S]{0,300}applyTableData\(headers, rows\)/.test(code),
      '快速名单 click handler 应调用 applyTableData(headers, rows)');
  });
});

};
