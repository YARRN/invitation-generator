/* 需求4：导出文件名绑定指定列（默认姓名列，可下拉切换，不随机） */
'use strict';
const { loadApp } = require('./harness');
const { it, describe, assert } = require('./tt');

const ROWS = [
  { 姓名: '张三', 公司: 'A公司', 工号: 'E001' },
  { 姓名: '李四', 公司: 'B公司', 工号: 'E002' },
  { 姓名: '',     公司: 'C公司', 工号: 'E003' },   // 空姓名 -> 回退行号
  { 姓名: '张三', 公司: 'D公司', 工号: 'E004' },   // 重复姓名
  { 姓名: 'A/B:C*?"<>|', 公司: 'E公司', 工号: 'E005' } // 非法字符
];

function importTable(app, rows) {
  app.state.tableData = { headers: Object.keys(rows[0]), rows };
  app.state.nameColumn = '姓名';
  app.buildColumnOptions();
}

module.exports = function run() {
describe('需求4 文件名绑定指定列', () => {

  it('R4.1 fileNameColSel 选项与表头一致', () => {
    const app = loadApp();
    importTable(app, ROWS);
    const opts = app.fileNameColSel._children.map(o => o.value);
    assert.deep(opts, ['姓名', '公司', '工号']);
  });

  it('R4.2 默认 fileNameColumn = 姓名列', () => {
    const app = loadApp();
    importTable(app, ROWS);
    assert.equal(app.state.fileNameColumn, '姓名');
    assert.equal(app.fileNameColSel.value, '姓名');
  });

  it('R4.3 下拉切换文件名列 -> state.fileNameColumn 更新', () => {
    const app = loadApp();
    importTable(app, ROWS);
    app.fileNameColSel.value = '工号';
    app.fileNameColSel.dispatch('change');
    assert.equal(app.state.fileNameColumn, '工号');
  });

  it('R4.4 [v4] buildColumnOptions 仅填充 fileNameColSel（工具栏「姓名列」下拉已移除），选项数=表头数', () => {
    const app = loadApp();
    importTable(app, ROWS);
    // 导入流程不应再访问 nameColSel
    assert.ok(!app.__doc._registry['nameColSel'], 'buildColumnOptions 不应再访问 nameColSel');
    const opts = app.fileNameColSel._children.map(o => o.value);
    assert.deep(opts, ['姓名', '公司', '工号']);
    assert.equal(app.fileNameColSel._children.length, Object.keys(ROWS[0]).length,
      'fileNameColSel 选项数应等于表头数');
  });

  it('R4.5 [v4] 导入后 state.fileNameColumn 默认等于自动识别的姓名列，且切换 fileNameColSel 不影响 nameColumn', () => {
    const app = loadApp();
    importTable(app, ROWS);           // nameColumn=姓名, fileNameColumn=姓名
    assert.equal(app.state.nameColumn, '姓名');
    assert.equal(app.state.fileNameColumn, '姓名', 'fileNameColumn 应默认跟随姓名列');
    // 用户改文件名列到「工号」，姓名列自动识别结果不应被改动
    app.fileNameColSel.value = '工号';
    app.fileNameColSel.dispatch('change');
    assert.equal(app.state.fileNameColumn, '工号');
    assert.equal(app.state.nameColumn, '姓名', '切换文件名列不应改变已自动识别的姓名列');
  });

  it('R4.6 safeFileName 清洗非法字符与空白，长度截断 50', () => {
    const app = loadApp();
    assert.equal(app.safeFileName('A/B:C*?"<>|'), 'A_B_C______');
    assert.equal(app.safeFileName('张 三'), '张_三');
    assert.equal(app.safeFileName(''), 'invitation');
    assert.equal(app.safeFileName(null), 'invitation');
    assert.equal(app.safeFileName(undefined), 'invitation');
    assert.equal(app.safeFileName('x'.repeat(80)).length, 50);
    assert.equal(app.safeFileName('a\\b'), 'a_b');
  });

  it('R4.7 [关键] 批量导出文件名来自 fileNameColumn，不随机、可复现', async () => {
    const app = loadApp();
    importTable(app, ROWS);
    app.addTextbox();
    await app.batchGenerate();
    const names1 = Object.keys(app.__zipLog[0].files);
    const app2 = loadApp();
    importTable(app2, ROWS);
    app2.addTextbox();
    await app2.batchGenerate();
    const names2 = Object.keys(app2.__zipLog[0].files);
    assert.deep(names1, names2, '两次导出文件名必须一致（不随机）');
    assert.ok(names1.every(n => !/\d{10,}/.test(n)), '文件名不应含时间戳/随机数：' + JSON.stringify(names1));
  });

  it('R4.8 [关键] 空值回退 row_行号', async () => {
    const app = loadApp();
    importTable(app, ROWS);
    app.addTextbox();
    await app.batchGenerate();
    const names = Object.keys(app.__zipLog[0].files);
    assert.ok(names.indexOf('row_3.png') >= 0, '第3行姓名为空应回退 row_3.png，实际: ' + JSON.stringify(names));
  });

  it('R4.9 切换到「工号」列后导出文件名使用工号', async () => {
    const app = loadApp();
    importTable(app, ROWS);
    app.fileNameColSel.value = '工号';
    app.fileNameColSel.dispatch('change');
    app.addTextbox();
    await app.batchGenerate();
    const names = Object.keys(app.__zipLog[0].files).sort();
    assert.deep(names, ['E001.png', 'E002.png', 'E003.png', 'E004.png', 'E005.png']);
  });

  it('R4.10 非法字符行经 safeFileName 清洗后入 zip', async () => {
    const app = loadApp();
    importTable(app, ROWS);
    app.addTextbox();
    await app.batchGenerate();
    const names = Object.keys(app.__zipLog[0].files);
    assert.ok(names.indexOf('A_B_C______.png') >= 0, '非法字符未清洗，实际: ' + JSON.stringify(names));
  });

  it('R4.11 [BUG 探测] 重复姓名导致 zip 同名覆盖，导出数量少于行数（静默丢文件）', async () => {
    const app = loadApp();
    importTable(app, ROWS);          // 含两个「张三」
    app.addTextbox();
    await app.batchGenerate();
    const zip = app.__zipLog[0];
    const fileCount = Object.keys(zip.files).length;
    const overwritten = zip._order.filter(o => o.overwrite);
    const alertMsg = app.__alerts.join(' | ');
    assert.equal(fileCount, ROWS.length,
      'zip 内文件数应等于行数 ' + ROWS.length + '，实际仅 ' + fileCount +
      '；被同名覆盖的条目: ' + JSON.stringify(overwritten.map(o => o.name)) +
      '；但提示仍称已生成 ' + ROWS.length + ' 张（' + alertMsg + '）-> 静默丢文件');
  });

  it('R4.12 单张下载：预览态用 fileNameColumn 命名，空值回退 row_N', () => {
    const app = loadApp();
    importTable(app, ROWS);
    app.addTextbox();
    const dlBtn = app.__doc.getElementById('downloadSingleBtn');
    // 预览第 1 行 -> 张三
    app.state.previewRow = 0;
    let captured = null;
    app.__sandbox.URL.createObjectURL = () => 'blob:mock';
    const origCreate = app.__doc.createElement.bind(app.__doc);
    app.__doc.createElement = function (t) { const el = origCreate(t); if (t === 'a') captured = el; return el; };
    dlBtn.dispatch('click');
    assert.equal(captured.download, '张三.png', '实际 ' + captured.download);
    // 预览第 3 行（空姓名）-> row_3
    app.state.previewRow = 2;
    dlBtn.dispatch('click');
    assert.equal(captured.download, 'row_3.png', '实际 ' + captured.download);
  });

  it('R4.13 非预览态单张下载回退固定名 invitation.png（无行上下文，合理）', () => {
    const app = loadApp();
    importTable(app, ROWS);
    app.addTextbox();
    let captured = null;
    const origCreate = app.__doc.createElement.bind(app.__doc);
    app.__doc.createElement = function (t) { const el = origCreate(t); if (t === 'a') captured = el; return el; };
    app.__doc.getElementById('downloadSingleBtn').dispatch('click');
    assert.equal(captured.download, 'invitation.png');
  });

});
};
