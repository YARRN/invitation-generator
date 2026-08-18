/* 边界与健壮性 */
'use strict';
const { loadApp } = require('./harness');
const { it, describe, assert } = require('./tt');

function importTable(app, rows) {
  app.state.tableData = { headers: Object.keys(rows[0]), rows };
  app.state.nameColumn = Object.keys(rows[0])[0];
  app.buildColumnOptions();
}

module.exports = function run() {
describe('边界 / 健壮性', () => {

  it('E.1 无表格点批量生成 -> 提示且不崩溃', async () => {
    const app = loadApp();
    app.addTextbox();
    await app.batchGenerate();
    assert.ok(/请先导入包含数据的表格/.test(app.__alerts.join(' ')), '未给出提示: ' + JSON.stringify(app.__alerts));
    assert.equal(app.batchBtn.disabled, false, '按钮不应被禁用');
  });

  it('E.2 空行表格点批量生成 -> 提示', async () => {
    const app = loadApp();
    app.state.tableData = { headers: ['姓名'], rows: [] };
    await app.batchGenerate();
    assert.ok(/请先导入包含数据的表格/.test(app.__alerts.join(' ')));
  });

  it('E.3 空画布点单张下载 -> 提示「画布为空」', () => {
    const app = loadApp();
    app.__doc.getElementById('downloadSingleBtn').dispatch('click');
    assert.ok(/画布为空/.test(app.__alerts.join(' ')), '实际 alerts: ' + JSON.stringify(app.__alerts));
  });

  it('E.4 仅有背景无对象时允许单张下载', () => {
    const app = loadApp();
    app.state.bgSrc = 'data:image/png;base64,AAA';
    app.__doc.getElementById('downloadSingleBtn').dispatch('click');
    assert.equal(app.__alerts.length, 0, '不应提示为空: ' + JSON.stringify(app.__alerts));
  });

  it('E.5 normalizeColor 处理 hex / rgb / rgba / 非法值', () => {
    const app = loadApp();
    assert.equal(app.normalizeColor('#abcdef'), '#abcdef');
    assert.equal(app.normalizeColor('rgb(59, 108, 246)'), '#3b6cf6');
    assert.equal(app.normalizeColor('rgba(0, 0, 0, 0.25)'), '#000000');
    assert.equal(app.normalizeColor(''), '#000000');
    assert.equal(app.normalizeColor(null), '#000000');
    assert.equal(app.normalizeColor('nonsense'), '#000000');
  });

  it('E.6 deleteSelected 无选中 / 非图层对象时安全早退', () => {
    const app = loadApp();
    assert.noThrow(() => app.deleteSelected());
    app.mainCanvas._active = { foo: 1 }; // 无 layerType
    assert.noThrow(() => app.deleteSelected());
    assert.equal(app.mainCanvas.getObjects().length, 0);
  });

  it('E.7 deleteSelected 删除形状/文字均同步清理 state', () => {
    const app = loadApp();
    app.addTextbox();
    app.addShape('rect');
    app.deleteSelected();                       // 当前选中 = shape
    assert.equal(app.state.shapes.length, 0);
    app.selectLayer(app.mainCanvas.getObjects()[0]);
    app.deleteSelected();
    assert.equal(app.state.textBoxes.length, 0);
    assert.equal(app.mainCanvas.getObjects().length, 0);
  });

  it('E.8 空表头/单列表格不崩溃', () => {
    const app = loadApp();
    assert.noThrow(() => {
      importTable(app, [{ A: '1' }]);
      app.renderTablePreview();
      app.updateBindSelectOptions();
    });
    assert.equal(app.state.fileNameColumn, 'A');
  });

  it('E.9 fileNameColumn 指向已失效列时重建选项自动回退姓名列', () => {
    const app = loadApp();
    importTable(app, [{ 姓名: 'x', 工号: 'E1' }]);
    app.state.fileNameColumn = '不存在的列';
    app.buildColumnOptions();
    assert.equal(app.state.fileNameColumn, '姓名', '失效列未回退');
  });

  it('E.10 applyCanvasSize 更新尺寸并保留对象（不清空图层）', () => {
    const app = loadApp();
    app.addTextbox();
    app.addShape('rect');
    app.applyCanvasSize(1080, 1080);
    assert.equal(app.state.width, 1080);
    assert.equal(app.state.height, 1080);
    assert.equal(app.mainCanvas.width, 1080);
    assert.equal(app.mainCanvas.getObjects().length, 2, '改尺寸后图层丢失');
    assert.equal(app.state.textBoxes.length, 1);
    assert.equal(app.state.shapes.length, 1);
  });

  it('E.11 dataUrlToBlob 正确解析 mime 与 base64', () => {
    const app = loadApp();
    const b = app.dataUrlToBlob('data:image/png;base64,' + Buffer.from('hi').toString('base64'));
    assert.equal(b.type, 'image/png');
    assert.ok(b.__blob);
  });

  it('E.12 escapeHtml 转义表格中的 HTML（防注入破版）', () => {
    const app = loadApp();
    assert.equal(app.escapeHtml('<b>&"x"</b>'), '&lt;b&gt;&amp;&quot;x&quot;&lt;/b&gt;');
    assert.equal(app.escapeHtml(null), '');
  });

  it('E.13 表格预览超 200 行只渲染 200 行并给出提示', () => {
    const app = loadApp();
    const rows = Array.from({ length: 250 }, (_, i) => ({ 姓名: 'N' + i }));
    importTable(app, rows);
    app.renderTablePreview();
    const html = app.__doc.getElementById('tablePreview').innerHTML;
    const count = (html.match(/data-row="/g) || []).length;
    assert.equal(count, 200);
    assert.ok(/仅预览前 200 行/.test(html));
    assert.ok(/全部 250 行/.test(html));
  });

  it('E.14 绑定列值为空时导出回退占位文字（不产生空白）', async () => {
    const app = loadApp();
    importTable(app, [{ 姓名: '' }]);
    app.addTextbox();
    app.state.textBoxes[0].bindColumn = '姓名';
    app.mainCanvas.getObjects()[0].bindColumn = '姓名';
    await app.batchGenerate();
    const tb = app.offCanvas.getObjects()[0];
    assert.equal(tb.text, app.state.textBoxes[0].text, '空值应回退占位文字');
  });

  it('E.15 [BUG 探测] 预览中导入新表格：previewRow 未重置导致状态错乱/误报解析失败', () => {
    const app = loadApp();
    importTable(app, [
      { 姓名: 'a' }, { 姓名: 'b' }, { 姓名: 'c' }, { 姓名: 'd' }, { 姓名: 'e' }, { 姓名: 'f' }
    ]);
    app.addTextbox();
    app.setPreviewRow(5);                    // 预览第 6 行
    assert.equal(app.state.previewRow, 5);
    app.__alerts.length = 0;

    // 模拟导入一个只有 2 行的新表格（走真实 tableInput change 链路）
    app.__sandbox.XLSX.utils.sheet_to_json = () => [{ 姓名: 'x' }, { 姓名: 'y' }];
    const input = app.__doc.getElementById('tableInput');
    input.files = [{ name: 'new.xlsx' }];
    input.dispatch('change', { target: input });

    const msg = app.__alerts.join(' | ');
    assert.ok(!/解析表格失败/.test(msg),
      '导入新表格时因 previewRow(=5) 未重置，updatePreviewLabel 读到 rows[5]=undefined 抛错，' +
      '被 catch 误报为「解析表格失败」。实际 alerts: ' + JSON.stringify(app.__alerts));
    assert.equal(app.state.previewRow, null,
      '导入新表格后应退出预览态，实际 previewRow=' + app.state.previewRow);
  });

  it('E.16 [BUG 探测] 面板改角度后未 setCoords，选择框位置与实际不一致', () => {
    const app = loadApp();
    app.addShape('rect');
    const obj = app.mainCanvas.getActiveObject();
    const before = obj._coordsSet || 0;
    app.shapeAngleInput.value = '45';
    app.shapeAngleInput.dispatch('input');
    const after = obj._coordsSet || 0;
    assert.ok(after > before,
      '改角度/尺寸后应调用 obj.setCoords() 更新控件包围盒，实际未调用（setCoords 次数 ' + before + ' -> ' + after + '）');
  });

  it('E.17 文字内容改变后图层面板标签应刷新（文字层名取自 cfg.text）', () => {
    const app = loadApp();
    app.addTextbox();
    app.textArea.value = '开幕致辞';
    app.textArea.dispatch('input');
    const list = app.__doc.getElementById('layerList')._children;
    const labels = list.map(r => {
      const m = r.innerHTML.match(/<span class="layer-name">([\s\S]*?)<\/span>/);
      return m ? m[1] : '';
    });
    assert.ok(labels.some(l => l.indexOf('开幕致辞') >= 0),
      '改文字后图层面板名称未刷新（缺 renderLayerPanel 调用），当前标签: ' + JSON.stringify(labels));
  });

  it('E.18 文字 cfg 无 visible 初始字段（与形状不对称）但不影响导出：=== false 判定使其安全', async () => {
    const app = loadApp();
    const t = app.defaultTextboxConfig();
    const s = app.defaultShapeConfig('rect');
    assert.ok('visible' in s, 'shape cfg 应有 visible');
    assert.ok(!('visible' in t), '当前实现：text cfg 无 visible（记录现状）');
    // 功能等价性验证：visible 为 undefined 的文字仍应被导出（因判定用 === false）
    importTable(app, [{ 姓名: 'a' }]);
    app.addTextbox();
    assert.equal(app.state.textBoxes[0].visible, undefined);
    await app.batchGenerate();
    assert.equal(app.offCanvas.getObjects().length, 1, 'visible=undefined 的文字被误排除');
  });

  it('E.19 多次 addShape 的 id 唯一（无碰撞）', () => {
    const app = loadApp();
    for (let i = 0; i < 30; i++) app.addShape(i % 2 ? 'rect' : 'block');
    const ids = app.state.shapes.map(s => s.id);
    assert.equal(new Set(ids).size, 30, 'shape id 出现重复');
    const app2 = loadApp();
    for (let i = 0; i < 30; i++) app2.addTextbox();
    const tids = app2.state.textBoxes.map(t => t.id);
    assert.equal(new Set(tids).size, 30, 'text id 出现重复');
  });

  it('E.20 导出批次之间离屏画布被清空（不残留上一行对象）', async () => {
    const app = loadApp();
    importTable(app, [{ 姓名: 'a' }, { 姓名: 'b' }, { 姓名: 'c' }]);
    app.addTextbox();
    app.addShape('rect');
    await app.batchGenerate();
    assert.equal(app.offCanvas.getObjects().length, 2, '离屏残留对象，实际 ' + app.offCanvas.getObjects().length);
    assert.equal(app.offCanvas._clearCount, 3, 'clear 次数应等于行数');
  });

});
};
