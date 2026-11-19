"use strict";
/* Named, portable recognition assets. Opening a file does not send its images to a device. */
(function () {
  const A = () => window.XS_VISION_ASSETS;
  const title = { FindColors: "多点找色", CompareColors: "多点比色", FindImages: "找图", Ocr: "文字识别" };
  const newId = () => "asset-" + Date.now() + "-" + Math.random().toString(36).slice(2);
  const safeFilename = (name) => name.replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").slice(0, 80) + ".xscript-vision.json";

  function mount(host) {
    const overlay = document.createElement("div");
    overlay.className = "vision-assets-backdrop";
    overlay.hidden = true;
    overlay.innerHTML = '<section class="vision-assets" role="dialog" aria-modal="true" aria-labelledby="vision-assets-title">' +
      '<header><h2 id="vision-assets-title">识别资产</h2><button type="button" data-a="close" aria-label="关闭识别资产">关闭</button></header>' +
      '<p>保存参数与来源图片，在本浏览器重开或导出携带。打开资产不会上传图片；设备测试会另行询问。模板仍需单独保存到目标工程。</p>' +
      '<div class="asset-toolbar"><button type="button" data-a="save-current">保存当前配置到资产库</button><button type="button" data-a="export-current">导出当前配置</button><button type="button" data-a="import">导入资产文件</button></div>' +
      '<input type="file" accept=".json,.xscript-vision.json,application/json" hidden data-part="file">' +
      '<p class="asset-status" data-part="status" role="status"></p><p class="asset-error" data-part="error" role="alert" hidden></p>' +
      '<section data-part="preview" hidden><h3>待打开资产</h3><div data-part="staged"></div></section>' +
      '<h3>本浏览器资产库</h3><p class="muted">按当前设备地址的浏览器存储区保存；清除浏览器数据会删除，请导出备份。最多50条、64 MiB。</p>' +
      '<div class="asset-list" data-part="list"></div></section>';
    document.body.appendChild(overlay);
    const q = (selector) => overlay.querySelector(selector);
    const panel = q(".vision-assets");
    panel.tabIndex = -1;
    let library = null, libraryError = "", active = false, working = false, previousFocus = null;
    let staged = null, items = [];
    const status = (message) => { q('[data-part="status"]').textContent = message; };
    const error = (value) => {
      q('[data-part="error"]').textContent = value ? value.message || String(value) : "";
      q('[data-part="error"]').hidden = !value;
    };
    const close = () => {
      if (working) return;
      overlay.hidden = true; active = false; previousFocus?.focus();
    };
    const run = async (fn) => {
      if (working) return;
      working = true; error(null); status("处理中…");
      panel.focus();
      overlay.querySelectorAll("button").forEach((button) => { button.disabled = true; });
      try { await fn(); }
      catch (e) { error(e); status(""); }
      finally {
        working = false;
        overlay.querySelectorAll("button").forEach((button) => { button.disabled = false; });
        if (active && (document.activeElement === panel || !panel.contains(document.activeElement)) && !document.querySelector(".xs-dialog-backdrop")) q('[data-a="close"]').focus();
      }
    };
    const decode = async (asset) => {
      for (const image of asset.images) {
        const pixels = await XS.loadPixels(image.png);
        if (pixels.width !== image.width || pixels.height !== image.height) throw new Error("图片无法解码或尺寸与资产声明不一致");
      }
      return asset;
    };
    const exportFile = (asset) => {
      const blob = new Blob([A().serialize(asset)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      try { host.download(url, safeFilename(asset.name)); }
      finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
      status("已请求下载资产文件，请在浏览器下载列表确认。");
    };
    const reload = async () => {
      if (library) items = await library.list();
      render();
    };
    const add = async (value) => {
      if (!library) throw new Error(libraryError || "本地资产库不可用，可先导出文件备份");
      let asset = A().validate(value);
      if (await library.get(asset.id)) {
        const name = await XS.prompt("同ID资产已存在，另存副本", asset.name + " 副本", { body: "原资产保留。填写副本名称，取消则不保存。" });
        if (name === null) { status("已取消保存，原资产未改变。"); return; }
        asset = A().validate({ ...asset, id: newId(), name, createdAt: Date.now(), updatedAt: Date.now() });
      }
      await library.add(asset);
      staged = asset;
      await reload();
      status("已保存资产“" + asset.name + "”。参数及来源图片保存在本浏览器。");
    };
    const apply = async (asset) => {
      if (!await XS.confirm("打开识别资产？", "将替换“" + title[asset.plugin] + "”的当前配置并打开来源图片，原截图标签保留。建议先保存或导出当前配置。此操作不上传设备、不写工程。", { okText: "打开到工作台" })) {
        status("已取消打开，工作台未改变。"); return;
      }
      await host.applyAsset(asset);
      status("已打开“" + asset.name + "”。设备识别和模板工程文件尚未验证。");
      working = false; close();
      XS.toast("已打开资产“" + asset.name + "”，尚未执行识别", "ok");
    };
    function card(asset, isStaged) {
      const node = document.createElement("article");
      node.className = "asset-card";
      const image = asset.images.find((item) => item.key === asset.source.image);
      const preview = document.createElement("img");
      preview.src = image.png; preview.alt = asset.name + " 来源图";
      node.appendChild(preview);
      const content = document.createElement("div"); content.className = "asset-card-content";
      const heading = document.createElement("h4"); heading.textContent = asset.name; content.appendChild(heading);
      const summary = document.createElement("p");
      summary.textContent = title[asset.plugin] + " · " + image.width + "×" + image.height + " · " + asset.images.length + "张图 · " + new Date(asset.updatedAt).toLocaleString();
      content.appendChild(summary);
      const id = document.createElement("p"); id.className = "muted asset-id"; id.textContent = asset.id; content.appendChild(id);
      if (isStaged && items.some((item) => item.id === asset.id)) {
        const warning = document.createElement("p"); warning.className = "asset-warning"; warning.textContent = "同ID资产已存在；保存时可另存副本，原资产不会覆盖。"; content.appendChild(warning);
      }
      const actions = document.createElement("div"); actions.className = "asset-toolbar";
      const button = (name, action) => { const b = document.createElement("button"); b.type = "button"; b.textContent = name; b.disabled = working; b.onclick = () => void run(action); actions.appendChild(b); };
      button("打开到工作台", () => apply(asset));
      button("导出文件", () => exportFile(asset));
      if (isStaged) button("保存到资产库", () => add(asset));
      else button("删除资产", async () => {
        if (!await XS.confirm("删除此本地资产？", "只删除本浏览器中的“" + asset.name + "”，不删除设备工程或已导出的文件。", { danger: true })) { status("已取消删除。"); return; }
        await library.remove(asset.id); await reload(); status("已删除本地资产。");
      });
      content.appendChild(actions); node.appendChild(content); return node;
    }
    function render() {
      q('[data-part="preview"]').hidden = !staged;
      q('[data-part="staged"]').replaceChildren(...(staged ? [card(staged, true)] : []));
      const list = q('[data-part="list"]');
      list.replaceChildren(...items.map((item) => card(item, false)));
      if (!items.length) {
        const empty = document.createElement("p"); empty.className = "muted";
        empty.textContent = library ? "资产库为空，可保存当前配置或导入文件。" : libraryError || "本地资产库加载中…";
        list.appendChild(empty);
      }
    }
    q('[data-a="close"]').onclick = close;
    q('[data-a="save-current"]').onclick = () => void run(async () => {
      const name = await XS.prompt("资产名称", host.tab?.name || "识别资产", { body: "保存当前工具参数与必要来源图片；不保存识别结果或设备工程路径。" });
      if (name === null) { status("已取消保存。"); return; }
      const asset = await host.buildAsset(name);
      staged = asset; render();
      await add(asset);
    });
    q('[data-a="export-current"]').onclick = () => void run(async () => {
      const name = await XS.prompt("导出资产名称", host.tab?.name || "识别资产");
      if (name === null) { status("已取消导出。"); return; }
      exportFile(await host.buildAsset(name));
    });
    q('[data-a="import"]').onclick = () => q('[data-part="file"]').click();
    q('[data-part="file"]').onchange = (event) => {
      const file = event.target.files?.[0]; event.target.value = "";
      if (!file) return;
      void run(async () => {
        if (file.size > 12 * 1024 * 1024) throw new Error("资产文件超过12 MiB限制");
        const asset = await decode(A().parse(await file.text()));
        staged = asset; render(); status("文件已校验，尚未打开、保存或上传。请检查名称、工具类型与来源图。");
      });
    };
    overlay.addEventListener("click", (event) => { if (event.target === overlay) close(); });
    overlay.addEventListener("keydown", (event) => {
      if (document.querySelector(".xs-dialog-backdrop")) return;
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); }
      if (event.key === "Tab") {
        const buttons = Array.from(panel.querySelectorAll("button:not(:disabled)"));
        if (!buttons.length) { event.preventDefault(); return; }
        const index = buttons.indexOf(document.activeElement);
        if (event.shiftKey && index <= 0) { event.preventDefault(); buttons.at(-1).focus(); }
        else if (!event.shiftKey && index === buttons.length - 1) { event.preventDefault(); buttons[0].focus(); }
      }
    });
    return {
      isOpen: () => active,
      async open() {
        if (active) return;
        active = true; previousFocus = document.activeElement; overlay.hidden = false;
        q('[data-a="close"]').focus(); error(null); status("");
        await run(async () => {
          if (!library) {
            try { library = await A().openLibrary(); libraryError = ""; }
            catch { libraryError = "此浏览器无法保存本地资产，仍可导入打开或导出JSON文件。请检查存储权限。"; }
          }
          await reload(); status(libraryError);
        });
      },
    };
  }
  window.XS_COLOR_ASSETS = { mount };
})();
