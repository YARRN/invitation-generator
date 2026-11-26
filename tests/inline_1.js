
  /* =========================================================================
   * 邀请函批量生成器 —— 工程实现
   * 设计要点：
   *  1) 维护一份「模板状态」(state)：画布尺寸、背景图(dataURL)、文字框数组、形状数组。
   *  2) 文字框对象上挂载自定义属性 bindColumn / layerType / objId，记录绑定列与图层映射。
   *  3) 形状对象同样挂载 layerType='shape' / objId，与 state.shapes 一一对应。
   *  4) 主画布所见即所得；批量导出使用独立的「离屏 fabric.Canvas」
   *     按模板逐行重建并填充，避免主画布闪烁，导出用 multiplier=2 保证高清。
   *     导出时遍历主画布 getObjects()（底→顶）顺序，按 layerType+objId 取配置重建，
   *     天然保留任意 z-order 层序（形状始终在文字之下为默认，可经图层面板调序）。
   *  5) 显示按比例缩放（CSS transform scale），但缓冲区保持真实像素，
   *     故 toDataURL(multiplier:2) 得到 2× 真实分辨率 PNG。
   * ========================================================================= */

  // ---------------- 全局状态 ----------------
  const state = {
    width: 1240,
    height: 1754,
    bgSrc: null,            // 背景图 dataURL
    bgVisible: true,        // 背景是否可见
    tableData: null,        // { headers:[], rows:[{col:val}] }
    nameColumn: '',         // 用户选定的「姓名」列
    fileNameColumn: '',     // 导出文件名绑定的列（默认跟随姓名列）
    textBoxes: [],          // 文字框模板数组（layerType='text'）
    shapes: [],             // 形状模板数组（layerType='shape'）
    bgOffsetX: 0,           // 背景图平移（裁剪选区），单位：画布像素
    bgOffsetY: 0,
    bgMaxX: 0,              // 当前背景可平移的最大范围（cover 模式下仅「溢出轴」可移动，另一轴已铺满故为 0）
    bgMaxY: 0,
    previewRow: null,        // 当前单条预览的行索引（null=编辑模板）
    customFonts: []          // 已注册的自定义字体 [{ family, base64, fileName }]（v7）
  };

  let cachedBgImage = null; // 缓存的 fabric 背景图对象，避免逐行重复加载

  // ---------------- 画布初始化 ----------------
  const mainCanvas = new fabric.Canvas('c', {
    width: state.width,
    height: state.height,
    backgroundColor: '#ffffff',
    preserveObjectStacking: true
  });

  // 离屏画布（批量导出用）
  const offCanvas = new fabric.Canvas('offscreen', {
    width: state.width,
    height: state.height,
    backgroundColor: '#ffffff',
    renderOnAddRemove: false
  });

  // ---------------- 工具函数 ----------------
  function loadFabricImage(src) {
    return new Promise((resolve, reject) => {
      fabric.Image.fromURL(src, (img) => {
        if (img && img.getElement && img.getElement()) resolve(img);
        else reject(new Error('图片加载失败'));
      }, { crossOrigin: 'anonymous' });
    });
  }

  // 以 cover 模式把背景图铺满画布，并应用 bgOffset 平移（供裁剪选区）
  // preloadedImg：可选，已加载好的 fabric.Image 实例（离屏导出传入独立实例，避免与主画布共用同一个 Image）
  async function setBackgroundOnCanvas(canvas, src, preloadedImg) {
    if (!src) { canvas.setBackgroundImage(null); canvas.renderAll(); return; }
    let img = preloadedImg || cachedBgImage;
    if (!img) {
      cachedBgImage = await loadFabricImage(src);
      img = cachedBgImage;
    }
    applyBgOffset(canvas, img);
  }

  // 根据封面缩放 + 当前平移偏移，把背景图定位到画布上（cover 模式，允许沿溢出轴平移以选择裁剪区域）
  function applyBgOffset(canvas, img) {
    const cw = canvas.getWidth();
    const ch = canvas.getHeight();
    const scale = Math.max(cw / img.width, ch / img.height);
    const dispW = img.width * scale;
    const dispH = img.height * scale;
    const baseLeft = (cw - dispW) / 2;
    const baseTop = (ch - dispH) / 2;
    // cover 模式下只有「溢出轴」可以平移（另一轴已恰好铺满，移动会露白边，故限制为 0）
    const maxX = Math.max(0, (dispW - cw) / 2);
    const maxY = Math.max(0, (dispH - ch) / 2);
    let ox = Math.max(-maxX, Math.min(maxX, state.bgOffsetX));
    let oy = Math.max(-maxY, Math.min(maxY, state.bgOffsetY));
    state.bgOffsetX = ox;
    state.bgOffsetY = oy;
    state.bgMaxX = maxX;
    state.bgMaxY = maxY;
    img.set({
      originX: 'left',
      originY: 'top',
      left: baseLeft + ox,
      top: baseTop + oy,
      scaleX: scale,
      scaleY: scale
    });
    canvas.setBackgroundImage(img);
    canvas.renderAll();
    if (canvas === mainCanvas) updateBgSliders();
  }

  function normalizeColor(c) {
    if (!c) return '#000000';
    if (typeof c === 'string' && c[0] === '#') return c;
    const m = c.match(/\d+/g);
    if (m && m.length >= 3) {
      return '#' + m.slice(0, 3).map(x => (+x).toString(16).padStart(2, '0')).join('');
    }
    return '#000000';
  }

  function safeFileName(s) {
    const cleaned = String(s == null ? '' : s)
      .replace(/[\\/:*?"<>|]/g, '_')
      .replace(/\s+/g, '_')
      .slice(0, 50);
    return cleaned || 'invitation';
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    // 离屏固定定位（position:fixed + 负偏移）：点击下载锚点时浏览器不会为使其可见而滚动到页底
    a.style.position = 'fixed';
    a.style.left = '-99999px';
    a.style.top = '0';
    a.style.pointerEvents = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  // ---------------- 轻量 Toast 浮层提示（兼顾无头沙箱测试兼容）----------------
  function showToast(msg, type = 'info') {
    const container = document.getElementById('toastContainer');
    if (container) {
      const item = document.createElement('div');
      item.className = 'toast toast-' + type;
      item.textContent = msg;
      container.appendChild(item);
      setTimeout(() => item.classList.add('show'), 10);
      setTimeout(() => {
        item.classList.remove('show');
        setTimeout(() => { if (item.remove) item.remove(); }, 300);
      }, 2600);
    }
    // 当在 Node 沙箱或无 window.navigator 环境时，派发到测试 alert 钩子
    if (typeof window !== 'undefined' && !window.navigator && typeof alert === 'function') {
      try { alert(msg); } catch (e) {}
    }
  }

  // 在 state.textBoxes / state.shapes 中按对象的 layerType + objId 取回配置
  function findCfgByObj(obj) {
    if (!obj || !obj.layerType || obj.objId == null) return null;
    if (obj.layerType === 'text') return state.textBoxes.find(t => t.id === obj.objId);
    if (obj.layerType === 'shape') return state.shapes.find(s => s.id === obj.objId);
    return null;
  }

  // ---------------- 自定义字体（上传 / 注册，v7）----------------
  // ArrayBuffer -> base64（分块，避免大字体文件超出 String.fromCharCode 参数上限）
  function arrayBufferToBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    let bin = '';
    const CHUNK = 0x8000;
    for (let i = 0; i < bytes.length; i += CHUNK) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
    }
    return btoa(bin);
  }

  // 由文件名推导合法 font-family 名（去扩展名、清洗空格与非法字符）
  function sanitizeFontFamily(fileName) {
    let n = String(fileName || '').replace(/\.[^.]+$/, '');
    n = n.replace(/[^\w\u4e00-\u9fa5-]+/g, '_').replace(/^_+|_+$/g, '');
    return n || 'CustomFont';
  }

  const addedFontOptions = new Set(); // 已加入下拉的自定义字体（防重复 option）
  function addFontOption(family, label) {
    if (!family || addedFontOptions.has(family)) return;
    const o = document.createElement('option');
    o.value = family;
    o.textContent = '📁 ' + (label || family);
    fontFamilySel.appendChild(o);
    addedFontOptions.add(family);
  }

  // 注册自定义字体：浏览器环境经 FontFace API 载入 document.fonts（同文档的离屏导出画布共享），
  // 无 FontFace 的环境（Node 沙箱）只记录到 state.customFonts 与下拉，保证链路可测。
  async function registerCustomFont(family, base64, fileName) {
    try {
      if (!family) return false;
      if (state.customFonts.some(f => f.family === family)) {
        addFontOption(family, fileName); // 已注册过则仅确保下拉存在
        return true;
      }
      if (typeof FontFace !== 'undefined') {
        const bin = atob(base64);
        const arr = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        const ff = new FontFace(family, arr.buffer);
        await ff.load();
        if (typeof document !== 'undefined' && document.fonts && document.fonts.add) {
          document.fonts.add(ff);
        }
      }
      state.customFonts.push({ family: family, base64: base64, fileName: fileName || family });
      addFontOption(family, fileName);
      return true;
    } catch (e) {
      return false;
    }
  }

  // 上传字体文件：注册后自动应用到当前选中的文字对象
  function handleFontFile(file) {
    if (!file) return Promise.resolve(false);
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = (ev) => {
        try {
          const base64 = arrayBufferToBase64(ev.target.result);
          const family = sanitizeFontFamily(file.name);
          registerCustomFont(family, base64, file.name).then((ok) => {
            if (ok) {
              const obj = mainCanvas.getActiveObject();
              if (obj && obj.layerType === 'text') {
                applyToActive(o => { o.set('fontFamily', family); });
                showToast('字体「' + family + '」已载入并应用到选中文字', 'success');
              } else {
                showToast('字体「' + family + '」已载入，可在「字体」下拉中选择使用', 'success');
              }
            } else {
              showToast('字体载入失败，请检查文件格式（支持 ttf / otf / woff / woff2）', 'error');
            }
            resolve(ok);
          });
        } catch (err) {
          showToast('字体载入失败：' + err.message, 'error');
          resolve(false);
        }
      };
      reader.readAsArrayBuffer(file);
    });
  }

  const fontInputEl = document.getElementById('fontInput');
  const fontUploadBtnEl = document.getElementById('fontUploadBtn');
  if (fontUploadBtnEl && fontInputEl) {
    fontUploadBtnEl.addEventListener('click', () => fontInputEl.click());
    fontInputEl.addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (file) handleFontFile(file);
      e.target.value = '';
    });
  }

  // ---------------- 阴影构造（v7）----------------
  // 统一阴影对象：浏览器走 fabric.Shadow（渲染路径正式实例），
  // 无 fabric.Shadow 的环境（Node 沙箱 mock）退化为纯对象，字段同名保证链路一致。
  function makeShadow(s) {
    if (!s || typeof s !== 'object') return null;
    if (typeof fabric !== 'undefined' && fabric.Shadow) return new fabric.Shadow(s);
    return { color: s.color, blur: s.blur || 0, offsetX: s.offsetX || 0, offsetY: s.offsetY || 0 };
  }

  // ---------------- 文字框（模板 <-> fabric 对象）----------------
  function defaultTextboxConfig() {
    return {
      id: 'tb_' + Date.now().toString(36) + '_' + Math.floor(Math.random() * 1e4).toString(36),
      layerType: 'text',
      text: '双击编辑文字',
      bindColumn: null, // 默认「无绑定（固定文字）」
      left: Math.round(state.width / 2 - 250),
      top: 120,
      width: 500,
      fontSize: 56,
      fontFamily: 'Microsoft YaHei, sans-serif',
      fill: '#222222',
      fontWeight: 'normal',
      fontStyle: 'normal',
      textAlign: 'center',
      lineHeight: 1.2,
      opacity: 1,
      angle: 0,
      scaleX: 1,
      scaleY: 1,
      underline: false,
      linethrough: false,
      stroke: null,          // 描边颜色（v7；null = 无描边）
      strokeWidth: 0,        // 描边粗细（0 = 关闭描边）
      shadow: null           // 阴影/发光 { color, blur, offsetX, offsetY }（v7；null = 无阴影）
    };
  }

  function createTextbox(cfg, canvas, isOffscreen) {
    const opts = {
      left: cfg.left,
      top: cfg.top,
      width: cfg.width,
      fontSize: cfg.fontSize,
      fontFamily: cfg.fontFamily,
      fill: cfg.fill,
      fontWeight: cfg.fontWeight,
      fontStyle: cfg.fontStyle,
      textAlign: cfg.textAlign,
      lineHeight: cfg.lineHeight,
      opacity: cfg.opacity,
      underline: cfg.underline,
      linethrough: cfg.linethrough,
      angle: cfg.angle,
      scaleX: cfg.scaleX,
      scaleY: cfg.scaleY,
      originX: 'left',
      originY: 'top',
      editable: !isOffscreen
    };
    // 描边（v7）：仅在有颜色且粗细 > 0 时带入对象
    if (cfg.stroke && cfg.strokeWidth > 0) {
      opts.stroke = cfg.stroke;
      opts.strokeWidth = cfg.strokeWidth;
    }
    // 阴影 / 发光（v7）：统一走 makeShadow，浏览器为 fabric.Shadow 实例
    const sh = makeShadow(cfg.shadow);
    if (sh) opts.shadow = sh;
    const tb = new fabric.Textbox(cfg.text, opts);
    tb.textId = cfg.id;
    tb.objId = cfg.id;
    tb.bindColumn = cfg.bindColumn;
    tb.layerType = 'text';
    return tb;
  }

  function addTextbox() {
    const cfg = defaultTextboxConfig();
    state.textBoxes.push(cfg);
    const tb = createTextbox(cfg, mainCanvas, false);
    mainCanvas.add(tb);
    mainCanvas.setActiveObject(tb);
    mainCanvas.renderAll();
    syncPanelFromActive();
    enablePanel();
    renderLayerPanel(); // 确保新文字在图层面板高亮选中
  }

  // ---------------- 形状（模板 <-> fabric 对象）----------------
  // kind: 'rect' 圆角矩形；'block' 纯色半透明块（rx=ry=0）
  function defaultShapeConfig(kind) {
    const cfg = {
      id: 'sh_' + Date.now().toString(36) + '_' + Math.floor(Math.random() * 1e4).toString(36),
      layerType: 'shape',
      shapeType: 'rect',
      left: Math.round(state.width / 2 - 300),
      top: 220,
      width: 600,
      height: 300,
      fill: '#3b6cf6',
      opacity: 0.35,
      rx: 24,
      ry: 24,
      angle: 0,
      scaleX: 1,
      scaleY: 1,
      visible: true
    };
    if (kind === 'block') {
      cfg.fill = '#000000';
      cfg.opacity = 0.25;
      cfg.rx = 0;
      cfg.ry = 0;
    }
    return cfg;
  }

  function createShape(cfg, canvas, isOffscreen) {
    const rect = new fabric.Rect({
      left: cfg.left,
      top: cfg.top,
      width: cfg.width,
      height: cfg.height,
      fill: cfg.fill,
      opacity: cfg.opacity,
      rx: cfg.rx,
      ry: cfg.ry,
      angle: cfg.angle,
      scaleX: cfg.scaleX,
      scaleY: cfg.scaleY,
      originX: 'left',
      originY: 'top',
      selectable: !isOffscreen
    });
    rect.objId = cfg.id;
    rect.layerType = 'shape';
    return rect;
  }

  // 新增形状：默认插入到「首个文字」之下（即文字垫在形状之上）
  function addShape(kind) {
    const cfg = defaultShapeConfig(kind);
    state.shapes.push(cfg);
    const rect = createShape(cfg, mainCanvas, false);
    mainCanvas.add(rect);
    const firstText = mainCanvas.getObjects().find(o => o.layerType === 'text');
    if (firstText) {
      mainCanvas.moveTo(rect, mainCanvas.getObjects().indexOf(firstText));
    }
    mainCanvas.setActiveObject(rect);
    mainCanvas.renderAll();
    syncPanelFromActive();
    enablePanel();
    renderLayerPanel(); // 确保新形状在图层面板高亮选中
  }

  // ---------------- 删除（文字 / 形状通用）----------------
  function deleteSelected() {
    const obj = mainCanvas.getActiveObject();
    if (!obj || !obj.layerType) return;
    if (obj.layerType === 'text') {
      state.textBoxes = state.textBoxes.filter(t => t.id !== obj.objId);
    } else if (obj.layerType === 'shape') {
      state.shapes = state.shapes.filter(s => s.id !== obj.objId);
    } else {
      return;
    }
    mainCanvas.remove(obj);
    mainCanvas.discardActiveObject();
    mainCanvas.renderAll();
    disablePanel();
    renderLayerPanel();
  }

  // 把活动对象的几何/样式同步回 state（拖拽/缩放/旋转/改字后调用）
  function syncActiveFromObj() {
    if (state.previewRow != null) return; // 预览态锁定：禁止将预览操作写回模板（Bug B）
    const obj = mainCanvas.getActiveObject();
    if (!obj || !obj.layerType || obj.objId == null) return;
    const cfg = findCfgByObj(obj);
    if (!cfg) return;

    if (obj.layerType === 'text') {
      cfg.left = obj.left;
      cfg.top = obj.top;
      // 缩放是整体 transform（含字形），不烘焙进 width，而是保留 scaleX/scaleY，
      // 导出时直接复用，保证字号、字形与换行与主画布完全一致。（Bug A）
      cfg.width = obj.width;
      cfg.scaleX = obj.scaleX;
      cfg.scaleY = obj.scaleY;
      cfg.angle = obj.angle;
      cfg.fontSize = obj.fontSize;
      cfg.fontFamily = obj.fontFamily;
      cfg.fill = obj.fill;
      cfg.fontWeight = obj.fontWeight;
      cfg.fontStyle = obj.fontStyle;
      cfg.textAlign = obj.textAlign;
      cfg.lineHeight = obj.lineHeight;
      cfg.opacity = obj.opacity;
      cfg.underline = !!obj.underline;
      cfg.linethrough = !!obj.linethrough;
      // 描边 / 阴影（v7）：对象 -> state 双向同步
      cfg.stroke = obj.stroke || null;
      cfg.strokeWidth = obj.strokeWidth || 0;
      if (obj.shadow) {
        cfg.shadow = {
          color: obj.shadow.color,
          blur: obj.shadow.blur || 0,
          offsetX: obj.shadow.offsetX || 0,
          offsetY: obj.shadow.offsetY || 0
        };
      } else {
        cfg.shadow = null;
      }
      cfg.bindColumn = obj.bindColumn || null;
      if (state.previewRow == null) cfg.text = obj.text; // 仅非预览时更新占位文字
    } else if (obj.layerType === 'shape') {
      cfg.left = obj.left;
      cfg.top = obj.top;
      // 与文字 Bug A 一致：宽高与 scaleX/scaleY 分离保存，圆角半径 rx/ry 固定不随缩放联动。
      cfg.width = obj.width;
      cfg.height = obj.height;
      cfg.scaleX = obj.scaleX;
      cfg.scaleY = obj.scaleY;
      cfg.angle = obj.angle;
      cfg.fill = obj.fill;
      cfg.opacity = obj.opacity;
      cfg.rx = obj.rx;
      cfg.ry = obj.ry;
    }

    // 写回 state 后实时镜像右侧属性面板（双向同步）
    syncPanelFromActive();
  }

  // 根据预览行刷新主画布上各文字框的显示文字
  function refreshCanvasText() {
    mainCanvas.getObjects().forEach(obj => {
      if (obj.layerType !== 'text' || !obj.objId) return;
      const cfg = state.textBoxes.find(t => t.id === obj.objId);
      if (!cfg) return;
      let display = cfg.text;
      if (state.previewRow != null && cfg.bindColumn && state.tableData) {
        const row = state.tableData.rows[state.previewRow];
        if (row && row[cfg.bindColumn] != null && row[cfg.bindColumn] !== '') {
          display = String(row[cfg.bindColumn]);
        }
      }
      obj.editable = (state.previewRow == null); // 预览时禁止编辑
      if (obj.text !== display) obj.set('text', display);
    });
    mainCanvas.renderAll();
  }

  // ---------------- 显示缩放（CSS transform，缓冲保持真实像素）----------------
  function computeScale() {
    const maxW = 560, maxH = 720;
    let s = Math.min(maxW / state.width, maxH / state.height);
    return Math.min(s, 1);
  }
  function applyDisplayScale() {
    const scale = computeScale();
    const wrapper = mainCanvas.wrapperEl;
    if (wrapper) {
      wrapper.style.transformOrigin = 'top left';
      wrapper.style.transform = 'scale(' + scale + ')';
    }
    const stage = document.getElementById('canvasStage');
    stage.style.width = (state.width * scale) + 'px';
    stage.style.height = (state.height * scale) + 'px';
  }

  // ---------------- 画布尺寸 ----------------
  const SIZE_PRESETS = {
    a4v: [1240, 1754],
    a4h: [1754, 1240],
    square: [1080, 1080],
    a5v: [874, 1240],
    post: [1080, 1920]
  };
  function applyCanvasSize(w, h) {
    state.width = w;
    state.height = h;
    mainCanvas.setDimensions({ width: w, height: h });
    mainCanvas.backgroundColor = '#ffffff';
    if (state.bgSrc && state.bgVisible) {
      cachedBgImage = null;
      setBackgroundOnCanvas(mainCanvas, state.bgSrc);
    } else {
      mainCanvas.renderAll();
    }
    applyDisplayScale();
  }

  // ---------------- 背景图导入（支持文件选择与拖拽）----------------
  function handleBgFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      state.bgSrc = ev.target.result;
      state.bgVisible = true;
      state.bgOffsetX = 0;
      state.bgOffsetY = 0;
      cachedBgImage = null;
      setBackgroundOnCanvas(mainCanvas, state.bgSrc);
      renderLayerPanel();
      showToast('背景图已成功载入', 'success');
    };
    reader.readAsDataURL(file);
  }

  document.getElementById('bgInput').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (file) handleBgFile(file);
    e.target.value = '';
  });

  // ---------------- 表格导入（SheetJS、快速名单与拖拽）----------------
  // 统一的「设置表格数据」入口：先复位可能越界的预览态，再自动识别姓名列并刷新 UI
  function applyTableData(headers, rows) {
    // 若正在预览，导入新表会使 previewRow 越界（rows[previewRow] 不存在），
    // 先复位预览态，避免 updatePreviewLabel 误报「解析表格失败」且 previewRow 卡旧值
    if (state.previewRow != null) {
      state.previewRow = null;
      mainCanvas.selection = true;
      mainCanvas.skipTargetFind = false;
      setLayerPanelEnabled(true);
      document.getElementById('exitPreviewBtn').style.display = 'none';
    }
    state.tableData = { headers, rows };
    // 自动识别姓名列
    const guess = headers.find(h => /姓名|name/i.test(String(h)));
    state.nameColumn = guess || headers[0];
    buildColumnOptions();
    renderTablePreview();
    updatePreviewLabel();
    showToast('已导入 ' + rows.length + ' 行数据，自动选定姓名列：' + state.nameColumn, 'success');
  }

  // 导入 CSV / XLSX
  document.getElementById('tableInput').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (file) handleTableFile(file);
    e.target.value = '';
  });

  // 导入 CSV / XLSX 文件实体（支持文件选择与拖拽）
  function handleTableFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const data = new Uint8Array(ev.target.result);
        const wb = XLSX.read(data, { type: 'array' });
        const ws = wb.Sheets[wb.SheetNames[0]];
        const json = XLSX.utils.sheet_to_json(ws, { defval: '' });
        if (!json.length) { showToast('表格为空或无法解析', 'warn'); return; }
        const headers = Object.keys(json[0]);
        applyTableData(headers, json);
      } catch (err) {
        showToast('解析表格失败：' + err.message, 'error');
      }
    };
    reader.readAsArrayBuffer(file);
  }

  // 快速输入名单（逗号 / 中文逗号 / 换行 / 分号 / 制表符 分隔），免做表格
  const quickNamesInput = document.getElementById('quickNamesInput');
  document.getElementById('quickNamesApply').addEventListener('click', () => {
    const names = quickNamesInput.value.split(/[,，\n\t;；]+/).map(s => s.trim()).filter(Boolean);
    if (!names.length) { showToast('请先输入至少一个名字（用逗号或换行分隔）', 'warn'); return; }
    const headers = ['姓名'], rows = names.map(n => ({ '姓名': n }));
    applyTableData(headers, rows);
  });

  // ---------------- 模板工程导入 / 导出（JSON 持久化）----------------
  function exportTemplate() {
    const tpl = {
      version: '7.0',
      type: 'invitation-template',
      width: state.width,
      height: state.height,
      bgSrc: state.bgSrc,
      bgVisible: state.bgVisible,
      bgOffsetX: state.bgOffsetX,
      bgOffsetY: state.bgOffsetY,
      nameColumn: state.nameColumn,
      fileNameColumn: state.fileNameColumn,
      // 自定义字体（v7）：随模板内嵌 base64，导入端可离线还原
      customFonts: state.customFonts.map(f => ({ family: f.family, base64: f.base64, fileName: f.fileName })),
      textBoxes: state.textBoxes.map(t => ({ ...t })),
      shapes: state.shapes.map(s => ({ ...s })),
      layerOrder: mainCanvas.getObjects().map(o => o.objId).filter(Boolean)
    };
    const blob = new Blob([JSON.stringify(tpl, null, 2)], { type: 'application/json' });
    triggerDownload(blob, 'invitation-template.json');
    showToast('模板已成功导出为 invitation-template.json', 'success');
  }

  async function importTemplate(jsonOrStr) {
    try {
      const tpl = typeof jsonOrStr === 'string' ? JSON.parse(jsonOrStr) : jsonOrStr;
      if (!tpl || (tpl.type !== 'invitation-template' && !tpl.textBoxes && !tpl.shapes)) {
        throw new Error('未识别的模板格式');
      }
      if (state.previewRow != null) {
        exitPreview();
      }
      const w = parseInt(tpl.width, 10) || 1240;
      const h = parseInt(tpl.height, 10) || 1754;
      applyCanvasSize(w, h);
      cwInput.value = w;
      chInput.value = h;

      state.bgSrc = tpl.bgSrc || null;
      state.bgVisible = tpl.bgVisible !== false;
      state.bgOffsetX = tpl.bgOffsetX || 0;
      state.bgOffsetY = tpl.bgOffsetY || 0;
      cachedBgImage = null;
      if (state.bgSrc && state.bgVisible) {
        await setBackgroundOnCanvas(mainCanvas, state.bgSrc);
      } else {
        mainCanvas.setBackgroundImage(null);
        mainCanvas.renderAll();
      }

      // 自定义字体（v7）：先于图层重建注册，确保文字对象渲染时字体已可用
      if (Array.isArray(tpl.customFonts)) {
        for (const f of tpl.customFonts) {
          if (f && f.family) {
            await registerCustomFont(f.family, f.base64 || '', f.fileName || f.family);
          }
        }
      }

      // 清除主画布上原有的文字与形状
      const oldObjs = mainCanvas.getObjects().slice();
      oldObjs.forEach(o => mainCanvas.remove(o));
      state.textBoxes = [];
      state.shapes = [];

      const rawShapes = Array.isArray(tpl.shapes) ? tpl.shapes : [];
      const rawTexts = Array.isArray(tpl.textBoxes) ? tpl.textBoxes : [];
      const createdMap = {};

      for (const s of rawShapes) {
        const sCfg = { ...s };
        state.shapes.push(sCfg);
        const rect = createShape(sCfg, mainCanvas, false);
        createdMap[sCfg.id] = rect;
      }
      for (const t of rawTexts) {
        const tCfg = { ...t };
        state.textBoxes.push(tCfg);
        const tb = createTextbox(tCfg, mainCanvas, false);
        createdMap[tCfg.id] = tb;
      }

      // 还原堆叠顺序
      const order = Array.isArray(tpl.layerOrder) && tpl.layerOrder.length
        ? tpl.layerOrder
        : [...rawShapes.map(s => s.id), ...rawTexts.map(t => t.id)];

      for (const id of order) {
        if (createdMap[id]) mainCanvas.add(createdMap[id]);
      }
      for (const id in createdMap) {
        if (!mainCanvas.getObjects().includes(createdMap[id])) {
          mainCanvas.add(createdMap[id]);
        }
      }

      if (tpl.fileNameColumn) state.fileNameColumn = tpl.fileNameColumn;
      if (tpl.nameColumn) state.nameColumn = tpl.nameColumn;

      applyDisplayScale();
      mainCanvas.discardActiveObject();
      mainCanvas.renderAll();
      disablePanel();
      renderLayerPanel();
      buildColumnOptions();
      showToast('模板导入成功！', 'success');
    } catch (err) {
      showToast('导入模板失败：' + err.message, 'error');
    }
  }

  const exportTplBtn = document.getElementById('exportTplBtn');
  const importTplBtn = document.getElementById('importTplBtn');
  const templateInput = document.getElementById('templateInput');
  if (exportTplBtn) exportTplBtn.addEventListener('click', exportTemplate);
  if (importTplBtn && templateInput) {
    importTplBtn.addEventListener('click', () => templateInput.click());
    templateInput.addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (ev) => importTemplate(ev.target.result);
      reader.readAsText(file);
      e.target.value = '';
    });
  }

  // ---------------- 画布与表格区域拖拽上传 ----------------
  const canvasStage = document.getElementById('canvasStage');
  if (canvasStage) {
    canvasStage.addEventListener('dragover', (e) => { e.preventDefault(); canvasStage.classList.add('drag-over'); });
    canvasStage.addEventListener('dragleave', (e) => { e.preventDefault(); canvasStage.classList.remove('drag-over'); });
    canvasStage.addEventListener('drop', (e) => {
      e.preventDefault();
      canvasStage.classList.remove('drag-over');
      const files = e.dataTransfer && e.dataTransfer.files;
      if (!files || !files.length) return;
      const file = files[0];
      if (file.type && file.type.startsWith('image/')) {
        handleBgFile(file);
      } else if (/\.(json)$/i.test(file.name)) {
        const reader = new FileReader();
        reader.onload = (ev) => importTemplate(ev.target.result);
        reader.readAsText(file);
      } else if (/\.(ttf|otf|woff2?)$/i.test(file.name)) {
        handleFontFile(file); // 字体文件（v7）：拖入画布即注册
      } else {
        showToast('请拖入图片作为背景、.json 模板或字体文件（ttf/otf/woff/woff2）', 'warn');
      }
    });
  }

  const tableArea = document.querySelector('.table-area');
  if (tableArea) {
    tableArea.addEventListener('dragover', (e) => { e.preventDefault(); tableArea.classList.add('drag-over'); });
    tableArea.addEventListener('dragleave', (e) => { e.preventDefault(); tableArea.classList.remove('drag-over'); });
    tableArea.addEventListener('drop', (e) => {
      e.preventDefault();
      tableArea.classList.remove('drag-over');
      const files = e.dataTransfer && e.dataTransfer.files;
      if (!files || !files.length) return;
      const file = files[0];
      if (/\.(xlsx|xls|csv)$/i.test(file.name)) {
        handleTableFile(file);
      } else {
        showToast('请拖入 CSV 或 XLSX 表格文件', 'warn');
      }
    });
  }

  // ---------------- 列选项构建（姓名列 + 文件名列）----------------
  const fileNameColSel = document.getElementById('fileNameColSel');
  const bindSel = document.getElementById('bindSel');

  function buildColumnOptions() {
    const headers = state.tableData ? state.tableData.headers : [];

    // 文件名列：默认跟随姓名列；若之前未设定或已失效则重置为姓名列
    fileNameColSel.innerHTML = '';
    headers.forEach(h => {
      const o = document.createElement('option');
      o.value = h; o.textContent = h;
      fileNameColSel.appendChild(o);
    });
    if (!state.fileNameColumn || !headers.includes(state.fileNameColumn)) {
      state.fileNameColumn = state.nameColumn;
    }
    if (state.fileNameColumn) fileNameColSel.value = state.fileNameColumn;

    updateBindSelectOptions();
  }

  function updateBindSelectOptions() {
    bindSel.innerHTML = '';
    const none = document.createElement('option');
    none.value = ''; none.textContent = '无绑定（固定文字）';
    bindSel.appendChild(none);
    if (state.tableData) {
      state.tableData.headers.forEach(h => {
        const o = document.createElement('option');
        o.value = h; o.textContent = h;
        bindSel.appendChild(o);
      });
    }
  }

  fileNameColSel.addEventListener('change', () => {
    state.fileNameColumn = fileNameColSel.value;
  });

  // ---------------- 表格预览渲染 + 单条预览 ----------------
  function renderTablePreview() {
    const container = document.getElementById('tablePreview');
    if (!state.tableData) { container.innerHTML = '<p class="hint">尚未导入表格</p>'; return; }
    const { headers, rows } = state.tableData;
    let html = '<div class="table-scroll"><table class="data-table"><thead><tr>';
    html += '<th>#</th>';
    headers.forEach(h => html += '<th>' + escapeHtml(h) + '</th>');
    html += '</tr></thead><tbody>';
    const limit = Math.min(rows.length, 200);
    for (let i = 0; i < limit; i++) {
      const sel = (state.previewRow === i) ? ' class="preview-row"' : '';
      html += '<tr data-row="' + i + '"' + sel + '>';
      html += '<td>' + (i + 1) + '</td>';
      headers.forEach(h => html += '<td>' + escapeHtml(rows[i][h]) + '</td>');
      html += '</tr>';
    }
    html += '</tbody></table></div>';
    if (rows.length > limit) html += '<p class="hint">仅预览前 ' + limit + ' 行，批量生成将处理全部 ' + rows.length + ' 行</p>';
    container.innerHTML = html;
    container.querySelectorAll('tr[data-row]').forEach(tr => {
      tr.addEventListener('click', () => setPreviewRow(parseInt(tr.getAttribute('data-row'), 10)));
    });
  }

  function setPreviewRow(idx) {
    state.previewRow = idx;
    mainCanvas.discardActiveObject();
    mainCanvas.selection = false;     // 预览态：禁止选中/拖拽/缩放，避免污染模板
    mainCanvas.skipTargetFind = true;
    bgMoveMode = false;               // 退出背景移动态，避免与预览锁定冲突
    bgMoveBtn.classList.remove('active');
    disablePanel();
    setLayerPanelEnabled(false);       // 预览态下图层面板交互禁用
    refreshCanvasText();
    renderTablePreview();
    updatePreviewLabel();
    renderLayerPanel();
    document.getElementById('exitPreviewBtn').style.display = '';
  }

  function exitPreview() {
    state.previewRow = null;
    mainCanvas.selection = true;
    mainCanvas.skipTargetFind = false;
    bgMoveMode = false;
    bgMoveBtn.classList.remove('active');
    setLayerPanelEnabled(true);
    refreshCanvasText();
    renderTablePreview();
    updatePreviewLabel();
    renderLayerPanel();
    document.getElementById('exitPreviewBtn').style.display = 'none';
  }

  function updatePreviewLabel() {
    const label = document.getElementById('previewLabel');
    if (state.previewRow == null) {
      label.textContent = '未预览（编辑模板模式）';
    } else {
      const row = state.tableData.rows[state.previewRow];
      const name = state.nameColumn && row[state.nameColumn] != null ? row[state.nameColumn] : '(无姓名)';
      label.textContent = '正在预览第 ' + (state.previewRow + 1) + ' 行 · 姓名：' + name;
    }
  }

  document.getElementById('exitPreviewBtn').addEventListener('click', exitPreview);

  // ---------------- 图层面板 ----------------
  const layerPanel = document.getElementById('layerPanel');

  function setLayerPanelEnabled(enabled) {
    if (enabled) layerPanel.classList.remove('disabled');
    else layerPanel.classList.add('disabled');
  }

  function renderLayerPanel() {
    const list = document.getElementById('layerList');
    if (!list) return;
    list.innerHTML = '';

    // 背景行（始终最底，仅支持显隐，不可调序/删除）
    const bgRow = document.createElement('div');
    bgRow.className = 'layer-row' + (state.bgVisible ? '' : ' hidden-layer');
    bgRow.innerHTML = '<span class="layer-name">背景</span>' +
      '<span class="layer-actions"><button data-act="toggleBg" title="显示/隐藏背景">' +
      (state.bgVisible ? '显' : '隐') + '</button></span>';
    bgRow.querySelector('[data-act="toggleBg"]').addEventListener('click', (e) => {
      e.stopPropagation();
      toggleBgVisible();
    });
    list.appendChild(bgRow);

    // 形状 + 文字：按画布堆叠顺序（底→顶）列出，界面上「顶→底」显示
    const objs = mainCanvas.getObjects();
    const active = mainCanvas.getActiveObject();
    for (let i = objs.length - 1; i >= 0; i--) {
      const obj = objs[i];
      const cfg = findCfgByObj(obj);
      if (!cfg) continue;
      const isText = obj.layerType === 'text';
      const label = isText
        ? ('文字·' + (cfg.bindColumn ? String(cfg.bindColumn) : (cfg.text ? cfg.text.slice(0, 6) : '文字')))
        : ('形状·' + (cfg.rx === 0 ? '纯色块' : '圆角矩形'));
      const row = document.createElement('div');
      row.className = 'layer-row'
        + ((obj.visible === false) ? ' hidden-layer' : '')
        + (active === obj ? ' active' : '');
      row.innerHTML = '<span class="layer-name">' + escapeHtml(label) + '</span>'
        + '<span class="layer-actions">'
        + '<button data-act="vis" title="显示/隐藏">' + (obj.visible === false ? '隐' : '显') + '</button>'
        + '<button data-act="up" title="上移一层">↑</button>'
        + '<button data-act="down" title="下移一层">↓</button>'
        + '<button data-act="del" title="删除">✕</button>'
        + '</span>';
      row.addEventListener('click', () => selectLayer(obj));
      row.querySelector('[data-act="vis"]').addEventListener('click', (e) => { e.stopPropagation(); toggleLayerVisible(obj); });
      row.querySelector('[data-act="up"]').addEventListener('click', (e) => { e.stopPropagation(); moveLayer(obj, 'up'); });
      row.querySelector('[data-act="down"]').addEventListener('click', (e) => { e.stopPropagation(); moveLayer(obj, 'down'); });
      row.querySelector('[data-act="del"]').addEventListener('click', (e) => { e.stopPropagation(); deleteLayer(obj); });
      list.appendChild(row);
    }
  }

  function selectLayer(obj) {
    if (state.previewRow != null) return; // 预览态锁定
    mainCanvas.setActiveObject(obj);
    mainCanvas.renderAll();
    syncPanelFromActive();
    renderLayerPanel();
  }

  function toggleBgVisible() {
    if (state.previewRow != null) return;
    state.bgVisible = !state.bgVisible;
    if (state.bgVisible) {
      setBackgroundOnCanvas(mainCanvas, state.bgSrc);
    } else {
      mainCanvas.setBackgroundImage(null);
      mainCanvas.renderAll();
    }
    renderLayerPanel();
  }

  function toggleLayerVisible(obj) {
    if (state.previewRow != null) return;
    const cfg = findCfgByObj(obj);
    const newVis = (obj.visible === false); // 切换：当前隐藏则改为显示
    obj.visible = newVis;
    if (cfg) cfg.visible = newVis;
    mainCanvas.renderAll();
    renderLayerPanel();
  }

  function moveLayer(obj, dir) {
    if (state.previewRow != null) return;
    if (dir === 'up') mainCanvas.bringForward(obj);
    else mainCanvas.sendBackwards(obj);
    mainCanvas.renderAll();
    renderLayerPanel();
  }

  function deleteLayer(obj) {
    if (state.previewRow != null) return;
    if (obj.layerType === 'text') {
      state.textBoxes = state.textBoxes.filter(t => t.id !== obj.objId);
    } else if (obj.layerType === 'shape') {
      state.shapes = state.shapes.filter(s => s.id !== obj.objId);
    } else {
      return;
    }
    mainCanvas.remove(obj);
    mainCanvas.discardActiveObject();
    mainCanvas.renderAll();
    disablePanel();
    renderLayerPanel();
  }

  // ---------------- 属性面板 ----------------
  const panel = document.getElementById('panel');
  const textSection = document.getElementById('textSection');
  const shapeSection = document.getElementById('shapeSection');
  const textArea = document.getElementById('textArea');
  const fontFamilySel = document.getElementById('fontFamilySel');
  const fontSizeInput = document.getElementById('fontSizeInput');
  const colorInput = document.getElementById('colorInput');
  const boldBtn = document.getElementById('boldBtn');
  const italicBtn = document.getElementById('italicBtn');
  const underlineBtn = document.getElementById('underlineBtn');
  const strikethroughBtn = document.getElementById('strikethroughBtn');
  const alignSel = document.getElementById('alignSel');
  const lineHeightInput = document.getElementById('lineHeightInput');
  const opacityInput = document.getElementById('opacityInput');
  const opacityVal = document.getElementById('opacityVal');
  const shapeFillInput = document.getElementById('shapeFillInput');
  const shapeOpacityInput = document.getElementById('shapeOpacityInput');
  const shapeOpacityVal = document.getElementById('shapeOpacityVal');
  const shapeRxInput = document.getElementById('shapeRxInput');
  const shapeRyInput = document.getElementById('shapeRyInput');
  const shapeAngleInput = document.getElementById('shapeAngleInput');
  const strokeColorInput = document.getElementById('strokeColorInput');
  const strokeWidthInput = document.getElementById('strokeWidthInput');
  const shadowColorInput = document.getElementById('shadowColorInput');
  const shadowBlurInput = document.getElementById('shadowBlurInput');
  const shadowXInput = document.getElementById('shadowXInput');
  const shadowYInput = document.getElementById('shadowYInput');
  const glowBtn = document.getElementById('glowBtn');
  const bgMoveBtn = document.getElementById('bgMoveBtn');
  const bgXInput = document.getElementById('bgXInput');
  const bgYInput = document.getElementById('bgYInput');

  function enablePanel() { panel.classList.remove('disabled'); }
  function disablePanel() { panel.classList.add('disabled'); }
  function showTextSection() { textSection.style.display = ''; shapeSection.style.display = 'none'; }
  function showShapeSection() { textSection.style.display = 'none'; shapeSection.style.display = ''; }

  // 把活动对象的状态实时镜像回右侧属性面板（双向同步）
  // 仅当该控件未被聚焦时才回写，避免双向同步的回写打断用户正在输入的字符串
  // （例如 type=number 在「-」「1.」等中间态 .value 为空，回写会吞掉负号/小数点）
  function setIfNotFocused(el, v) { if (document.activeElement !== el) el.value = v; }

  function syncPanelFromActive() {
    if (state.previewRow != null) { disablePanel(); return; } // Bug B 双保险：预览态锁死属性面板
    const obj = mainCanvas.getActiveObject();
    if (!obj || !obj.layerType) { disablePanel(); return; }
    enablePanel();

    if (obj.layerType === 'text') {
      showTextSection();
      setIfNotFocused(fontFamilySel, obj.fontFamily);
      setIfNotFocused(fontSizeInput, obj.fontSize);
      setIfNotFocused(colorInput, normalizeColor(obj.fill));
      boldBtn.classList.toggle('active', obj.fontWeight === 'bold');
      italicBtn.classList.toggle('active', obj.fontStyle === 'italic');
      underlineBtn.classList.toggle('active', !!obj.underline);
      strikethroughBtn.classList.toggle('active', !!obj.linethrough);
      setIfNotFocused(alignSel, obj.textAlign);
      setIfNotFocused(lineHeightInput, obj.lineHeight);
      setIfNotFocused(opacityInput, obj.opacity);
      opacityVal.textContent = Math.round(obj.opacity * 100) + '%';
      setIfNotFocused(bindSel, obj.bindColumn || '');
      // 描边 / 阴影 / 发光（v7）：对象 -> 面板回显
      setIfNotFocused(strokeColorInput, normalizeColor(obj.stroke || '#000000'));
      setIfNotFocused(strokeWidthInput, obj.strokeWidth || 0);
      const sh = obj.shadow;
      setIfNotFocused(shadowColorInput, sh ? normalizeColor(sh.color) : '#000000');
      setIfNotFocused(shadowBlurInput, sh ? (sh.blur || 0) : 0);
      setIfNotFocused(shadowXInput, sh ? (sh.offsetX || 0) : 0);
      setIfNotFocused(shadowYInput, sh ? (sh.offsetY || 0) : 0);
      updateGlowBtnState(obj);
      const cfg = state.textBoxes.find(t => t.id === obj.objId);
      setIfNotFocused(textArea, cfg ? cfg.text : obj.text);
    } else if (obj.layerType === 'shape') {
      showShapeSection();
      setIfNotFocused(shapeFillInput, normalizeColor(obj.fill));
      setIfNotFocused(shapeOpacityInput, obj.opacity);
      shapeOpacityVal.textContent = Math.round(obj.opacity * 100) + '%';
      setIfNotFocused(shapeRxInput, obj.rx);
      setIfNotFocused(shapeRyInput, obj.ry);
      setIfNotFocused(shapeAngleInput, obj.angle);
    }
  }

  // 由面板控件改属性：按 obj.layerType 路由（文字/形状通用），改完写回 state
  function applyToActive(mutate) {
    const obj = mainCanvas.getActiveObject();
    if (!obj || !obj.layerType) return;
    mutate(obj);
    obj.setCoords(); // 改属性后刷新选择框包围盒，避免旋转/缩放后包围盒错位需再点一次
    mainCanvas.renderAll();
    syncActiveFromObj();
  }

  // 选择 / 修改事件
  function onSelectionChange() {
    syncPanelFromActive();
    renderLayerPanel(); // 高亮当前选中
  }
  function onSelectionClear() {
    disablePanel();
    renderLayerPanel();
  }
  mainCanvas.on('selection:created', onSelectionChange);
  mainCanvas.on('selection:updated', onSelectionChange);
  mainCanvas.on('selection:cleared', onSelectionClear);
  mainCanvas.on('object:modified', syncActiveFromObj);
  mainCanvas.on('object:scaling', syncActiveFromObj);
  mainCanvas.on('text:changed', syncActiveFromObj);
  mainCanvas.on('object:rotating', syncActiveFromObj); // 新增：旋转时同步
  mainCanvas.on('object:added', renderLayerPanel);     // 新增：图层增删后刷新面板
  mainCanvas.on('object:removed', renderLayerPanel);

  // ---------------- 背景图平移（选择裁剪区域）----------------
  let bgMoveMode = false;
  function updateBgSliders() {
    if (!state.bgSrc) return;
    const mx = state.bgMaxX || 0, my = state.bgMaxY || 0;
    bgXInput.min = -mx; bgXInput.max = mx; bgXInput.value = Math.round(state.bgOffsetX);
    bgYInput.min = -my; bgYInput.max = my; bgYInput.value = Math.round(state.bgOffsetY);
  }
  bgMoveBtn.addEventListener('click', () => {
    if (!state.bgSrc) { alert('请先导入背景图'); return; }
    if (state.previewRow != null) { alert('请先退出预览再调整背景'); return; }
    bgMoveMode = !bgMoveMode;
    bgMoveBtn.classList.toggle('active', bgMoveMode);
    // 移动背景时锁定对象选择与框选，点击空白处即平移背景
    mainCanvas.skipTargetFind = bgMoveMode;
    mainCanvas.selection = !bgMoveMode;
    if (!bgMoveMode) mainCanvas.discardActiveObject();
  });
  let isPanning = false, panLastX = 0, panLastY = 0;
  mainCanvas.on('mouse:down', (e) => {
    if (!bgMoveMode || !state.bgSrc || state.previewRow != null) return;
    isPanning = true;
    const p = mainCanvas.getPointer(e.e);
    panLastX = p.x; panLastY = p.y;
  });
  mainCanvas.on('mouse:move', (e) => {
    if (!bgMoveMode || !isPanning || !state.bgSrc || !cachedBgImage) return;
    const p = mainCanvas.getPointer(e.e);
    state.bgOffsetX += (p.x - panLastX);
    state.bgOffsetY += (p.y - panLastY);
    panLastX = p.x; panLastY = p.y;
    applyBgOffset(mainCanvas, cachedBgImage);
  });
  mainCanvas.on('mouse:up', () => { isPanning = false; });
  bgXInput.addEventListener('input', () => {
    if (!state.bgSrc || !cachedBgImage) return;
    state.bgOffsetX = parseFloat(bgXInput.value) || 0;
    applyBgOffset(mainCanvas, cachedBgImage);
  });
  bgYInput.addEventListener('input', () => {
    if (!state.bgSrc || !cachedBgImage) return;
    state.bgOffsetY = parseFloat(bgYInput.value) || 0;
    applyBgOffset(mainCanvas, cachedBgImage);
  });

  // 各文字控件
  // 一律用 obj.set(...) 设置属性：fabric 的 set 会标记对象 dirty 并刷新其渲染缓存，
  // 否则直接赋值（o.fill=…）不会失效缓存，导致「改了颜色/字号但画布不重绘」，
  // 必须等别处（如编辑文字走 set）才把新样式带出来。
  fontFamilySel.addEventListener('change', () => applyToActive(o => { o.set('fontFamily', fontFamilySel.value); }));
  fontSizeInput.addEventListener('input', () => applyToActive(o => { o.set('fontSize', parseFloat(fontSizeInput.value) || 56); }));
  colorInput.addEventListener('input', () => applyToActive(o => { o.set('fill', colorInput.value); }));
  // 选色 reliably 提交：色板关闭（change）时也写回画布
  colorInput.addEventListener('change', () => applyToActive(o => { o.set('fill', colorInput.value); }));
  alignSel.addEventListener('change', () => applyToActive(o => { o.set('textAlign', alignSel.value); }));
  lineHeightInput.addEventListener('input', () => applyToActive(o => { o.set('lineHeight', parseFloat(lineHeightInput.value) || 1.2); }));
  opacityInput.addEventListener('input', () => {
    opacityVal.textContent = Math.round(parseFloat(opacityInput.value) * 100) + '%';
    applyToActive(o => { o.set('opacity', parseFloat(opacityInput.value)); });
  });
  boldBtn.addEventListener('click', () => {
    const obj = mainCanvas.getActiveObject();
    if (!obj || !obj.layerType) return;
    obj.set('fontWeight', (obj.fontWeight === 'bold') ? 'normal' : 'bold');
    boldBtn.classList.toggle('active', obj.fontWeight === 'bold');
    mainCanvas.renderAll();
    syncActiveFromObj();
  });
  italicBtn.addEventListener('click', () => {
    const obj = mainCanvas.getActiveObject();
    if (!obj || !obj.layerType) return;
    obj.set('fontStyle', (obj.fontStyle === 'italic') ? 'normal' : 'italic');
    italicBtn.classList.toggle('active', obj.fontStyle === 'italic');
    mainCanvas.renderAll();
    syncActiveFromObj();
  });
  underlineBtn.addEventListener('click', () => {
    const obj = mainCanvas.getActiveObject();
    if (!obj || !obj.layerType) return;
    obj.set('underline', !obj.underline);
    underlineBtn.classList.toggle('active', obj.underline);
    mainCanvas.renderAll();
    syncActiveFromObj();
  });
  strikethroughBtn.addEventListener('click', () => {
    const obj = mainCanvas.getActiveObject();
    if (!obj || !obj.layerType) return;
    obj.set('linethrough', !obj.linethrough);
    strikethroughBtn.classList.toggle('active', obj.linethrough);
    mainCanvas.renderAll();
    syncActiveFromObj();
  });

  // ---------------- 描边 / 阴影 / 发光（v7）----------------
  // 判定「发光态」：有阴影、模糊 > 0 且零偏移（光晕向外扩散，无方向性）
  function isGlowShadow(s) {
    return !!(s && (s.blur || 0) > 0 && !(s.offsetX || 0) && !(s.offsetY || 0));
  }
  function updateGlowBtnState(obj) {
    glowBtn.classList.toggle('active', isGlowShadow(obj && obj.shadow));
  }

  // 描边：面板 -> 画布（粗细为 0 视为关闭描边）
  function applyStrokeFromPanel() {
    const color = strokeColorInput.value;
    const w = parseFloat(strokeWidthInput.value) || 0;
    return (o) => {
      if (w > 0) { o.set('stroke', color); o.set('strokeWidth', w); }
      else { o.set('stroke', null); o.set('strokeWidth', 0); }
    };
  }
  function onStrokeControlChange() {
    const obj = mainCanvas.getActiveObject();
    if (!obj || obj.layerType !== 'text') return;
    applyToActive(applyStrokeFromPanel());
  }
  strokeColorInput.addEventListener('input', onStrokeControlChange);
  strokeColorInput.addEventListener('change', onStrokeControlChange);
  strokeWidthInput.addEventListener('input', onStrokeControlChange);

  // 阴影：面板 -> 画布（模糊与偏移全为 0 视为关闭阴影）
  function applyShadowFromPanel() {
    const color = shadowColorInput.value;
    const blur = parseFloat(shadowBlurInput.value) || 0;
    const ox = parseFloat(shadowXInput.value) || 0;
    const oy = parseFloat(shadowYInput.value) || 0;
    return (o) => {
      if (blur > 0 || ox !== 0 || oy !== 0) {
        o.set('shadow', makeShadow({ color: color, blur: blur, offsetX: ox, offsetY: oy }));
      } else {
        o.set('shadow', null);
      }
      updateGlowBtnState(o);
    };
  }
  function onShadowControlChange() {
    const obj = mainCanvas.getActiveObject();
    if (!obj || obj.layerType !== 'text') return;
    applyToActive(applyShadowFromPanel());
  }
  [shadowColorInput, shadowBlurInput, shadowXInput, shadowYInput].forEach(el => {
    el.addEventListener('input', onShadowControlChange);
  });
  shadowColorInput.addEventListener('change', onShadowControlChange);

  // 一键发光：以文字自身颜色为光晕（模糊 30、零偏移）向外扩散；再次点击关闭
  glowBtn.addEventListener('click', () => {
    const obj = mainCanvas.getActiveObject();
    if (!obj || obj.layerType !== 'text') return;
    if (isGlowShadow(obj.shadow)) {
      obj.set('shadow', null);
      shadowBlurInput.value = 0;
      shadowXInput.value = 0;
      shadowYInput.value = 0;
    } else {
      const color = normalizeColor(obj.fill);
      obj.set('shadow', makeShadow({ color: color, blur: 30, offsetX: 0, offsetY: 0 }));
      shadowColorInput.value = color;
      shadowBlurInput.value = 30;
      shadowXInput.value = 0;
      shadowYInput.value = 0;
    }
    obj.setCoords();
    mainCanvas.renderAll();
    updateGlowBtnState(obj);
    syncActiveFromObj();
  });
  bindSel.addEventListener('change', () => {
    applyToActive(o => {
      o.bindColumn = bindSel.value || null;
      const cfg = state.textBoxes.find(t => t.id === o.objId);
      if (cfg) cfg.bindColumn = o.bindColumn;
    });
    refreshCanvasText(); // 预览态下立即更新显示
    renderLayerPanel(); // 图层名取自 bindColumn，需同步刷新
  });
  textArea.addEventListener('input', () => {
    const obj = mainCanvas.getActiveObject();
    const cfg = obj && state.textBoxes.find(t => t.id === obj.objId);
    if (!cfg) return;
    cfg.text = textArea.value;
    if (state.previewRow == null) {
      // 编辑模板文字时，把 cfg 中保存的全部样式回灌到对象，
      // 避免编辑文字后颜色/粗斜体/下划线/删除线等被清空（修正 3）
      obj.set('text', textArea.value);
      if (obj) {
        obj.set({
          fill: cfg.fill,
          fontWeight: cfg.fontWeight,
          fontStyle: cfg.fontStyle,
          underline: cfg.underline,
          linethrough: cfg.linethrough,
          fontFamily: cfg.fontFamily,
          fontSize: cfg.fontSize,
          textAlign: cfg.textAlign,
          lineHeight: cfg.lineHeight,
          opacity: cfg.opacity
        });
        // 描边 / 阴影同样回灌，避免编辑文字后丢失（v7）
        if (cfg.stroke && cfg.strokeWidth > 0) {
          obj.set({ stroke: cfg.stroke, strokeWidth: cfg.strokeWidth });
        }
        if (cfg.shadow) {
          obj.set('shadow', makeShadow(cfg.shadow));
        }
      }
      mainCanvas.renderAll();
    }
    renderLayerPanel(); // 图层名取自 cfg.text，需同步刷新
  });

  // 各形状控件
  shapeFillInput.addEventListener('input', () => applyToActive(o => { o.set('fill', shapeFillInput.value); }));
  shapeOpacityInput.addEventListener('input', () => {
    shapeOpacityVal.textContent = Math.round(parseFloat(shapeOpacityInput.value) * 100) + '%';
    applyToActive(o => { o.set('opacity', parseFloat(shapeOpacityInput.value)); });
  });
  shapeRxInput.addEventListener('input', () => applyToActive(o => { o.set('rx', parseFloat(shapeRxInput.value) || 0); }));
  shapeRyInput.addEventListener('input', () => applyToActive(o => { o.set('ry', parseFloat(shapeRyInput.value) || 0); }));
  shapeAngleInput.addEventListener('input', () => applyToActive(o => { o.set('angle', parseFloat(shapeAngleInput.value) || 0); }));

  document.getElementById('addTextBtn').addEventListener('click', addTextbox);
  document.getElementById('addRectBtn').addEventListener('click', () => addShape('rect'));
  document.getElementById('addBlockBtn').addEventListener('click', () => addShape('block'));
  document.getElementById('deleteTextBtn').addEventListener('click', deleteSelected);

  // ---------------- 画布尺寸控件 ----------------
  const presetSel = document.getElementById('presetSel');
  const cwInput = document.getElementById('cwInput');
  const chInput = document.getElementById('chInput');
  presetSel.addEventListener('change', () => {
    const p = SIZE_PRESETS[presetSel.value];
    if (p) { cwInput.value = p[0]; chInput.value = p[1]; }
  });
  document.getElementById('applySizeBtn').addEventListener('click', () => {
    const w = parseInt(cwInput.value, 10) || 1240;
    const h = parseInt(chInput.value, 10) || 1754;
    applyCanvasSize(w, h);
  });

  // ---------------- 导出格式与下载 ----------------
  const exportFormatSel = document.getElementById('exportFormatSel');
  function getExportOptions() {
    const isJpeg = exportFormatSel && exportFormatSel.value === 'jpeg';
    return {
      format: isJpeg ? 'jpeg' : 'png',
      ext: isJpeg ? 'jpg' : 'png',
      toDataUrlOpts: isJpeg
        ? { format: 'jpeg', quality: 0.92, multiplier: 2 }
        : { format: 'png', multiplier: 2 }
    };
  }

  // ---------------- 下载当前单张 ----------------
  document.getElementById('downloadSingleBtn').addEventListener('click', () => {
    if (mainCanvas.getObjects().length === 0 && !state.bgSrc) {
      showToast('画布为空，请先添加背景或文字', 'warn');
      return;
    }
    const { ext, toDataUrlOpts } = getExportOptions();
    const dataUrl = mainCanvas.toDataURL(toDataUrlOpts);
    let name = 'invitation';
    // 预览态下用文件名列（默认姓名列）的值命名，空值回退行号
    if (state.previewRow != null && state.tableData && state.fileNameColumn) {
      const v = state.tableData.rows[state.previewRow][state.fileNameColumn];
      if (v != null && v !== '') name = safeFileName(String(v));
      else name = 'row_' + (state.previewRow + 1);
    }
    triggerDownload(dataUrlToBlob(dataUrl), name + '.' + ext);
  });

  function dataUrlToBlob(dataUrl) {
    const [head, b64] = dataUrl.split(',');
    const mime = (head.match(/:(.*?);/) || [, 'image/png'])[1];
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: mime });
  }

  // ---------------- 批量生成（离屏渲染）----------------
  const batchBtn = document.getElementById('batchBtn');
  async function batchGenerate() {
    if (!state.tableData || state.tableData.rows.length === 0) {
      showToast('请先导入包含数据的表格', 'warn');
      return;
    }
    const total = state.tableData.rows.length;
    batchBtn.disabled = true;
    batchBtn.textContent = '生成中… (0/' + total + ')';

    const zip = new JSZip();
    offCanvas.setDimensions({ width: state.width, height: state.height });
    const { ext, toDataUrlOpts } = getExportOptions();

    try {
      // 离屏导出使用独立的背景图实例，避免与主画布共用同一个 fabric.Image（会互相覆盖 img.canvas 导致重绘错乱）—— Bug C
      let offBgImage = null;
      if (state.bgSrc) offBgImage = await loadFabricImage(state.bgSrc); // 已位于 try 内，异常走统一 alert 分支
      const used = new Set(); // 文件名去重，避免同名覆盖导致静默丢文件
      for (let i = 0; i < total; i++) {
        const row = state.tableData.rows[i];
        offCanvas.clear();
        offCanvas.backgroundColor = '#ffffff';
        // 背景（受 bgVisible 控制），始终最底
        if (state.bgVisible && state.bgSrc) {
          await setBackgroundOnCanvas(offCanvas, state.bgSrc, offBgImage);
        } else {
          offCanvas.setBackgroundImage(null);
        }
        // 遍历主画布 getObjects()（底→顶）顺序，按 layerType+objId 取配置重建，天然保留任意 z-order
        const objs = mainCanvas.getObjects();
        for (const obj of objs) {
          const cfg = findCfgByObj(obj);
          if (!cfg || cfg.visible === false) continue;
          if (obj.layerType === 'text') {
            let display = cfg.text;
            if (cfg.bindColumn && row[cfg.bindColumn] != null && row[cfg.bindColumn] !== '') {
              display = String(row[cfg.bindColumn]);
            }
            const tb = createTextbox({ ...cfg, text: display }, offCanvas, true);
            offCanvas.add(tb);
          } else if (obj.layerType === 'shape') {
            const rect = createShape(cfg, offCanvas, true);
            offCanvas.add(rect);
          }
        }
        offCanvas.renderAll();
        const dataUrl = offCanvas.toDataURL(toDataUrlOpts);
        const base64 = dataUrl.split(',')[1];
        // 文件名使用指定列（默认姓名列）的值，空值回退 row_行号
        const v = (state.fileNameColumn && row[state.fileNameColumn] != null && row[state.fileNameColumn] !== '')
          ? String(row[state.fileNameColumn])
          : ('row_' + (i + 1));
        // 同名去重：出现重复时追加 _2 / _3 …，确保每个文件都被保留
        let baseName = safeFileName(v), fileName = baseName, k = 2;
        while (used.has(fileName)) fileName = baseName + '_' + (k++);
        used.add(fileName);
        zip.file(fileName + '.' + ext, base64, { base64: true });
        batchBtn.textContent = '生成中… (' + (i + 1) + '/' + total + ')';
      }
      const blob = await zip.generateAsync({ type: 'blob' });
      triggerDownload(blob, 'invitations.zip');
      showToast('已生成 ' + total + ' 张邀请函，开始下载 invitations.zip', 'success');
    } catch (err) {
      showToast('批量生成出错：' + err.message, 'error');
    } finally {
      batchBtn.disabled = false;
      batchBtn.textContent = '批量生成 ZIP';
    }
  }
  batchBtn.addEventListener('click', batchGenerate);

  // ---------------- 键盘快捷操作（微调 / 删除）----------------
  function handleKeyDown(e) {
    const el = (typeof document !== 'undefined') && document.activeElement;
    if (el) {
      const tag = (el.tagName || '').toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable) return;
      if (el.id === 'textArea' || el.id === 'quickNamesInput') return;
    }
    if (state.previewRow != null) return;
    const active = mainCanvas.getActiveObject();
    if (!active) return;
    if (active.isEditing) return;

    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (typeof e.preventDefault === 'function') e.preventDefault();
      deleteSelected();
      return;
    }

    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
      if (typeof e.preventDefault === 'function') e.preventDefault();
      const step = e.shiftKey ? 10 : 1;
      if (e.key === 'ArrowUp') active.set('top', active.top - step);
      if (e.key === 'ArrowDown') active.set('top', active.top + step);
      if (e.key === 'ArrowLeft') active.set('left', active.left - step);
      if (e.key === 'ArrowRight') active.set('left', active.left + step);
      active.setCoords();
      mainCanvas.renderAll();
      syncActiveFromObj();
    }
  }
  if (typeof window !== 'undefined' && window.addEventListener) {
    window.addEventListener('keydown', handleKeyDown);
  }

  // ---------------- 初始渲染 ----------------
  applyDisplayScale();
  setLayerPanelEnabled(true);
  renderLayerPanel();
  if (window.fabric) {
    // 确保 CDN 已加载
  }
  