/* 极简断言框架（支持同步 + async 用例） */
'use strict';
const results = { pass: 0, fail: 0, cases: [] };
let pending = [];

function eq(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

function record(name, err) {
  if (err) {
    results.fail++;
    results.cases.push({ name, ok: false, err: err.message });
    console.log('  FAIL  ' + name + '\n        -> ' + err.message);
  } else {
    results.pass++;
    results.cases.push({ name, ok: true });
    console.log('  PASS  ' + name);
  }
}

function it(name, fn) {
  let ret;
  try {
    ret = fn();
  } catch (e) {
    record(name, e);
    return;
  }
  if (ret && typeof ret.then === 'function') {
    pending.push(ret.then(() => record(name, null), (e) => record(name, e)));
    return;
  }
  record(name, null);
}

async function flush() {
  const p = pending;
  pending = [];
  await Promise.all(p);
}

function describe(title, fn) {
  console.log('\n### ' + title);
  fn();
}

const assert = {
  ok(v, msg) { if (!v) throw new Error(msg || ('期望 truthy，实际 ' + JSON.stringify(v))); },
  equal(a, b, msg) {
    if (a !== b) throw new Error((msg ? msg + ' | ' : '') + '期望 ' + JSON.stringify(b) + '，实际 ' + JSON.stringify(a));
  },
  deep(a, b, msg) {
    if (!eq(a, b)) throw new Error((msg ? msg + ' | ' : '') + '期望 ' + JSON.stringify(b) + '，实际 ' + JSON.stringify(a));
  },
  notEqual(a, b, msg) {
    if (a === b) throw new Error((msg ? msg + ' | ' : '') + '期望不等于 ' + JSON.stringify(b));
  },
  throws(fn, msg) {
    let threw = false;
    try { fn(); } catch (e) { threw = true; }
    if (!threw) throw new Error(msg || '期望抛出异常，实际未抛出');
  },
  noThrow(fn, msg) {
    try { fn(); } catch (e) { throw new Error((msg ? msg + ' | ' : '') + '期望不抛异常，实际抛出: ' + e.message); }
  }
};

function report() {
  console.log('\n================ 测试汇总 ================');
  console.log('Total: ' + (results.pass + results.fail) + ' | Passed: ' + results.pass + ' | Failed: ' + results.fail);
  if (results.fail) {
    console.log('\n失败用例:');
    results.cases.filter(c => !c.ok).forEach(c => console.log('  - ' + c.name + '\n      ' + c.err));
  }
  return results;
}

module.exports = { it, describe, assert, report, results, flush };
