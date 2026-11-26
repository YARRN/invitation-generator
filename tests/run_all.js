'use strict';
const fs = require('fs');
const path = require('path');
const { report, flush, results } = require('./tt');

console.log('邀请函生成器 v7 —— 验收测试（含 v7 新特性 + 全量历史回归）');

const suites = [
  './t1_shape_layer',
  './t2_two_way_sync',
  './t3_layer_panel',
  './t4_filename_col',
  './t5_regression',
  './t6_edge',
  './t7_v3_fixes',
  './t8_v4_fixes',
  './t9_v5_fixes',
  './t10_v6_fixes',
  './t11_v7_fixes'
];

(async () => {
  for (const s of suites) {
    const run = require(s);
    run();
    await flush();
  }
  const r = report();
  const out = {
    total: results.pass + results.fail,
    pass: results.pass,
    fail: results.fail,
    cases: results.cases
  };
  const target = path.join(__dirname, 'result_v7.json');
  fs.writeFileSync(target, JSON.stringify(out, null, 2), 'utf8');
  console.log('RESULT_JSON_WRITTEN ' + target);
})();
