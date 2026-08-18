'use strict';
/* 单进程 Runner：抽取内联脚本 + 语法校验 + 跑全量测试 + 落盘 JSON
 * 目的：规避沙箱 stdout 被吞、难以定位失败的问题。所有结果写文件。 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { report, flush, results } = require('./tt');

const DIR = __dirname;
const HTML = path.join(DIR, '..', 'index.html');
const log = (m) => fs.appendFileSync(path.join(DIR, 'runner.log'), m + '\n');

function main() {
  fs.writeFileSync(path.join(DIR, 'runner.log'), '');
  const html = fs.readFileSync(HTML, 'utf8');
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let m, inline = [], idx = 0;
  while ((m = re.exec(html)) !== null) {
    idx++;
    const attrs = m[1] || '';
    const body = m[2] || '';
    if (/\bsrc\s*=/.test(attrs) || !body.trim()) continue;
    inline.push(body);
  }
  log('scriptTags=' + idx + ' inlineCount=' + inline.length);
  if (inline.length !== 1) throw new Error('内联脚本数量异常: ' + inline.length);
  const jsPath = path.join(DIR, 'inline_1.js');
  fs.writeFileSync(jsPath, inline[0], 'utf8');

  // 语法校验
  const { execSync } = require('child_process');
  try {
    execSync('node --check ' + JSON.stringify(jsPath), { stdio: 'pipe' });
    log('SYNTAX_OK chars=' + inline[0].length);
  } catch (e) {
    log('SYNTAX_FAIL ' + e.stdout + ' ' + e.stderr);
    throw e;
  }

  const suites = ['./t1_shape_layer','./t2_two_way_sync','./t3_layer_panel','./t4_filename_col','./t5_regression','./t6_edge'];
  let chain = Promise.resolve();
  for (const s of suites) {
    const run = require(s);
    chain = chain.then(() => { run(); return flush(); });
  }
  return chain.then(() => {
    report();
    const out = { total: results.pass + results.fail, pass: results.pass, fail: results.fail, cases: results.cases };
    fs.writeFileSync(path.join(DIR, 'result_round2.json'), JSON.stringify(out, null, 2), 'utf8');
    log('DONE total=' + out.total + ' pass=' + out.pass + ' fail=' + out.fail);
  });
}

main().catch((e) => {
  log('FATAL ' + (e && e.stack ? e.stack : e));
  try {
    fs.writeFileSync(path.join(DIR, 'result_round2.json'),
      JSON.stringify({ total: -1, pass: -1, fail: -1, fatal: String(e && e.stack ? e.stack : e), cases: [] }, null, 2), 'utf8');
  } catch (_) {}
});
