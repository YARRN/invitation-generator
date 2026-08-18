// 从 index.html 中提取内联 <script> 内容，写出为 .js 供 node --check 语法校验
const fs = require('fs');
const path = require('path');

const HTML = path.join(__dirname, '..', 'index.html');
const OUT_DIR = __dirname;

const html = fs.readFileSync(HTML, 'utf8');

// 匹配所有 <script> 块；跳过带 src 的外链脚本
const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
let m, idx = 0, extracted = 0;
const results = [];

while ((m = re.exec(html)) !== null) {
  const attrs = m[1] || '';
  const body = m[2] || '';
  idx++;
  if (/\bsrc\s*=/i.test(attrs)) {
    results.push({ index: idx, type: 'external', attrs: attrs.trim(), chars: 0 });
    continue;
  }
  if (!body.trim()) {
    results.push({ index: idx, type: 'empty', attrs: attrs.trim(), chars: 0 });
    continue;
  }
  extracted++;
  const out = path.join(OUT_DIR, `inline_${extracted}.js`);
  fs.writeFileSync(out, body, 'utf8');
  // 计算该 script 在 html 中的起始行号，便于把语法错误行号映射回 index.html
  const before = html.slice(0, m.index + m[0].indexOf('>') + 1);
  const startLine = before.split('\n').length;
  results.push({ index: idx, type: 'inline', file: out, chars: body.length, htmlStartLine: startLine });
}

const out = { totalScriptTags: idx, inlineExtracted: extracted, results };
fs.writeFileSync(path.join(__dirname, 'extract.log'), JSON.stringify(out, null, 2), 'utf8');
