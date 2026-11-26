/* =============================================================================
 * 测试 Harness：用轻量 fabric.js / DOM / JSZip / XLSX mock 在 Node 中真实执行
 * index.html 的内联脚本，从而对业务逻辑做行为级验证（而非仅静态阅读）。
 *
 * 设计：
 *  - 用 vm.runInNewContext 在沙箱执行脚本；尾部追加导出语句，把内部
 *    const/function 暴露到 __exports，便于测试直接调用。
 *  - fabric mock 实现 _objects 栈序、moveTo/bringForward/sendBackwards、
 *    事件 on/fire，用于验证 z-order 与双向同步链路。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// ---------------- DOM mock ----------------
function makeClassList(el) {
  const set = new Set();
  return {
    add: (c) => set.add(c),
    remove: (c) => set.delete(c),
    contains: (c) => set.has(c),
    toggle: (c, force) => {
      if (force === true) set.add(c);
      else if (force === false) set.delete(c);
      else if (set.has(c)) set.delete(c);
      else set.add(c);
      return set.has(c);
    },
    _set: set,
    toString: () => Array.from(set).join(' ')
  };
}

function parseDataActs(html) {
  const out = [];
  const re = /data-act="([^"]+)"/g;
  let m;
  while ((m = re.exec(html)) !== null) out.push(m[1]);
  return out;
}

function createElement(tag, doc) {
  const el = {
    tagName: String(tag).toUpperCase(),
    _handlers: {},
    _children: [],
    _innerHTML: '',
    _attrs: {},
    style: {},
    value: '',
    textContent: '',
    disabled: false,
    files: [],
    href: '',
    download: '',
    className: '',
    _stubs: {}, // data-act -> stub element
    addEventListener(type, fn) {
      (this._handlers[type] = this._handlers[type] || []).push(fn);
    },
    removeEventListener(type, fn) {
      const a = this._handlers[type] || [];
      const i = a.indexOf(fn);
      if (i >= 0) a.splice(i, 1);
    },
    dispatch(type, ev) {
      (this._handlers[type] || []).forEach((f) => f.call(this, ev || { target: this }));
    },
    focus() { this.ownerDocument && (this.ownerDocument.activeElement = this); },
    blur() { if (this.ownerDocument && this.ownerDocument.activeElement === this) this.ownerDocument.activeElement = null; },
    get ownerDocument() { return el._doc; },
    appendChild(c) { this._children.push(c); return c; },
    remove() {},
    click() { this.dispatch('click', { target: this }); },
    setAttribute(k, v) { this._attrs[k] = v; },
    getAttribute(k) { return this._attrs[k]; },
    querySelector(sel) {
      const m = sel.match(/data-act="([^"]+)"/);
      if (m) {
        const key = m[1];
        if (!this._stubs[key]) this._stubs[key] = createElement('button', doc);
        return this._stubs[key];
      }
      return createElement('div', doc);
    },
    querySelectorAll(sel) {
      // 支持 tr[data-row] : 依据 innerHTML 中出现次数生成 stub 行
      if (/data-row/.test(sel)) {
        const rows = [];
        const re = /data-row="(\d+)"/g;
        let m;
        while ((m = re.exec(this._innerHTML)) !== null) {
          const tr = createElement('tr', doc);
          tr._attrs['data-row'] = m[1];
          rows.push(tr);
        }
        this._rowStubs = rows;
        return rows;
      }
      return [];
    }
  };
  Object.defineProperty(el, 'innerHTML', {
    get() { return this._innerHTML; },
    set(v) {
      this._innerHTML = String(v);
      if (v === '') this._children = [];
      this._dataActs = parseDataActs(this._innerHTML);
    }
  });
  el.classList = makeClassList(el);
  el._doc = doc;
  return el;
}

function makeDocument() {
  const registry = {};
  const doc = {
    _registry: registry,
    body: null,
    getElementById(id) {
      if (!registry[id]) registry[id] = createElement('div', doc);
      registry[id].id = id;
      return registry[id];
    },
    createElement(tag) { return createElement(tag, doc); },
    querySelector() { return createElement('div', doc); },
    querySelectorAll() { return []; },
    addEventListener() {},
    activeElement: null
  };
  doc.body = createElement('body', doc);
  return doc;
}

// ---------------- fabric mock ----------------
function makeFabric(log) {
  function BaseObj(opts) {
    Object.assign(this, opts || {});
    if (this.visible === undefined) this.visible = true;
    if (this.opacity === undefined) this.opacity = 1;
    if (this.angle === undefined) this.angle = 0;
    if (this.scaleX === undefined) this.scaleX = 1;
    if (this.scaleY === undefined) this.scaleY = 1;
  }
  BaseObj.prototype.set = function (k, v) {
    if (typeof k === 'object') Object.assign(this, k);
    else this[k] = v;
    return this;
  };
  BaseObj.prototype.get = function (k) { return this[k]; };
  BaseObj.prototype.setCoords = function () { this._coordsSet = (this._coordsSet || 0) + 1; return this; };
  BaseObj.prototype.getElement = function () { return this._el || null; };

  function Textbox(text, opts) {
    BaseObj.call(this, opts);
    this.type = 'textbox';
    this.text = text;
    if (this.width === undefined) this.width = 200;
    this.height = (this.fontSize || 40) * (this.lineHeight || 1.2);
  }
  Textbox.prototype = Object.create(BaseObj.prototype);
  Textbox.prototype.constructor = Textbox;

  function Rect(opts) {
    BaseObj.call(this, opts);
    this.type = 'rect';
    if (this.rx === undefined) this.rx = 0;
    if (this.ry === undefined) this.ry = 0;
  }
  Rect.prototype = Object.create(BaseObj.prototype);
  Rect.prototype.constructor = Rect;

  function Img(el, opts) {
    BaseObj.call(this, opts);
    this.type = 'image';
    this._el = el || { nodeName: 'IMG' };
    this.width = (opts && opts.width) || 1000;
    this.height = (opts && opts.height) || 1400;
    this._instanceId = ++Img._seq;
  }
  Img._seq = 0;
  Img.prototype = Object.create(BaseObj.prototype);
  Img.prototype.constructor = Img;
  Img.fromURL = function (src, cb, opts) {
    // 同步回调即可（Promise 包装内）；失败场景由 __failImageLoad 控制
    const fabricRef = makeFabric.__current;
    if (fabricRef && fabricRef.__failImageLoad) {
      cb(null);
      return;
    }
    const img = new Img({ nodeName: 'IMG', src }, { width: 1000, height: 1400 });
    img.src = src;
    cb(img);
  };

  function Canvas(elId, opts) {
    this._elId = elId;
    Object.assign(this, opts || {});
    this._objects = [];
    this._active = null;
    this._events = {};
    this._backgroundImage = null;
    this._renderCount = 0;
    this._clearCount = 0;
    this._toDataURLCalls = [];
    this.wrapperEl = { style: {} };
    this.width = (opts && opts.width) || 0;
    this.height = (opts && opts.height) || 0;
    this.selection = true;
    this.skipTargetFind = false;
  }
  Canvas.prototype.getObjects = function () { return this._objects; };
  Canvas.prototype.add = function (o) {
    this._objects.push(o);
    this.fire('object:added', { target: o });
    return this;
  };
  Canvas.prototype.remove = function (o) {
    const i = this._objects.indexOf(o);
    if (i >= 0) this._objects.splice(i, 1);
    if (this._active === o) this._active = null;
    this.fire('object:removed', { target: o });
    return this;
  };
  Canvas.prototype.getActiveObject = function () { return this._active; };
  Canvas.prototype.getActiveObjects = function () { return this._active ? [this._active] : []; };
  Canvas.prototype.setActiveObject = function (o) {
    const had = this._active;
    this._active = o;
    // 与 fabric 5 行为一致：编程设置会触发 selection:created / selection:updated
    if (!had) this.fire('selection:created', { target: o, selected: [o] });
    else if (had !== o) this.fire('selection:updated', { target: o, selected: [o] });
    return this;
  };
  Canvas.prototype.discardActiveObject = function () {
    const had = this._active;
    this._active = null;
    if (had) this.fire('selection:cleared', { deselected: [had] });
    return this;
  };
  Canvas.prototype.renderAll = function () { this._renderCount++; return this; };
  Canvas.prototype.requestRenderAll = function () { this._renderCount++; return this; };
  Canvas.prototype.clear = function () {
    this._objects = [];
    this._active = null;
    this._backgroundImage = null;
    this.backgroundColor = '';
    this._clearCount++;
    return this;
  };
  Canvas.prototype.setDimensions = function (d) {
    this.width = d.width; this.height = d.height; return this;
  };
  Canvas.prototype.getWidth = function () { return this.width; };
  Canvas.prototype.getHeight = function () { return this.height; };
  Canvas.prototype.setBackgroundImage = function (img) { this._backgroundImage = img; return this; };
  Canvas.prototype.moveTo = function (o, index) {
    const i = this._objects.indexOf(o);
    if (i < 0) return this;
    this._objects.splice(i, 1);
    this._objects.splice(index, 0, o);
    return this;
  };
  Canvas.prototype.bringForward = function (o) {
    const i = this._objects.indexOf(o);
    if (i < 0 || i === this._objects.length - 1) return this;
    this._objects.splice(i, 1);
    this._objects.splice(i + 1, 0, o);
    return this;
  };
  Canvas.prototype.sendBackwards = function (o) {
    const i = this._objects.indexOf(o);
    if (i <= 0) return this;
    this._objects.splice(i, 1);
    this._objects.splice(i - 1, 0, o);
    return this;
  };
  Canvas.prototype.on = function (t, fn) { (this._events[t] = this._events[t] || []).push(fn); return this; };
  Canvas.prototype.off = function (t, fn) {
    const a = this._events[t] || []; const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); return this;
  };
  Canvas.prototype.fire = function (t, e) {
    (this._events[t] || []).forEach((fn) => fn(e || {}));
    return this;
  };
  Canvas.prototype.toDataURL = function (opts) {
    this._toDataURLCalls.push(opts);
    // 用一个可解析的假 PNG dataURL
    return 'data:image/png;base64,' + Buffer.from('PNG:' + this._objects.length).toString('base64');
  };

  const fabric = { Canvas, StaticCanvas: Canvas, Textbox, Rect, Image: Img, Object: BaseObj, __failImageLoad: false };
  makeFabric.__current = fabric;
  return fabric;
}

// ---------------- JSZip mock ----------------
function makeJSZip(zipLog) {
  return function JSZip() {
    const files = {};
    const order = [];
    this.files = files;
    this._order = order;
    this.file = function (name, data, opts) {
      if (files[name] !== undefined) order.push({ name, overwrite: true });
      else order.push({ name, overwrite: false });
      files[name] = { data, opts };
      return this;
    };
    this.generateAsync = async function () { return { __blob: true, size: Object.keys(files).length }; };
    zipLog.push(this);
  };
}

// ---------------- 沙箱加载 ----------------
function loadApp(options) {
  options = options || {};
  const htmlPath = path.join(__dirname, '..', 'index.html');
  const scriptPath = path.join(__dirname, 'inline_1.js');
  if (fs.existsSync(htmlPath)) {
    try {
      const htmlMtime = fs.statSync(htmlPath).mtimeMs;
      const jsMtime = fs.existsSync(scriptPath) ? fs.statSync(scriptPath).mtimeMs : 0;
      if (htmlMtime > jsMtime) {
        require('./extract_script');
      }
    } catch (e) {}
  }
  let code = fs.readFileSync(scriptPath, 'utf8');

  // 追加导出：把内部 const/function 暴露出来供测试调用
  const EXPORT_NAMES = [
    'state', 'mainCanvas', 'offCanvas', 'cachedBgImage',
    'safeFileName', 'normalizeColor', 'escapeHtml', 'findCfgByObj',
    'defaultTextboxConfig', 'createTextbox', 'addTextbox',
    'defaultShapeConfig', 'createShape', 'addShape',
    'deleteSelected', 'syncActiveFromObj', 'syncPanelFromActive', 'applyToActive',
    'refreshCanvasText', 'renderLayerPanel', 'selectLayer', 'toggleBgVisible',
    'toggleLayerVisible', 'moveLayer', 'deleteLayer', 'setLayerPanelEnabled',
    'buildColumnOptions', 'updateBindSelectOptions', 'renderTablePreview',
    'setPreviewRow', 'exitPreview', 'updatePreviewLabel',
    'applyCanvasSize', 'batchGenerate', 'setBackgroundOnCanvas', 'loadFabricImage',
    'applyBgOffset', 'updateBgSliders', 'applyTableData',
    'dataUrlToBlob', 'enablePanel', 'disablePanel', 'triggerDownload',
    'fileNameColSel', 'bindSel', 'panel', 'layerPanel',
    'textArea', 'fontSizeInput', 'colorInput', 'lineHeightInput', 'opacityInput',
    'fontFamilySel', 'alignSel', 'boldBtn', 'italicBtn',
    'underlineBtn', 'strikethroughBtn',
    'shapeFillInput', 'shapeOpacityInput', 'shapeRxInput', 'shapeRyInput', 'shapeAngleInput',
    'strokeColorInput', 'strokeWidthInput', 'shadowColorInput', 'shadowBlurInput',
    'shadowXInput', 'shadowYInput', 'glowBtn', 'fontUploadBtn', 'fontInput',
    'batchBtn',
    'showToast', 'exportTemplate', 'importTemplate', 'handleBgFile', 'handleTableFile',
    'handleKeyDown', 'getExportOptions', 'exportFormatSel',
    'handleFontFile', 'registerCustomFont', 'makeShadow', 'sanitizeFontFamily', 'arrayBufferToBase64'
  ];
  const exportLines = EXPORT_NAMES.map(
    (n) => `  try { __exports.${n} = ${n}; } catch (e) { __exports.__missing.push('${n}'); }`
  ).join('\n');
  code += `\n;globalThis.__exports = globalThis.__exports || { __missing: [] };\n${exportLines}\n`;
  // 提供一个重新读取 cachedBgImage 的钩子（它是 let，会被重新赋值）
  code += `\n__exports.__getCachedBg = function(){ return cachedBgImage; };\n`;

  const doc = makeDocument();
  const alerts = [];
  const zipLog = [];
  const errors = [];
  const fabric = makeFabric();

  const winHandlers = {};
  const mockWindow = {
    addEventListener(type, fn) {
      (winHandlers[type] = winHandlers[type] || []).push(fn);
    },
    dispatchEvent(ev) {
      (winHandlers[ev.type] || []).forEach(fn => fn(ev));
    },
    _handlers: winHandlers
  };

  const sandbox = {
    document: doc,
    window: mockWindow,
    fabric,
    XLSX: {
      read: () => ({ SheetNames: ['S1'], Sheets: { S1: {} } }),
      utils: { sheet_to_json: () => options.sheetJson || [] }
    },
    JSZip: makeJSZip(zipLog),
    alert: (m) => alerts.push(String(m)),
    console,
    setTimeout,
    clearTimeout,
    Blob: function (parts, o) { this.parts = parts; this.type = o && o.type; this.__blob = true; },
    URL: { createObjectURL: () => 'blob:mock', revokeObjectURL: () => {} },
    atob: (b64) => Buffer.from(b64, 'base64').toString('binary'),
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    Uint8Array,
    FileReader: function () {
      this.readAsDataURL = (f) => {
        this.result = 'data:image/png;base64,AAA';
        if (this.onload) this.onload({ target: { result: this.result } });
      };
      this.readAsArrayBuffer = (f) => {
        this.result = new ArrayBuffer(8);
        if (this.onload) this.onload({ target: { result: this.result } });
      };
      this.readAsText = (f) => {
        this.result = (f && f._text) || '{}';
        if (this.onload) this.onload({ target: { result: this.result } });
      };
    },
    Promise,
    Math,
    Date,
    JSON,
    String, Number, Object, Array, Boolean, Error, RegExp, parseInt, parseFloat, isNaN
  };
  sandbox.globalThis = sandbox;
  sandbox.window.fabric = fabric;

  vm.createContext(sandbox);
  try {
    vm.runInContext(code, sandbox, { filename: 'inline_1.js' });
  } catch (e) {
    errors.push(e);
    throw e;
  }

  const app = sandbox.__exports;
  app.__doc = doc;
  app.__alerts = alerts;
  app.__zipLog = zipLog;
  app.__fabric = fabric;
  app.__sandbox = sandbox;
  app.__errors = errors;
  return app;
}

module.exports = { loadApp, makeFabric, makeDocument };
