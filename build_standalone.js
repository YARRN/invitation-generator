#!/usr/bin/env node
/* =============================================================================
 * 离线单文件打包器（invitation-generator）
 *
 * 作用：把 index.html 里通过 CDN 引入的 3 个第三方库内联进 HTML，
 *       生成一份零外部依赖、断网双击即用的自包含单文件。
 *       源 index.html 保持只读不改动，开发/测试链路不受影响。
 *
 * 用法：node build_standalone.js
 * 输出：仓库根/邀请函批量生成器.html
 * 依赖：vendor/ 下的 fabric.min.js / xlsx.full.min.js / jszip.min.js
 *       （已随仓库提交，可完全离线重复打包）
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const projDir = __dirname;
const vendorDir = path.join(projDir, 'vendor');
const srcPath = path.join(projDir, 'index.html');
const outPath = path.join(projDir, '邀请函批量生成器.html');

const LIBS = [
  {
    file: 'fabric.min.js',
    name: 'Fabric.js 5.3.0',
    re: /<script\s+src=["']https:\/\/cdnjs\.cloudflare\.com\/ajax\/libs\/fabric\.js\/5\.3\.0\/fabric\.min\.js["']\s*><\/script>/i
  },
  {
    file: 'xlsx.full.min.js',
    name: 'SheetJS 0.18.5',
    re: /<script\s+src=["']https:\/\/cdnjs\.cloudflare\.com\/ajax\/libs\/xlsx\/0\.18\.5\/xlsx\.full\.min\.js["']\s*><\/script>/i
  },
  {
    file: 'jszip.min.js',
    name: 'JSZip 3.10.1',
    re: /<script\s+src=["']https:\/\/cdnjs\.cloudflare\.com\/ajax\/libs\/jszip\/3\.10\.1\/jszip\.min\.js["']\s*><\/script>/i
  }
];

let html = fs.readFileSync(srcPath, 'utf8');

// 头部注释改为准确描述（只改输出副本）
html = html.replace(
  /<!-- 第三方库（开发版走 CDN；离线自包含版见 邀请函批量生成器\.html） -->/,
  '<!-- 第三方库已内联，本文件为离线自包含单文件 -->'
);

for (const lib of LIBS) {
  if (!lib.re.test(html)) throw new Error('未在 index.html 找到 CDN 引用：' + lib.name);
  const libPath = path.join(vendorDir, lib.file);
  if (!fs.existsSync(libPath)) {
    throw new Error('缺少依赖缓存：' + libPath + '\n请先下载到 vendor/ 目录后重跑。');
  }
  let code = fs.readFileSync(libPath, 'utf8');

  // 去掉 sourceMappingURL：避免 DevTools 打开时产生任何外部请求
  code = code.replace(/^\/\/#\s*sourceMappingURL=.*$/gm, '');

  // 防止库代码里出现的 </script 字面量提前闭合 <script> 标签
  // （JS 字符串/正则中 \/ 与 / 等价，不影响语义）
  const closeHits = (code.match(/<\/script/gi) || []).length;
  code = code.replace(/<\/script/gi, '<\\/script');

  // 避免 HTML 解析器把 <!-- 识别为 script data escape 起始（SheetJS 内含 HTML 注释正则）。
  // \x3C 在正则字面量与字符串中均等价于 <，语义完全不变；不替换 --> 是为了不误伤 a-->b 写法。
  const commentHits = (code.match(/<!--/g) || []).length;
  code = code.replace(/<!--/g, '\\x3C!--');

  // 语法完整性校验：只编译不执行，无需 DOM（同时兜住上述转义是否破坏语法）
  new vm.Script(code, { filename: lib.file });

  // 用函数形式替换，避免库代码中的 $& / $1 等被当成替换模板
  html = html.replace(lib.re, () =>
    '<script>\n/* ' + lib.name + ' —— 已内联（离线可用） */\n' + code.trim() + '\n</script>'
  );
  console.log('  内联 ' + lib.name + '（' + (Buffer.byteLength(code) / 1024).toFixed(0) + ' KB，转义 ' + closeHits + ' 处 </script、' + commentHits + ' 处 <!--）');
}

// 主程序脚本同样做语法校验
const mainScript = html.match(/<script>\s*\/\* ={20,}[\s\S]*?<\/script>/);
if (mainScript) {
  const body = mainScript[0].replace(/^<script>/, '').replace(/<\/script>$/, '');
  new vm.Script(body, { filename: 'main-inline.js' });
}

// 输出前检查：不得残留任何外部 script 引用 / script 内危险字面量
const externalScripts = (html.match(/<script[^>]+src=["']https?:/gi) || []).length;
if (externalScripts > 0) throw new Error('仍存在 ' + externalScripts + ' 个外部 script 引用');
const inlineScripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
if (inlineScripts.some(s => s.includes('<!--'))) throw new Error('script 内仍存在 <!-- 字面量');
if (inlineScripts.length !== 4) throw new Error('script 段数异常：' + inlineScripts.length + '（应为 3 库 + 1 主程序）');

fs.writeFileSync(outPath, html, 'utf8');
const sizeKB = (fs.statSync(outPath).size / 1024).toFixed(0);
console.log('\n打包完成：' + outPath);
console.log('文件大小：' + sizeKB + ' KB | 外部 script 引用：' + externalScripts + ' | 语法校验：通过');
