/* Portable recognition assets for the existing web vision workbench. No device requests or script execution. */
(function (root) {
  "use strict";

  const FORMAT = "xscript-vision-asset";
  const VERSION = 1;
  const LIMITS = Object.freeze({ images: 8, templates: 8, pngBytes: 2 * 1024 * 1024, imagePixels: 16_000_000,
    jsonBytes: 12 * 1024 * 1024, libraryCount: 50, libraryBytes: 64 * 1024 * 1024 });
  const DB_NAME = "xscript-vision-assets";
  const STORE = "assets";
  const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
  const fail = (message) => { throw new Error(message); };
  const byteLength = (text) => new TextEncoder().encode(text).byteLength;

  function record(value, keys, label) {
    if (!value || typeof value !== "object" || Array.isArray(value) ||
      (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) fail(label + "必须是对象");
    const names = Reflect.ownKeys(value);
    if (names.length !== keys.length || keys.some((key) => !own(value, key))) fail(label + "字段不完整或包含未知字段");
    for (const key of names) {
      if (typeof key !== "string" || !keys.includes(key)) fail(label + "包含未知字段");
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor.enumerable || !own(descriptor, "value")) fail(label + "必须是普通 JSON 数据");
    }
  }

  function array(value, min, max, label) {
    if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || value.length < min || value.length > max) fail(label + "数量必须在 " + min + "～" + max + " 之间");
    if (Reflect.ownKeys(value).length !== value.length + 1) fail(label + "必须是完整数组");
    for (let i = 0; i < value.length; i += 1) {
      const descriptor = Object.getOwnPropertyDescriptor(value, String(i));
      if (!descriptor || !own(descriptor, "value")) fail(label + "必须是普通 JSON 数组");
    }
    return value;
  }

  function text(value, min, max, label, multiline = false) {
    if (typeof value !== "string" || value.length < min || value.length > max ||
      (min > 0 && !value.trim()) || (multiline ? /[\u0000]/ : /[\u0000-\u001f\u007f]/).test(value)) fail(label + "格式或长度不正确");
    // JSON can encode isolated UTF-16 surrogates, but image names and Python strings must remain valid Unicode.
    for (let i = 0; i < value.length; i += 1) {
      const code = value.charCodeAt(i);
      if (code >= 0xd800 && code <= 0xdbff) {
        const next = value.charCodeAt(++i);
        if (!(next >= 0xdc00 && next <= 0xdfff)) fail(label + "包含无效 Unicode");
      } else if (code >= 0xdc00 && code <= 0xdfff) fail(label + "包含无效 Unicode");
    }
    return value;
  }

  function number(value, min, max, label, integer = false) {
    if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max ||
      (integer && !Number.isSafeInteger(value))) fail(label + "必须在 " + min + "～" + max + " 之间" + (integer ? "且为整数" : ""));
    return value;
  }

  function boolean(value, label) {
    if (typeof value !== "boolean") fail(label + "必须为布尔值");
  }

  function timestamp(value, label) { return number(value, 1, Number.MAX_SAFE_INTEGER, label, true); }

  function rect(value, image, label, nullable = true) {
    if (nullable && value === null) return;
    array(value, 4, 4, label);
    value.forEach((coordinate) => number(coordinate, 0, Number.MAX_SAFE_INTEGER, label, true));
    if (!(value[0] < value[2] && value[1] < value[3] && value[2] <= image.width && value[3] <= image.height)) {
      fail(label + "必须是图像内非空区域 [左, 上, 右, 下]");
    }
  }

  function slots(value, image, label) {
    array(value, 9, 9, label);
    value.forEach((slot, index) => {
      if (slot === null) return;
      const where = label + "第 " + (index + 1) + " 个点";
      record(slot, ["x", "y", "color", "diff"], where);
      number(slot.x, 0, image.width - 1, where + "横坐标", true);
      number(slot.y, 0, image.height - 1, where + "纵坐标", true);
      if (typeof slot.color !== "string" || !/^#[0-9a-f]{6}$/i.test(slot.color)) fail(where + "颜色必须为 #RRGGBB");
      if (slot.diff !== null && (typeof slot.diff !== "string" || !/^#[0-9a-f]{6}$/i.test(slot.diff))) fail(where + "偏色必须为空或 #RRGGBB");
    });
  }

  /** Validate bounded PNG bytes and IHDR dimensions. The page additionally decodes the image before applying an asset. */
  function png(image) {
    const prefix = "data:image/png;base64,";
    if (typeof image.png !== "string" || !image.png.startsWith(prefix)) fail("资产图像必须是内嵌 PNG");
    const encoded = image.png.slice(prefix.length);
    if (!encoded.length || encoded.length > 4 * Math.ceil(LIMITS.pngBytes / 3) || encoded.length % 4 !== 0 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) fail("PNG 数据无效或超过 2 MiB");
    let bytes;
    try { bytes = root.atob(encoded); } catch (_) { fail("PNG Base64 数据无效"); }
    if (bytes.length > LIMITS.pngBytes) fail("PNG 数据超过 2 MiB");
    if (bytes.length < 33 || [137, 80, 78, 71, 13, 10, 26, 10].some((value, index) => bytes.charCodeAt(index) !== value)) fail("PNG 文件头无效");
    const uint32 = (at) => ((bytes.charCodeAt(at) * 0x1000000) + (bytes.charCodeAt(at + 1) << 16) +
      (bytes.charCodeAt(at + 2) << 8) + bytes.charCodeAt(at + 3));
    if (uint32(8) !== 13 || bytes.slice(12, 16) !== "IHDR") fail("PNG 缺少有效 IHDR 文件头");
    if (uint32(16) !== image.width || uint32(20) !== image.height) fail("PNG 实际尺寸与资产声明不一致");
  }

  function config(asset, images, source) {
    const value = asset.config;
    if (asset.plugin === "FindColors") {
      record(value, ["slots", "rect", "diff", "ori", "space", "all"], "找色参数");
      slots(value.slots, source, "颜色槽位"); rect(value.rect, source, "找色范围");
      number(value.diff, 0.5, 1, "颜色相似度"); number(value.ori, 1, 8, "查找方向", true);
      number(value.space, 0, 500, "结果间隔", true); boolean(value.all, "查找全部");
    } else if (asset.plugin === "CompareColors") {
      record(value, ["groups", "active", "diff", "sim"], "比色参数");
      array(value.groups, 1, 9, "颜色组").forEach((group, index) => slots(group, source, "第 " + (index + 1) + " 组颜色"));
      number(value.active, 0, value.groups.length - 1, "当前颜色组", true);
      number(value.diff, 0.5, 1, "颜色相似度"); number(value.sim, 0.1, 1, "数量相似度");
    } else if (asset.plugin === "FindImages") {
      record(value, ["tpls", "rect", "confidence", "rgb", "ori", "all", "scale", "scaleMin", "scaleMax"], "找图参数");
      rect(value.rect, source, "找图范围"); number(value.confidence, 0.5, 1, "模板相似度");
      number(value.ori, 1, 8, "查找方向", true);
      boolean(value.rgb, "彩色模式"); boolean(value.all, "查找全部"); boolean(value.scale, "跨分辨率");
      number(value.scaleMin, 0.1, 5, "最小缩放"); number(value.scaleMax, value.scaleMin, 5, "最大缩放");
      const names = new Set();
      array(value.tpls, 0, LIMITS.templates, "模板").forEach((template) => {
        record(template, ["image", "rect", "name"], "模板");
        text(template.image, 1, 100, "模板图像引用");
        const image = images.get(template.image);
        if (!image) fail("模板引用的图像不存在：" + template.image);
        rect(template.rect, image, "模板区域", false);
        if (template.rect[2] - template.rect[0] < 3 || template.rect[3] - template.rect[1] < 3) fail("模板区域至少为 3×3 像素");
        text(template.name, 1, 100, "模板文件名");
        if (!/\.png$/i.test(template.name) || /^[.]/.test(template.name) || /[\\/:*?"<>|\s]/.test(template.name)) fail("模板文件名必须是无路径的安全 .png 名称");
        if (names.has(template.name)) fail("模板文件名不能重复：" + template.name);
        names.add(template.name);
      });
    } else if (asset.plugin === "Ocr") {
      record(value, ["rect", "pattern", "confidence", "binary", "threshold", "engine"], "文字识别参数");
      rect(value.rect, source, "文字识别范围"); text(value.pattern, 0, 4096, "文字过滤表达式", true);
      number(value.confidence, 0, 1, "文字置信度"); boolean(value.binary, "二值化");
      number(value.threshold, 0, 255, "二值化阈值", true);
      if (value.engine !== "mlkit") fail("当前资产仅支持 mlkit 文字识别引擎");
    } else fail("不支持的识别工具");
  }

  function validate(asset) {
    record(asset, ["format", "version", "id", "name", "createdAt", "updatedAt", "plugin", "codeStyle", "source", "selection", "config", "images"], "资产");
    if (asset.format !== FORMAT || asset.version !== VERSION) fail("不支持的资产格式或版本");
    text(asset.id, 1, 100, "资产 ID"); text(asset.name, 1, 80, "资产名称");
    timestamp(asset.createdAt, "创建时间"); timestamp(asset.updatedAt, "更新时间");
    if (asset.updatedAt < asset.createdAt) fail("更新时间不能早于创建时间");
    if (asset.codeStyle !== "xscript" && asset.codeStyle !== "ascript") fail("不支持的代码风格");
    record(asset.source, ["image", "label", "capturedAt"], "来源");
    text(asset.source.image, 1, 100, "来源图像引用"); text(asset.source.label, 0, 200, "来源标签");
    if (asset.source.capturedAt !== null) timestamp(asset.source.capturedAt, "截图时间");
    const images = new Map();
    array(asset.images, 1, LIMITS.images, "图像").forEach((image) => {
      record(image, ["key", "width", "height", "png"], "图像");
      text(image.key, 1, 100, "图像标识");
      if (images.has(image.key)) fail("图像标识不能重复：" + image.key);
      number(image.width, 1, LIMITS.imagePixels, "图像宽度", true);
      number(image.height, 1, LIMITS.imagePixels, "图像高度", true);
      if (image.width * image.height > LIMITS.imagePixels) fail("单张图像不能超过 1600 万像素");
      png(image); images.set(image.key, image);
    });
    const source = images.get(asset.source.image);
    if (!source) fail("来源引用的图像不存在");
    rect(asset.selection, source, "选区"); config(asset, images, source);
    const json = JSON.stringify(asset);
    if (byteLength(json) > LIMITS.jsonBytes) fail("资产文件超过 12 MiB");
    return JSON.parse(json);
  }

  function parse(value) {
    if (typeof value !== "string") fail("请选择 JSON 资产文件");
    if (value.length > LIMITS.jsonBytes || byteLength(value) > LIMITS.jsonBytes) fail("资产文件超过 12 MiB");
    let asset;
    try { asset = JSON.parse(value); } catch (_) { fail("资产文件不是有效 JSON"); }
    return validate(asset);
  }

  function serialize(asset) { return JSON.stringify(validate(asset)); }

  function storageError(error) {
    if (error && error.name === "QuotaExceededError") return new Error("浏览器资产库空间不足，请导出并删除旧资产后重试");
    if (error && error.name === "ConstraintError") return new Error("资产 ID 已存在，请另存为新资产");
    return new Error("本地资产库不可用，可继续使用文件导入和导出");
  }

  /** One transaction owns each operation; concurrent adds cannot race the count/byte limits. */
  function transaction(db, mode, run) {
    return new Promise((resolve, reject) => {
      let tx;
      try { tx = db.transaction(STORE, mode); } catch (error) { reject(storageError(error)); return; }
      let result, failure;
      const stop = (error) => {
        failure = error && ["QuotaExceededError", "ConstraintError"].includes(error.name) ? storageError(error) : error;
        try { tx.abort(); } catch (_) { reject(failure); }
      };
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(failure || storageError(tx.error));
      tx.onerror = () => { /* onabort reports the final transaction outcome */ };
      try { run(tx.objectStore(STORE), (value) => { result = value; }, stop, (error) => { failure = storageError(error); }); }
      catch (error) { stop(error); }
    });
  }

  function library(db) {
    const stored = (row) => {
      if (!row || !row.asset || row.id !== row.asset.id) fail("资产库记录损坏，请删除该资产后重新导入");
      return validate(row.asset);
    };
    return {
      list() {
        return transaction(db, "readonly", (store, done, stop) => {
          store.getAll().onsuccess = (event) => {
            try { done(event.target.result.map(stored).sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id))); }
            catch (error) { stop(error); }
          };
        });
      },
      get(id) {
        return transaction(db, "readonly", (store, done, stop) => {
          text(id, 1, 100, "资产 ID");
          store.get(id).onsuccess = (event) => {
            try { done(event.target.result === undefined ? null : stored(event.target.result)); }
            catch (error) { stop(error); }
          };
        });
      },
      async add(asset) {
        const value = validate(asset);
        const bytes = byteLength(JSON.stringify(value));
        return transaction(db, "readwrite", (store, done, stop, requestError) => {
          store.getAll().onsuccess = (event) => {
            try {
              const rows = event.target.result;
              if (rows.some((row) => row.id === value.id)) fail("资产 ID 已存在，请另存为新资产");
              if (rows.length >= LIMITS.libraryCount) fail("资产库最多保存 50 个资产，请导出并删除旧资产");
              const used = rows.reduce((sum, row) => sum + byteLength(JSON.stringify(stored(row))), 0);
              if (used + bytes > LIMITS.libraryBytes) fail("资产库超过 64 MiB，请导出并删除旧资产");
              const request = store.add({ id: value.id, asset: value, bytes });
              request.onerror = () => requestError(request.error);
              done(value);
            } catch (error) { stop(error); }
          };
        });
      },
      remove(id) {
        return transaction(db, "readwrite", (store, done) => {
          text(id, 1, 100, "资产 ID");
          store.getKey(id).onsuccess = (event) => {
            const exists = event.target.result !== undefined;
            if (exists) store.delete(id);
            done(exists);
          };
        });
      },
    };
  }

  function openLibrary() {
    return new Promise((resolve, reject) => {
      if (!root.indexedDB) { reject(storageError()); return; }
      let request, failed = false;
      try { request = root.indexedDB.open(DB_NAME, VERSION); }
      catch (error) { reject(storageError(error)); return; }
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE, { keyPath: "id" });
      };
      request.onblocked = () => { failed = true; reject(new Error("资产库正被其他页面使用，请关闭旧页面后重试")); };
      request.onerror = () => { failed = true; reject(storageError(request.error)); };
      request.onsuccess = () => {
        const db = request.result;
        if (failed) { db.close(); return; }
        db.onversionchange = () => db.close();
        resolve(library(db));
      };
    });
  }

  const api = Object.freeze({ FORMAT, VERSION, LIMITS, DB_NAME, validate, parse, serialize, openLibrary });
  root.XS_VISION_ASSETS = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(globalThis);
