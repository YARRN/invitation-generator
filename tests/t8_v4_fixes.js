/* v4 两项修正验收：A 删除「姓名列」下拉 / B 样式控件走 obj.set 即时重绘 */
'use strict';
const fs = require('fs');
const path = require('path');
const { loadApp } = require('./harness');
const { it, describe, assert } = require('./tt');

const ROWS = [
  { 姓名: '张三', 公司: 'A公司', 工号: 'E001' },
  { 姓名: '李四', 公司: 'B公司', 工号: 'E002' }
];

// 模拟 onFileImport 的自动识别逻辑（与 index.html 第431行一致）
function importTable(app, headers, rows) {
  app.state.tableData = { headers, rows };
  const guess = headers.find(h => /姓名|name/i.test(h));
  app.state.nameColumn = guess || headers[0];
  app.buildColumnOptions();
}

// 给 fabric 对象装 set 间谍，记录调用序列
function spySet(obj) {
  const calls = [];
  const orig = obj.set.bind(obj);
  obj.set = function (k, v) { calls.push([k, v]); return orig(k, v); };
  return calls;
}

module.exports = function run() {
describe('v4 修正A 删除工具栏「姓名列」下拉', () => {

  it('A-1 inline_1.js 不再包含 nameColSel 符号（HTML/JS 全量剔除）', () => {
    const code = fs.readFileSync(path.join(__dirname, 'inline_1.js'), 'utf8');
    assert.ok(!/\bnameColSel\b/.test(code), 'inline_1.js 仍含 nameColSel 符号');
  });

  it('A-2 导入含「姓名」列表格后自动识别 nameColumn，且 fileNameColumn===nameColumn', () => {
    const app = loadApp({ sheetJson: ROWS });
    importTable(app, ['姓名', '公司', '工号'], ROWS);
    assert.equal(app.state.nameColumn, '姓名', '应自动识别姓名列');
    assert.equal(app.state.fileNameColumn, '姓名',
      'fileNameColumn 应默认等于自动识别的姓名列');
    // buildColumnOptions 现在只填充 fileNameColSel 一个有关列的下拉
    const opts = app.fileNameColSel._children.map(o => o.value);
    assert.deep(opts, ['姓名', '公司', '工号']);
    assert.ok(!app.__doc._registry['nameColSel'],
      'buildColumnOptions 不应再访问/创建 nameColSel 下拉');
  });

  it('A-2b updatePreviewLabel 预览某行时显示该行的姓名列值', () => {
    const app = loadApp({ sheetJson: ROWS });
    importTable(app, ['姓名', '公司', '工号'], ROWS);
    app.setPreviewRow(1); // 李四
    const label = app.__doc.getElementById('previewLabel').textContent;
    assert.ok(/李四/.test(label), '预览标签应含该行姓名「李四」，实际: ' + label);
    assert.ok(/姓名：/.test(label), '预览标签应含「姓名：」前缀，实际: ' + label);
  });

});

describe('v4 修正B 样式控件走 obj.set 触发 Fabric 缓存刷新', () => {

  it('B-1 colorInput input 事件对活动对象调用 set("fill", …)（而非 o.fill= 直接赋值）', () => {
    const app = loadApp();
    app.addTextbox();
    const obj = app.mainCanvas.getActiveObject();
    const calls = spySet(obj);
    app.colorInput.value = '#00ff00';
    app.colorInput.dispatch('input');
    const hit = calls.find(c => c[0] === 'fill');
    assert.ok(hit, '活动对象未收到 set("fill", …) 调用；实际调用序列: ' + JSON.stringify(calls));
    assert.equal(hit[1], '#00ff00', 'set 的 fill 值应为 #00ff00');
    assert.equal(obj.fill, '#00ff00', '对象 fill 最终应被设为新颜色');
  });

  it('B-2 bold 按钮点击对活动对象调用 set("fontWeight", …)（而非 obj.fontWeight= 直接赋值）', () => {
    const app = loadApp();
    app.addTextbox();
    const obj = app.mainCanvas.getActiveObject();
    const calls = spySet(obj);
    app.boldBtn.dispatch('click');
    const hit = calls.find(c => c[0] === 'fontWeight');
    assert.ok(hit, 'bold 点击未收到 set("fontWeight", …)；实际调用序列: ' + JSON.stringify(calls));
    assert.equal(hit[1], 'bold', 'set 的 fontWeight 值应为 bold');
    assert.equal(obj.fontWeight, 'bold', '对象 fontWeight 最终应为 bold');
  });

  it('B-3 颜色/字号/粗/斜/下划线/删除线 handler 不含对活动 fabric 对象的直接属性赋值', () => {
    const code = fs.readFileSync(path.join(__dirname, 'inline_1.js'), 'utf8');
    const STYLE_PROPS = ['fill', 'fontWeight', 'fontStyle', 'underline', 'linethrough',
      'fontSize', 'textAlign', 'opacity', 'lineHeight', 'fontFamily'];
    // 仅捕捉形如 `obj.x = …` 或 `o.x = …` 的<<直接赋值>>（右侧非 ? 即不是三元比较），
    // 排除 obj.set(…) 与 obj.x === … 比较、以及 cfg.x = … 状态写入。
    const bad = [];
    code.split('\n').forEach((ln, i) => {
      const codeOnly = ln.split('//')[0]; // 去掉行内注释，避免注释里的 o.fill= 误判
      const m = codeOnly.match(/\b(obj|o)\.(\w+)\s*=\s*[^=?]/);
      if (m && STYLE_PROPS.includes(m[2])) {
        bad.push((i + 1) + ': ' + ln.trim());
      }
    });
    assert.deep(bad, [], '发现对活动 fabric 对象的直接属性赋值：\n' + bad.join('\n'));
  });

});
};
