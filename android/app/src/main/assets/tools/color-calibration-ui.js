"use strict";
/* Two frozen PNGs, explicit coordinate sampling, and an atomic color-slot update. No device requests. */
(function () {
  const MAX_PIXELS = 16000000, MAX_BYTES = 8 * 1024 * 1024;
  function mount(host) {
    const overlay = document.createElement("div");
    overlay.className = "calibration-backdrop"; overlay.hidden = true;
    overlay.innerHTML = '<section class="calibration-panel" role="dialog" aria-modal="true" aria-labelledby="calibration-title" tabindex="-1">' +
      '<header><h2 id="calibration-title">跨截图偏色校准</h2><button type="button" data-a="close">关闭</button></header>' +
      '<p>按当前找色槽位或比色当前组的原坐标，对比两张冻结图片。预览和本地PNG读取不上传、不运行识别。请确认两图内容对齐；本工具不自动缩放或旋转。</p>' +
      '<p class="calibration-context" data-part="context"></p><div class="calibration-sources"></div>' +
      '<div class="calibration-controls"><label>每通道余量 <input type="number" min="0" max="64" step="1" value="0" data-part="margin"></label>' +
      '<button type="button" data-a="preview">计算预览</button><button type="button" data-a="apply" disabled>应用所选颜色与偏色</button>' +
      '<button type="button" data-a="undo" disabled>撤销上次校准</button></div>' +
      '<p data-part="status" role="status"></p><p data-part="error" class="calibration-error" role="alert" hidden></p>' +
      '<p>建议偏色 = 两图逐通道绝对差 + 余量，封顶255。应用会把基色换成基准图颜色，并替换旧偏色，可能缩小或扩大旧容差。#000000表示精确匹配；旧值为空时使用全局相似度。</p>' +
      '<div data-part="rows" class="calibration-rows"></div></section>';
    document.body.appendChild(overlay);
    const q = s => overlay.querySelector(s), panel = q(".calibration-panel");
    const sides = ["reference", "comparison"].map((id, i) => {
      const node = document.createElement("section"); node.className = "calibration-source";
      node.innerHTML = '<h3>' + (i ? "对照图" : "基准图") + '</h3><label>已打开截图 <select data-part="tab"><option value="">选择截图或本地PNG</option></select></label>' +
        '<label class="calibration-file">读取本地PNG <input type="file" accept="image/png,.png"></label><p data-part="name">尚未选择图片</p>' +
        '<canvas width="1" height="1" aria-label="' + (i ? "对照图采样坐标" : "基准图采样坐标") + '" hidden></canvas>';
      q(".calibration-sources").appendChild(node);
      return { id, node, px: null, label: "", source: null, generation: 0, pending: false };
    });
    let active = false, applying = false, previousFocus, plugin, tab, reading, result = null, undo = null, previewVersion = 0;
    const background = [];
    const error = value => { q('[data-part="error"]').textContent = value?.message || String(value || ""); q('[data-part="error"]').hidden = !value; };
    const status = value => { q('[data-part="status"]').textContent = value; };
    const current = () => host.plugin === plugin && host.tab === tab && plugin?.calibrationState().signature === reading?.signature;
    const undoCurrent = () => undo && host.plugin === undo.plugin && (host.tab?.key ?? null) === undo.tabKey && undo.plugin.calibrationState().signature === undo.signature;
    const pending = () => sides.some(side => side.pending);
    const buttons = () => {
      q('[data-a="preview"]').disabled = applying || pending();
      q('[data-a="apply"]').disabled = applying || pending() || !result || !q('[data-part="rows"] input:checked');
      q('[data-a="undo"]').disabled = applying || pending() || !undoCurrent();
    };
    const invalidate = () => { ++previewVersion; result = null; q('[data-part="rows"]').replaceChildren(); status(""); error(null); buttons(); };
    const draw = side => {
      const canvas = side.node.querySelector("canvas"); canvas.hidden = !side.px;
      side.node.querySelector('[data-part="name"]').textContent = side.px ? side.label + " · " + side.px.width + "×" + side.px.height : "尚未选择图片";
      if (!side.px) return;
      const scale = Math.min(1, 420 / side.px.width, 240 / side.px.height);
      canvas.width = Math.max(1, Math.round(side.px.width * scale)); canvas.height = Math.max(1, Math.round(side.px.height * scale));
      const ctx = canvas.getContext("2d"); ctx.drawImage(side.px.canvas, 0, 0, canvas.width, canvas.height);
      reading?.slots.forEach((point, index) => {
        if (!point || point.x < 0 || point.y < 0 || point.x >= side.px.width || point.y >= side.px.height) return;
        const x = point.x * scale, y = point.y * scale;
        ctx.strokeStyle = "#fff"; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(x, y, 5, 0, Math.PI * 2); ctx.stroke();
        ctx.strokeStyle = "#e5484d"; ctx.lineWidth = 1.5; ctx.stroke(); ctx.font = "bold 12px sans-serif";
        ctx.strokeStyle = "#000"; ctx.lineWidth = 3; ctx.strokeText(String(index + 1), x + 7, y + 4); ctx.fillStyle = "#fff"; ctx.fillText(String(index + 1), x + 7, y + 4);
      });
    };
    const close = () => {
      if (applying) return;
      active = false; overlay.hidden = true; result = null; q('[data-part="rows"]').replaceChildren();
      for (const side of sides) { ++side.generation; side.pending = false; side.px = null; side.source = null; side.node.querySelector("canvas").width = 1; }
      for (const [node, wasInert] of background.splice(0)) node.inert = wasInert;
      previousFocus?.focus();
      tab = null; plugin = null; reading = null; previousFocus = null;
    };
    const localPNG = async file => {
      if (file.size > MAX_BYTES) throw new Error("本地PNG超过8 MiB，请先裁小图片");
      const bytes = new Uint8Array(await file.slice(0, 33).arrayBuffer());
      if (bytes.length < 33 || [137,80,78,71,13,10,26,10].some((v,i) => bytes[i] !== v) || String.fromCharCode(...bytes.slice(12,16)) !== "IHDR") throw new Error("请选择完整PNG图片，其他格式请先转换");
      const view = new DataView(bytes.buffer), width = view.getUint32(16), height = view.getUint32(20);
      if (!width || !height || width * height > MAX_PIXELS) throw new Error("PNG尺寸超过1600万像素或无效，请先裁小图片");
      const url = URL.createObjectURL(file);
      try {
        const px = await XS.loadPixels(url);
        if (px.width !== width || px.height !== height) throw new Error("PNG解码尺寸与文件声明不一致");
        return px;
      } finally { URL.revokeObjectURL(url); }
    };
    for (const side of sides) {
      const select = side.node.querySelector("select"), input = side.node.querySelector('input[type="file"]');
      select.onchange = () => {
        ++side.generation; side.pending = false;
        const selected = host.tabs.find(t => String(t.key) === select.value);
        side.px = selected?.px || null; side.source = selected || null; side.label = selected?.name || "";
        invalidate(); draw(side);
      };
      input.onchange = async () => {
        const file = input.files?.[0]; input.value = ""; if (!file) return;
        const generation = ++side.generation; side.pending = true; invalidate(); status("正在读取本地PNG，可关闭取消等待…");
        try {
          const px = await localPNG(file);
          if (!active || generation !== side.generation) return;
          side.px = px; side.source = null; side.label = file.name;
          select.value = ""; draw(side); status("PNG已在本地读取，尚未应用或上传。");
        } catch (e) { if (active && generation === side.generation) { error(e); status(""); } }
        finally { if (active && generation === side.generation) { side.pending = false; buttons(); } }
      };
    }
    q('[data-part="margin"]').oninput = invalidate;
    q('[data-a="close"]').onclick = close;
    q('[data-a="preview"]').onclick = () => {
      invalidate();
      try {
        if (!current()) throw new Error("工作台配置已变化，请关闭后重新打开校准，使用当前槽位");
        if (sides.some(side => !side.px)) throw new Error("请分别选择基准图和对照图，或读取两张本地PNG");
        if (sides.some(side => side.source && !host.tabs.includes(side.source))) throw new Error("来源截图已关闭，请重新选择图片");
        const images = sides.map(side => {
          const px = side.px;
          if (!Number.isInteger(px.width) || !Number.isInteger(px.height) || px.width * px.height > MAX_PIXELS) throw new Error("图片超过1600万像素，请先裁小图片");
          if (!px.data) px.data = px.ctx.getImageData(0, 0, px.width, px.height).data;
          return { width: px.width, height: px.height, data: px.data };
        });
        const rawMargin = q('[data-part="margin"]').value.trim();
        if (!rawMargin) throw new Error("每通道余量需填写0～64的整数");
        result = window.XS_COLOR_CALIBRATION.analyze({ reference: images[0], comparison: images[1], slots: reading.slots, margin: Number(rawMargin) });
        const list = q('[data-part="rows"]');
        for (const row of result.rows) {
          const card = document.createElement("section"); card.className = "calibration-row";
          const label = document.createElement("label"), checkbox = document.createElement("input"); checkbox.type = "checkbox"; checkbox.checked = true; checkbox.value = row.index; checkbox.onchange = buttons;
          label.append(checkbox, " 槽位 " + (row.index + 1) + " · (" + row.x + ", " + row.y + ")"); card.appendChild(label);
          const values = [["原基色", row.original.color], ["原偏色", row.original.diff || "全局相似度"], ["基准图", row.reference], ["对照图", row.comparison], ["RGB差", row.delta], ["建议偏色", row.suggested]];
          const dl = document.createElement("dl");
          for (const [name,value] of values) { const dt = document.createElement("dt"), dd = document.createElement("dd"); dt.textContent = name; dd.textContent = value; if (/^#[0-9A-F]{6}$/i.test(value)) { const swatch = document.createElement("i"); swatch.style.backgroundColor = value; dd.prepend(swatch); } dl.append(dt,dd); }
          card.appendChild(dl); list.appendChild(card);
        }
        status("RGB不同的采样点 " + result.changedCount + "/" + result.pointCount + "，这是两图颜色差异，不是识别命中率。请检查建议后选择要应用的槽位。");
        buttons();
      } catch (e) { result = null; error(e); buttons(); }
    };
    q('[data-a="apply"]').onclick = async () => {
      if (applying || !result || pending()) return;
      const selected = new Set(Array.from(q('[data-part="rows"]').querySelectorAll("input:checked"), input => Number(input.value)));
      const rows = result.rows.filter(row => selected.has(row.index)); if (!rows.length) return;
      const version = previewVersion;
      applying = true; buttons();
      try {
        if (!current()) throw new Error("工作台配置已变化，请重新打开并预览");
        if (!await XS.confirm("替换所选槽位颜色与偏色？", "将用基准图颜色和建议偏色替换" + rows.length + "个槽位的原值，可能缩小或扩大旧容差。坐标与其它设置保留，不上传、不测试、不保存工程。", { okText: "应用校准" })) { status("已取消应用，原颜色和偏色保留。"); return; }
        if (!active || !current() || pending() || previewVersion !== version) throw new Error("确认期间配置或图片已变化，请重新打开并预览");
        plugin.applyCalibration(reading.signature, rows.map(row => ({ index: row.index, color: row.reference, diff: row.suggested })));
        undo = { plugin, tabKey: tab?.key ?? null, signature: plugin.calibrationState().signature, updates: rows.map(row => ({ index: row.index, color: row.original.color, diff: row.original.diff })) };
        reading = plugin.calibrationState(); result = null; q('[data-part="rows"]').replaceChildren();
        status("已应用" + rows.length + "个槽位，尚未执行设备识别。可撤销上次校准或关闭后测试。");
      } catch (e) { error(e); }
      finally { applying = false; buttons(); if (active) q('[data-a="close"]').focus(); }
    };
    q('[data-a="undo"]').onclick = () => {
      try {
        if (!undoCurrent()) throw new Error("校准后配置已变化，不能撤销以免覆盖后续修改");
        undo.plugin.applyCalibration(undo.signature, undo.updates); undo = null; reading = plugin.calibrationState(); invalidate();
        status("已撤销上次校准，原颜色和偏色已恢复。");
      } catch (e) { error(e); buttons(); }
    };
    overlay.addEventListener("click", event => { if (event.target === overlay) close(); });
    overlay.addEventListener("keydown", event => {
      if (document.querySelector(".xs-dialog-backdrop")) return;
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); }
      if (event.key === "Tab") {
        const controls = Array.from(panel.querySelectorAll("button,input,select")).filter(e => !e.disabled && !e.hidden);
        if (!controls.length) { event.preventDefault(); panel.focus(); return; }
        const index = controls.indexOf(document.activeElement);
        if (index < 0 || event.shiftKey && index === 0 || !event.shiftKey && index === controls.length - 1) { event.preventDefault(); controls[event.shiftKey ? controls.length - 1 : 0].focus(); }
      }
    });
    return {
      isOpen: () => active,
      open() {
        if (active) return;
        if (!host.plugin?.calibrationState) { XS.toast("请先选择多点找色或多点比色，再打开偏色校准", "bad"); return; }
        plugin = host.plugin; tab = host.tab; reading = plugin.calibrationState();
        if (!reading.slots.some(Boolean)) { XS.toast("请先在当前找色或比色组添加颜色槽位", "bad"); return; }
        active = true; previousFocus = document.activeElement; overlay.hidden = false;
        document.querySelectorAll("body > .app, body > .xs-appbar").forEach(node => { background.push([node,node.inert]); node.inert = true; });
        q('[data-part="context"]').textContent = plugin.name + (reading.group === null ? "" : " · 第" + (reading.group + 1) + "组") + " · " + reading.slots.filter(Boolean).length + "个采样点";
        q('[data-part="margin"]').value = "0"; invalidate();
        sides.forEach((side, index) => {
          ++side.generation; side.pending = false;
          const select = side.node.querySelector("select"); select.replaceChildren(new Option("选择截图或读取本地PNG", ""));
          for (const item of host.tabs) select.add(new Option(item.name + " · " + item.px.width + "×" + item.px.height, String(item.key)));
          const selected = index ? host.tabs.find(item => item !== tab) : tab;
          side.source = selected || null; side.px = selected?.px || null; side.label = selected?.name || ""; select.value = selected ? String(selected.key) : ""; draw(side);
        });
        buttons(); q('[data-a="close"]').focus();
      },
    };
  }
  window.XS_COLOR_CALIBRATION_UI = { mount };
})();
