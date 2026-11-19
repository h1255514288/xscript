"use strict";
/* Local recovery is independent of device saves. Each page owns a separate writer. */
(function () {
  const unique = () => Date.now().toString(36) + "-" + Math.random().toString(36).slice(2) + "-" + Math.random().toString(36).slice(2);
  function mount({ model, getCurrent, show, isPending }) {
    const A = window.EditorDrafts, writer = unique(), states = new Map();
    const badge = document.getElementById("draft-status"), button = document.getElementById("drafts");
    let scope = null, blocked = false, storePromise = null, queue = Promise.resolve(), availableEpoch = 0;
    const status = (text, error = false) => { badge.textContent = text; badge.classList.toggle("error", error); badge.title = text; };
    const store = () => storePromise || (storePromise = A.openStore().catch(e => { storePromise = null; throw e; }));
    const record = (doc, reason = "editing", idWriter = writer) => ({ version: 1, id: A.key(scope, doc.project, doc.path, idWriter), scope,
      project: doc.project, path: doc.path, writer: idWriter, content: doc.content, base: doc.saved, updatedAt: Date.now(), reason });
    const state = doc => { if (!states.has(doc)) states.set(doc, { generation: 0, timer: null, message: "" }); return states.get(doc); };
    const cancel = doc => { const entry = state(doc); ++entry.generation; clearTimeout(entry.timer); entry.timer = null; return entry; };
    const exists = doc => model.documents.get(model.key(doc.path, doc.project)) === doc;
    const display = (doc, text, error) => {
      const entry = states.get(doc);
      if (!entry) return;
      entry.message = text;
      if (getCurrent() === doc && !blocked) status(text, error);
    };
    function enqueue(doc, drop = false) {
      const entry = cancel(doc), generation = entry.generation;
      if (!scope || blocked || doc.binary) return queue;
      const value = record(doc), identity = scope;
      queue = queue.catch(() => {}).then(async () => {
        if (generation !== entry.generation || blocked || scope !== identity) return;
        try {
          const db = await store();
          if (generation !== entry.generation || blocked || scope !== identity) return;
          if (drop) await db.remove(value.id); else await db.put(value);
          if (generation === entry.generation && scope === identity && !blocked) display(doc, drop ? "本页草稿已清理" : "本机已备份 " + new Date(value.updatedAt).toLocaleTimeString(), false);
        } catch (e) { if (generation === entry.generation) display(doc, "草稿备份失败：" + e.message, true); }
      });
      return queue;
    }
    function schedule(doc, immediate = false) {
      const entry = cancel(doc);
      if (doc.binary || !scope || blocked) return;
      if (!model.dirty(doc)) { enqueue(doc, true); return; }
      display(doc, "草稿待备份…", false);
      if (immediate) enqueue(doc);
      else entry.timer = setTimeout(() => { entry.timer = null; if (exists(doc)) enqueue(doc); }, 750);
    }
    const flush = () => {
      for (const [doc, entry] of states) if (entry.timer) { clearTimeout(entry.timer); entry.timer = null; if (exists(doc)) enqueue(doc, !model.dirty(doc)); }
      return queue;
    };
    function refreshCurrent() {
      button.disabled = !model.project;
      if (blocked) { status("设备身份已变化，草稿暂停；请刷新后重开", true); return; }
      if (!scope) { status("草稿：等待设备身份", false); return; }
      const doc = getCurrent(), epoch = ++availableEpoch;
      if (!doc || doc.binary) { status("本机草稿按设备和工程隔离", false); return; }
      if (state(doc).message) { status(state(doc).message, state(doc).message.includes("失败")); return; }
      store().then(db => db.list(scope, doc.project, doc.path)).then(records => {
        if (epoch !== availableEpoch || getCurrent() !== doc || blocked || state(doc).message) return;
        status(records.length ? "有 " + records.length + " 份本机备份，可预览恢复" : "未修改 · 无本机草稿", false);
      }).catch(e => { if (getCurrent() === doc) status("本机草稿不可用：" + e.message, true); });
    }
    function observeStatus(value) {
      if (blocked || !value) return;
      if (typeof value.device_id !== "string" || !value.device_id || typeof value.app_id !== "string" || !value.app_id) {
        if (scope) {
          blocked = true; for (const doc of states.keys()) cancel(doc); ++availableEpoch;
          status("设备身份未知，草稿暂停；请刷新后重开", true);
        } else status("设备未提供稳定身份，自动备份不可用", true);
        return;
      }
      const next = JSON.stringify([location.origin, value.device_id, value.app_id]);
      if (scope && scope !== next) {
        blocked = true; for (const doc of states.keys()) cancel(doc); ++availableEpoch;
        status("设备身份已变化，草稿暂停；请刷新后重开", true); return;
      }
      if (!scope) { scope = next; for (const doc of model.documents.values()) if (model.dirty(doc)) schedule(doc); refreshCurrent(); }
    }
    model.onDraftEvent = event => {
      if (event.type === "edit" && exists(event.doc)) schedule(event.doc);
      else if (event.type === "saved" && exists(event.doc)) schedule(event.doc, true);
      else if (event.type === "discard" || event.type === "remove") { enqueue(event.doc, true); states.delete(event.doc); }
      else if (event.type === "removeFolder") {
        for (const doc of model.documents.values()) if (doc.project === event.project && (doc.path === event.path || doc.path.startsWith(event.path + "/"))) { enqueue(doc, true); states.delete(doc); }
      } else if (event.type === "move") {
        for (const moved of event.documents) { cancel(moved.doc); state(moved.doc).message = ""; if (model.dirty(moved.doc)) schedule(moved.doc, true); }
      } else if (event.type === "opened") refreshCurrent();
    };
    document.addEventListener("visibilitychange", () => { if (document.hidden) flush(); });
    window.addEventListener("pagehide", flush);

    const overlay = document.createElement("div"); overlay.className = "drafts-backdrop"; overlay.hidden = true;
    overlay.innerHTML = '<section class="drafts-panel" role="dialog" aria-modal="true" aria-labelledby="drafts-title" tabindex="-1">' +
      '<header><h2 id="drafts-title">本机草稿与恢复</h2><button type="button" data-a="close">关闭</button></header>' +
      '<p>备份保存在当前浏览器，按设备、应用、工程和路径隔离。编辑停止750ms后备份，每页每文件保留最新一份；旧页面和恢复前保留稿需手动清理。最多100条/16 MiB，单条内容与基线合计1 MiB。清除浏览器数据会删除，请导出重要内容。</p>' +
      '<p>代码可能含你填写的秘密。此处只保存文本，不保存配对码、令牌或设备数据。恢复只改编辑器，仍需手动保存；预览会读取设备文件。</p>' +
      '<p data-part="context"></p><p data-part="status" role="status"></p><p data-part="error" class="drafts-error" role="alert" hidden></p>' +
      '<button type="button" data-a="reload">刷新本工程备份</button><div class="drafts-layout"><div data-part="list" class="drafts-list"></div>' +
      '<section data-part="preview" class="drafts-preview" hidden><h3 data-part="preview-title"></h3><p data-part="comparison"></p>' +
      '<div class="drafts-diff"><label>设备当前内容<textarea data-part="remote" readonly spellcheck="false"></textarea></label>' +
      '<label>备份内容<textarea data-part="backup" readonly spellcheck="false"></textarea></label></div>' +
      '<button type="button" data-a="restore" disabled>保留当前稿并恢复到编辑器</button></section></div></section>';
    document.body.appendChild(overlay);
    const q = selector => overlay.querySelector(selector), panel = q(".drafts-panel");
    let active = false, busy = false, previousFocus = null, project = "", libraryScope = null, selected = null, previewEpoch = 0;
    const inert = [];
    const modalStatus = text => { q('[data-part="status"]').textContent = text; };
    const error = e => { q('[data-part="error"]').textContent = e?.message || String(e || ""); q('[data-part="error"]').hidden = !e; };
    const sameContext = () => active && !blocked && scope === libraryScope && model.project === project;
    const close = () => {
      if (busy) return;
      active = false; ++previewEpoch; selected = null; overlay.hidden = true;
      q('[data-part="remote"]').value = ""; q('[data-part="backup"]').value = "";
      q('[data-part="list"]').replaceChildren();
      for (const [node, old] of inert.splice(0)) node.inert = old;
      previousFocus?.focus(); previousFocus = null;
      refreshCurrent();
    };
    const run = async fn => {
      if (busy) return;
      busy = true; error(null); panel.focus(); panel.querySelectorAll("button").forEach(b => b.disabled = true);
      try { await fn(); } catch (e) { error(e); }
      finally {
        busy = false; panel.querySelectorAll("button").forEach(b => b.disabled = false);
        q('[data-a="restore"]').disabled = !selected?.remoteAvailable;
        if (active && !document.querySelector(".xs-dialog-backdrop")) q('[data-a="close"]').focus();
      }
    };
    const exportRecord = value => {
      const blob = new Blob([JSON.stringify({ format: "xscript-editor-draft", ...value }, null, 2)], {type:"application/json"});
      const url = URL.createObjectURL(blob), link = document.createElement("a");
      link.href = url; link.download = (value.project + "-" + value.path.replace(/[\\/:*?"<>|\x00-\x1f]/g,"_")).slice(0,120) + ".draft.json";
      link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      modalStatus("已请求下载，请在浏览器下载列表确认。导出文件含文本、基线和设备归属信息。");
    };
    const remote = async value => {
      const file = await model.api("GET", model.projectUrl(value.project) + "/file?path=" + encodeURIComponent(value.path));
      if (file.encoding === "base64") throw new Error("设备当前文件为二进制，仅可导出此草稿");
      if (typeof file.content !== "string") throw new Error("设备未返回有效文本，仅可导出此草稿");
      return file.content;
    };
    const preview = async value => {
      const epoch = ++previewEpoch; selected = null;
      q('[data-part="preview"]').hidden = false; q('[data-part="preview-title"]').textContent = value.path + " · " + new Date(value.updatedAt).toLocaleString();
      q('[data-part="backup"]').value = value.content; q('[data-part="remote"]').value = "";
      q('[data-part="comparison"]').textContent = "正在读取设备当前内容…";
      let text;
      try { text = await remote(value); }
      catch (e) { if (sameContext() && epoch === previewEpoch) { selected = {value, remoteAvailable:false}; q('[data-part="comparison"]').textContent = "无法读取当前文件：" + e.message + "。可导出或稍后重试，不会创建文件。"; } return; }
      if (!sameContext() || epoch !== previewEpoch) return;
      selected = {value, text, remoteAvailable:true}; q('[data-part="remote"]').value = text;
      const a = text.split("\n"), b = value.content.split("\n"); let changed = 0;
      for (let i = 0; i < Math.max(a.length,b.length); i++) if (a[i] !== b[i]) changed++;
      q('[data-part="comparison"]').textContent = (text === value.content ? "设备内容与备份相同。" : text === value.base ? "设备内容仍与备份基线一致。" : "冲突：设备内容已偏离备份基线，请逐行确认差异。") +
        " 设备" + a.length + "行，备份" + b.length + "行；同一行号内容不同" + changed + "行（并排对照，不自动合并）。";
    };
    const reload = async () => {
      if (!sameContext()) throw new Error("设备或工程已变化，请关闭后重新打开");
      await flush(); const db = await store(), records = await db.list(libraryScope, project);
      if (!sameContext()) return;
      const list = q('[data-part="list"]'); list.replaceChildren();
      for (const value of records) {
        const card = document.createElement("section"); card.className = "drafts-card"; card.dataset.id = value.id;
        const title = document.createElement("h3"); title.textContent = value.path;
        const meta = document.createElement("p"); meta.textContent = new Date(value.updatedAt).toLocaleString() + " · " + (value.reason === "before-restore" ? "恢复前保留稿" : value.writer === writer ? "当前页面" : "其它页面/历史草稿");
        card.append(title, meta);
        const action = (text, fn) => { const button = document.createElement("button"); button.type = "button"; button.textContent = text; button.onclick = () => run(fn); card.appendChild(button); };
        action("预览恢复", () => preview(value)); action("导出JSON", () => exportRecord(value));
        action("删除本机备份", async () => {
          if (!await XS.confirm("删除这份本机备份？", "只删除所选备份，不删除设备文件或其它页面的备份。", {danger:true})) return;
          if (!sameContext()) throw new Error("设备或工程已变化，请重新打开");
          if (value.writer === writer) { const doc = model.documents.get(model.key(value.path, value.project)); if (doc) cancel(doc).message = ""; }
          await queue; await db.remove(value.id);
          if (selected?.value.id === value.id) { selected = null; q('[data-part="preview"]').hidden = true; }
          await reload(); modalStatus("已删除所选本机备份。继续编辑后会再次自动备份。");
        });
        list.appendChild(card);
      }
      if (!records.length) { const p = document.createElement("p"); p.textContent = "本工程暂无备份。修改文本并等待本机备份完成后，可在此查看。"; list.appendChild(p); }
      modalStatus("共" + records.length + "份备份；旧路径历史需手动导出或清理，不自动恢复到同名新文件。");
    };
    q('[data-a="restore"]').onclick = () => run(async () => {
      if (!sameContext() || !selected?.remoteAvailable || isPending()) throw new Error("当前正在操作或上下文已变化，请重新预览");
      const reviewed = selected, value = reviewed.value, identity = libraryScope;
      const doc = await model.open(value.path, value.project);
      if (doc.binary) throw new Error("二进制文件不能恢复为文本");
      const before = {content:doc.content,saved:doc.saved,path:doc.path};
      const unchanged = () => sameContext() && scope === identity && selected === reviewed && exists(doc) && doc.path === before.path && doc.content === before.content && doc.saved === before.saved && !isPending();
      if (!unchanged()) throw new Error("文档已变化，请重新预览");
      if (!await XS.confirm("保留当前稿并恢复备份？", "将为“" + value.path + "”的当前编辑内容保留一份本机备份，再替换编辑器文本。" + (reviewed.text !== value.base ? "设备内容与原基线不同，请确认冲突。" : "") + "不会保存到设备或运行脚本。", {okText:"保留并恢复"})) { modalStatus("已取消恢复，当前稿未改变。"); return; }
      if (!unchanged()) throw new Error("确认期间文档已变化，请重新预览");
      const identityStatus = await model.api("GET", "/status"); observeStatus(identityStatus);
      if (!identityStatus?.device_id || !identityStatus?.app_id || !unchanged()) throw new Error("设备身份变化或未知，请刷新后重试");
      const db = await store(), latest = await db.get(value.id), now = await remote(value);
      if (!unchanged() || JSON.stringify(latest) !== JSON.stringify(value) || now !== reviewed.text) throw new Error("设备文件或备份在确认期间变化，请重新预览");
      await flush();
      if (!unchanged()) throw new Error("当前稿已变化，请重新预览");
      await db.put(record(doc, "before-restore", "protect-" + unique()));
      if (!unchanged()) throw new Error("保留稿已备份，但文档变化，未恢复；请重新预览");
      // The comparison just read this device baseline; keep dirty state relative to that verified text.
      doc.saved = now;
      model.edit(doc, value.content); show(doc); await flush();
      selected = null; q('[data-part="preview"]').hidden = true; await reload();
      modalStatus("已恢复到编辑器并保留之前的当前稿；尚未保存到设备。请检查后手动保存。");
    });
    q('[data-a="close"]').onclick = close; q('[data-a="reload"]').onclick = () => run(reload);
    overlay.addEventListener("click", e => { if (e.target === overlay) close(); });
    overlay.addEventListener("keydown", e => {
      if (document.querySelector(".xs-dialog-backdrop")) return;
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
      if (e.key === "Tab") {
        const controls = Array.from(panel.querySelectorAll("button,textarea")).filter(e => !e.disabled && e.getClientRects().length);
        const i = controls.indexOf(document.activeElement);
        if (!controls.length) { e.preventDefault(); panel.focus(); }
        else if (i < 0 || e.shiftKey && i === 0 || !e.shiftKey && i === controls.length - 1) { e.preventDefault(); controls[e.shiftKey ? controls.length - 1 : 0].focus(); }
      }
    });
    button.onclick = () => {
      if (active) return;
      active = true; project = model.project; libraryScope = scope; previousFocus = document.activeElement; overlay.hidden = false;
      document.querySelectorAll("body > .ide, body > .xs-appbar").forEach(node => { inert.push([node,node.inert]); node.inert = true; });
      q('[data-part="context"]').textContent = project + " · 本设备/应用与当前地址的浏览器存储";
      q('[data-part="preview"]').hidden = true; selected = null;
      run(async () => { if (!scope || blocked) throw new Error("缺少稳定设备身份或设备已切换，无法读取备份。请连接原设备后刷新页面。"); await reload(); });
    };
    status("草稿：等待设备身份");
    return { observeStatus, refreshCurrent, flush, isOpen:() => active };
  }
  window.EditorDraftsUI = {mount};
})();
