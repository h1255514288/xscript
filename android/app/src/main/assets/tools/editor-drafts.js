/* Local Web IDE drafts only. This module never contacts a device or writes project files. */
(function (root) {
  "use strict";

  const LIMITS = Object.freeze({ MAX_RECORDS: 100, MAX_BYTES: 16 * 1024 * 1024, MAX_TEXT_BYTES: 1024 * 1024 });
  const DB_NAME = "xscript-editor-drafts", VERSION = 1, RECORDS = "drafts", SIZES = "sizes";
  const FIELDS = ["version", "id", "scope", "project", "path", "writer", "content", "base", "updatedAt", "reason"];
  const own = (value, name) => Object.prototype.hasOwnProperty.call(value, name);
  const fail = message => { throw new Error(message); };
  const byteLength = text => new TextEncoder().encode(text).byteLength;

  function identityText(value, label) {
    if (typeof value !== "string" || !value || value !== value.trim() || /[\u0000-\u001f\u007f]/.test(value)) fail(label + "格式无效");
    return value;
  }

  function scopeValue(scope) {
    identityText(scope, "草稿设备身份");
    let parts;
    try { parts = JSON.parse(scope); } catch (_) { fail("草稿设备身份不是有效 JSON"); }
    if (!Array.isArray(parts) || parts.length !== 3 || JSON.stringify(parts) !== scope) fail("草稿设备身份须为规范的地址、设备 ID 和应用 ID");
    const [origin, device, app] = parts;
    identityText(origin, "草稿设备地址"); identityText(device, "草稿设备 ID"); identityText(app, "草稿应用 ID");
    let url;
    try { url = new URL(origin); } catch (_) { fail("草稿设备地址无效"); }
    if (!['http:', 'https:'].includes(url.protocol) || url.origin !== origin) fail("草稿设备地址须为不含凭据、路径或参数的 HTTP(S) origin");
    return scope;
  }

  function projectValue(project) {
    if (typeof project !== "string" || !/^[\p{L}_][\p{L}\p{N}_]*$/u.test(project)) fail("草稿工程名无效");
    return project;
  }

  function pathValue(path) {
    if (typeof path !== "string" || !path || path !== path.trim() || path.includes("\\") || path.startsWith("/") ||
      path.split("/").some(part => !part || part === ".." || part.startsWith(".") || part === "__pycache__" || part.includes("\0"))) {
      fail("草稿文件路径须为工程内的规范相对路径，不能包含隐藏名称、空段或 ..");
    }
    return path;
  }

  function key(scope, project, path, writer) {
    return JSON.stringify([scopeValue(scope), projectValue(project), pathValue(path), identityText(writer, "草稿页面 ID")]);
  }

  function idValue(id) {
    if (typeof id !== "string") fail("草稿 ID 无效");
    let parts;
    try { parts = JSON.parse(id); } catch (_) { fail("草稿 ID 不是有效 JSON"); }
    if (!Array.isArray(parts) || parts.length !== 4 || key(...parts) !== id) fail("草稿 ID 与设备、工程、文件或页面不一致");
    return id;
  }

  /** Validate ordinary JSON data and return an independent record. Text is never normalised. */
  function validate(record) {
    if (!record || typeof record !== "object" || Array.isArray(record) ||
      (Object.getPrototypeOf(record) !== Object.prototype && Object.getPrototypeOf(record) !== null)) fail("草稿必须是普通 JSON 对象");
    const names = Reflect.ownKeys(record);
    if (names.length !== FIELDS.length || FIELDS.some(name => !own(record, name))) fail("草稿字段不完整或包含未知字段");
    for (const name of names) {
      const descriptor = Object.getOwnPropertyDescriptor(record, name);
      if (typeof name !== "string" || !FIELDS.includes(name) || !descriptor.enumerable || !own(descriptor, "value")) fail("草稿必须是普通 JSON 数据");
    }
    if (record.version !== VERSION) fail("不支持的草稿版本，请使用匹配版本的编辑器");
    if (record.id !== key(record.scope, record.project, record.path, record.writer)) fail("草稿 ID 与设备、工程、文件或页面不一致");
    if (typeof record.content !== "string" || typeof record.base !== "string") fail("草稿正文和保存基线必须是文本");
    if (record.content.length + record.base.length > LIMITS.MAX_TEXT_BYTES ||
      byteLength(record.content) + byteLength(record.base) > LIMITS.MAX_TEXT_BYTES) fail("单份草稿的正文和保存基线合计不能超过 1 MiB");
    if (!Number.isSafeInteger(record.updatedAt) || record.updatedAt < 1) fail("草稿更新时间必须是正整数时间戳");
    if (record.reason !== "editing" && record.reason !== "before-restore") fail("草稿来源无效");
    const copy = {};
    for (const name of FIELDS) copy[name] = record[name];
    if (byteLength(JSON.stringify(copy)) > LIMITS.MAX_BYTES) fail("草稿记录超过本地 16 MiB 上限");
    return copy;
  }

  function storageError(error) {
    if (error?.name === "QuotaExceededError") return new Error("浏览器草稿空间不足，请清理旧草稿或浏览器存储后重试；本次备份未完成");
    if (error?.name === "VersionError") return new Error("本地草稿库由较新版本创建，请更新编辑器后重试");
    return new Error("本地草稿库不可用，请检查浏览器存储权限并重试；编辑和设备保存仍可使用");
  }

  function transaction(db, stores, mode, run) {
    return new Promise((resolve, reject) => {
      let tx, result, failure;
      try { tx = db.transaction(stores, mode); } catch (error) { reject(storageError(error)); return; }
      const stop = error => {
        failure = error?.name === "Error" ? error : storageError(error);
        try { tx.abort(); } catch (_) { reject(failure); }
      };
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(failure || storageError(tx.error));
      tx.onerror = () => { /* The final abort, rather than an individual request, determines success. */ };
      try { run(tx, value => { result = value; }, stop); } catch (error) { stop(error); }
    });
  }

  function stored(record, id) {
    try {
      const value = validate(record);
      if (id !== undefined && value.id !== id) throw new Error();
      return value;
    } catch (_) { fail("本地草稿记录损坏，请删除该条草稿后重试"); }
  }

  function storeApi(db) {
    return {
      list(scope, project, path) {
        return transaction(db, [RECORDS], "readonly", (tx, done, stop) => {
          scopeValue(scope);
          if (project !== undefined) projectValue(project);
          if (path !== undefined) pathValue(path);
          const request = tx.objectStore(RECORDS).index("scope").getAll(scope);
          request.onsuccess = () => {
            try {
              const values = request.result.map(record => stored(record)).filter(record =>
                (project === undefined || record.project === project) && (path === undefined || record.path === path));
              values.sort((a, b) => b.updatedAt - a.updatedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
              done(values);
            } catch (error) { stop(error); }
          };
        });
      },
      get(id) {
        return transaction(db, [RECORDS], "readonly", (tx, done, stop) => {
          idValue(id);
          const request = tx.objectStore(RECORDS).get(id);
          request.onsuccess = () => {
            try { done(request.result === undefined ? null : stored(request.result, id)); } catch (error) { stop(error); }
          };
        });
      },
      async put(record) {
        const value = validate(record), bytes = byteLength(JSON.stringify(value));
        return transaction(db, [RECORDS, SIZES], "readwrite", (tx, done, stop) => {
          const records = tx.objectStore(RECORDS), sizes = tx.objectStore(SIZES);
          // Only bounded size metadata is scanned on each backup; other drafts' text stays in IndexedDB.
          const previous = records.get(value.id), metadata = sizes.getAll(), count = records.count();
          let ready = 0;
          const check = () => {
            if (++ready !== 3) return;
            try {
              const entries = metadata.result, indexes = new Map();
              let used = 0;
              for (const entry of entries) {
                idValue(entry.id);
                if (!Number.isSafeInteger(entry.bytes) || entry.bytes < 1 || entry.bytes > LIMITS.MAX_BYTES || indexes.has(entry.id)) fail("草稿库大小记录损坏，请清理受影响草稿后重试");
                indexes.set(entry.id, entry.bytes); used += entry.bytes;
              }
              if (entries.length !== count.result || (previous.result !== undefined) !== indexes.has(value.id)) fail("草稿库大小记录不一致，请清理受影响草稿后重试");
              const oldBytes = indexes.get(value.id) || 0;
              if (previous.result !== undefined && byteLength(JSON.stringify(stored(previous.result, value.id))) !== oldBytes) fail("草稿库大小记录不一致，请删除该条草稿后重试");
              if (entries.length + (oldBytes ? 0 : 1) > LIMITS.MAX_RECORDS) fail("本地最多保留 100 份草稿，请手动清理旧草稿后重试；本次备份未完成");
              if (used - oldBytes + bytes > LIMITS.MAX_BYTES) fail("本地草稿合计不能超过 16 MiB，请手动清理旧草稿后重试；本次备份未完成");
              records.put(value); sizes.put({ id: value.id, bytes }); done(value);
            } catch (error) { stop(error); }
          };
          previous.onsuccess = check; metadata.onsuccess = check; count.onsuccess = check;
        });
      },
      remove(id) {
        return transaction(db, [RECORDS, SIZES], "readwrite", (tx, done) => {
          idValue(id);
          const records = tx.objectStore(RECORDS), sizes = tx.objectStore(SIZES), request = records.getKey(id);
          request.onsuccess = () => { records.delete(id); sizes.delete(id); done(request.result !== undefined); };
        });
      },
      close() { db.close(); },
    };
  }

  function openStore(options = {}) {
    return new Promise((resolve, reject) => {
      let factory, request, failed = false;
      try {
        factory = own(options, "indexedDB") ? options.indexedDB : root.indexedDB;
        const name = options.name === undefined ? DB_NAME : identityText(options.name, "草稿库名称");
        if (!factory) { reject(storageError()); return; }
        request = factory.open(name, VERSION);
      } catch (error) { reject(storageError(error)); return; }
      request.onupgradeneeded = () => {
        try {
          const db = request.result;
          const records = db.createObjectStore(RECORDS, { keyPath: "id" });
          records.createIndex("scope", "scope");
          db.createObjectStore(SIZES, { keyPath: "id" });
        } catch (error) { failed = true; request.transaction.abort(); reject(storageError(error)); }
      };
      request.onblocked = () => { failed = true; reject(new Error("草稿库正被其他页面使用，请关闭旧版编辑器页面后重试")); };
      request.onerror = () => { failed = true; reject(storageError(request.error)); };
      request.onsuccess = () => {
        const db = request.result;
        if (failed) { db.close(); return; }
        db.onversionchange = () => db.close();
        resolve(storeApi(db));
      };
    });
  }

  const api = Object.freeze({ LIMITS, validate, key, openStore });
  root.EditorDrafts = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(globalThis);
