/* 需求2：画布 <-> 属性面板 双向同步 */
'use strict';
const { loadApp } = require('./harness');
const { it, describe, assert } = require('./tt');

module.exports = function run() {
describe('需求2 双向同步（画布 <-> 属性面板）', () => {

  it('R2.1 事件已注册：selection:created/updated/cleared + modified/scaling/text:changed/rotating', () => {
    const app = loadApp();
    const ev = app.mainCanvas._events;
    ['selection:created', 'selection:updated', 'selection:cleared',
     'object:modified', 'object:scaling', 'text:changed', 'object:rotating',
     'object:added', 'object:removed'].forEach(t => {
      assert.ok(ev[t] && ev[t].length > 0, '未注册事件 ' + t);
    });
  });

  it('R2.2 选中文字 -> 面板回显字号/颜色/字体/对齐/行距/透明度/内容', () => {
    const app = loadApp();
    app.addTextbox();
    const obj = app.mainCanvas.getActiveObject();
    obj.set({ fontSize: 88, fill: '#ff0000', textAlign: 'right', lineHeight: 2, opacity: 0.5 });
    obj.text = '张三';
    app.state.textBoxes[0].text = '张三';
    app.syncPanelFromActive();
    assert.equal(app.fontSizeInput.value, 88);
    assert.equal(app.colorInput.value, '#ff0000');
    assert.equal(app.alignSel.value, 'right');
    assert.equal(app.lineHeightInput.value, 2);
    assert.equal(app.opacityInput.value, 0.5);
    assert.equal(app.textArea.value, '张三');
  });

  it('R2.3 [关键] 画布上改文字内容（text:changed）-> state 与面板同时回显', () => {
    const app = loadApp();
    app.addTextbox();
    const obj = app.mainCanvas.getActiveObject();
    obj.text = '李四改过的字';              // 模拟画布内联编辑
    app.mainCanvas.fire('text:changed', { target: obj });
    assert.equal(app.state.textBoxes[0].text, '李四改过的字', 'state 未同步');
    assert.equal(app.textArea.value, '李四改过的字', '面板未实时回显');
  });

  it('R2.4 [关键] 画布上缩放（object:scaling）-> 保留 scaleX/scaleY 写回 state', () => {
    const app = loadApp();
    app.addTextbox();
    const obj = app.mainCanvas.getActiveObject();
    obj.scaleX = 1.8; obj.scaleY = 1.8; obj.left = 300; obj.top = 400;
    app.mainCanvas.fire('object:scaling', { target: obj });
    const cfg = app.state.textBoxes[0];
    assert.equal(cfg.scaleX, 1.8);
    assert.equal(cfg.scaleY, 1.8);
    assert.equal(cfg.left, 300);
    assert.equal(cfg.top, 400);
  });

  it('R2.5 [关键] 画布上旋转形状（object:rotating）-> state + 面板角度回显', () => {
    const app = loadApp();
    app.addShape('rect');
    const obj = app.mainCanvas.getActiveObject();
    obj.angle = 45;
    app.mainCanvas.fire('object:rotating', { target: obj });
    assert.equal(app.state.shapes[0].angle, 45, 'state.angle 未同步');
    assert.equal(app.shapeAngleInput.value, 45, '面板角度未回显');
  });

  it('R2.6 [关键] 画布上改形状 fill/opacity/rx -> 面板全部回显', () => {
    const app = loadApp();
    app.addShape('rect');
    const obj = app.mainCanvas.getActiveObject();
    obj.set({ fill: '#00ff00', opacity: 0.6, rx: 40, ry: 12 });
    app.mainCanvas.fire('object:modified', { target: obj });
    assert.equal(app.shapeFillInput.value, '#00ff00');
    assert.equal(app.shapeOpacityInput.value, 0.6);
    assert.equal(app.__doc.getElementById('shapeOpacityVal').textContent, '60%');
    assert.equal(app.shapeRxInput.value, 40);
    assert.equal(app.shapeRyInput.value, 12);
  });

  it('R2.7 applyToActive 按 layerType 路由：文字段/形状段互斥切换', () => {
    const app = loadApp();
    app.addTextbox();
    app.syncPanelFromActive();
    assert.equal(app.__doc.getElementById('textSection').style.display, '');
    assert.equal(app.__doc.getElementById('shapeSection').style.display, 'none');
    app.addShape('rect');
    app.syncPanelFromActive();
    assert.equal(app.__doc.getElementById('textSection').style.display, 'none');
    assert.equal(app.__doc.getElementById('shapeSection').style.display, '');
  });

  it('R2.8 无死循环：面板改属性 -> applyToActive -> syncActiveFromObj -> syncPanelFromActive 收敛', () => {
    const app = loadApp();
    app.addShape('rect');
    let calls = 0;
    const orig = app.mainCanvas.renderAll;
    app.mainCanvas.renderAll = function () { calls++; if (calls > 200) throw new Error('疑似死循环: renderAll 调用超 200 次'); return orig.call(this); };
    assert.noThrow(() => {
      app.shapeRxInput.value = '12';
      app.shapeRxInput.dispatch('input');
    }, '同步链路应收敛');
    assert.ok(calls < 10, 'renderAll 调用次数应很小，实际 ' + calls);
    assert.equal(app.state.shapes[0].rx, 12);
  });

  it('R2.9 面板改色 -> 画布对象与 state 同时更新（面板 -> 画布方向）', () => {
    const app = loadApp();
    app.addTextbox();
    app.colorInput.value = '#123456';
    app.colorInput.dispatch('input');
    assert.equal(app.mainCanvas.getActiveObject().fill, '#123456');
    assert.equal(app.state.textBoxes[0].fill, '#123456');
  });

  it('R2.10 selection:cleared -> 面板禁用', () => {
    const app = loadApp();
    app.addTextbox();
    assert.equal(app.panel.classList.contains('disabled'), false);
    app.mainCanvas.discardActiveObject();
    assert.equal(app.panel.classList.contains('disabled'), true, 'selection:cleared 后面板应禁用');
  });

  it('R2.11 [BUG 探测] 面板数字输入过程中被 syncPanelFromActive 回写，负角度无法输入', () => {
    const app = loadApp();
    app.addShape('rect');
    // 模拟用户在角度框聚焦后键入 "-30"（真实浏览器中输入框保持聚焦，setIfNotFocused 应跳过）
    app.shapeAngleInput.focus();
    app.shapeAngleInput.value = '-';
    app.shapeAngleInput.dispatch('input');
    const afterMinus = app.shapeAngleInput.value;        // 聚焦中应保留 "-"
    assert.equal(afterMinus, '-', '聚焦中键入"-"不应被回写，实际 ' + JSON.stringify(afterMinus));
    app.shapeAngleInput.value = String(afterMinus) + '3';
    app.shapeAngleInput.dispatch('input');
    const afterThree = app.shapeAngleInput.value;
    app.shapeAngleInput.value = String(afterThree) + '0';
    app.shapeAngleInput.dispatch('input');
    const final = parseFloat(app.shapeAngleInput.value);
    assert.equal(final, -30,
      '键入 "-30" 后角度应为 -30，实际为 ' + final +
      '（若仍失败，说明 syncPanelFromActive 仍在 input 事件中把聚焦中的输入框覆盖）');
    app.shapeAngleInput.blur();
  });

  it('R2.12 [BUG 探测] 行距框输入小数被打断（"1." -> 回写 "1"，无法输入 1.5）', () => {
    const app = loadApp();
    app.addTextbox();
    app.lineHeightInput.focus();
    app.lineHeightInput.value = '1.';
    app.lineHeightInput.dispatch('input');
    assert.equal(app.lineHeightInput.value, '1.',
      '输入中的 "1." 不应被回写覆盖，实际被改为 ' + JSON.stringify(app.lineHeightInput.value) +
      '（导致无法继续键入小数位）');
    // 再补 "5" 验证能合成 1.5
    app.lineHeightInput.value = '1.5';
    app.lineHeightInput.dispatch('input');
    assert.equal(app.state.textBoxes[0].lineHeight, 1.5, '小数 1.5 未写入 lineHeight');
    app.lineHeightInput.blur();
  });

  it('R2.13 [BUG 探测] 字号框清空重输：空值被立刻回写为 56，无法整体重填', () => {
    const app = loadApp();
    app.addTextbox();
    app.fontSizeInput.focus();
    app.fontSizeInput.value = '';
    app.fontSizeInput.dispatch('input');
    assert.equal(app.fontSizeInput.value, '',
      '清空字号框后不应被回写，实际为 ' + JSON.stringify(app.fontSizeInput.value));
    app.state.textBoxes[0].fontSize = 56; // 清空态下保留原值不崩
    app.fontSizeInput.blur();
  });

});
};
