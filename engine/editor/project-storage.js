const DEFAULT_DATABASE = "web-ide-project-storage";
const DEFAULT_STORE = "files";

export function normalizeProjectPath(path) {
  if (typeof path !== "string" || path.length === 0) {
    throw new TypeError("Project path must be a non-empty string.");
  }
  if (path.startsWith("/") || path.includes("\\") || path.includes("\0")) {
    throw new TypeError("Absolute paths and invalid path characters are not allowed.");
  }
  const parts = path.split("/");
  if (parts.some(part => !part || part === "." || part === ".." || part.includes(":"))) {
    throw new TypeError("Project path contains an invalid segment.");
  }
  return parts.join("/");
}

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("IndexedDB request failed."));
  });
}

export class ProjectStorage {
  constructor(options = {}) {
    this.databaseName = options.databaseName || DEFAULT_DATABASE;
    this.storeName = options.storeName || DEFAULT_STORE;
    this.maxFileBytes = options.maxFileBytes ?? 10 * 1024 * 1024;
    this.backend = null;
    this.root = null;
    this.database = null;
    this.writeQueues = new Map();
    this.closed = false;
  }

  async initialize() {
    if (this.closed) throw new Error("ProjectStorage has been closed.");
    const storage = globalThis.navigator?.storage;

    if (typeof storage?.getDirectory === "function") {
      try {
        this.root = await storage.getDirectory();
        this.backend = "opfs";
        if (typeof storage.persist === "function") {
          try { await storage.persist(); } catch { /* Best-effort persistence request. */ }
        }
        return this.backend;
      } catch (error) {
        if (!globalThis.indexedDB) throw error;
      }
    }

    if (globalThis.indexedDB) {
      this.database = await new Promise((resolve, reject) => {
        const request = indexedDB.open(this.databaseName, 1);
        request.onupgradeneeded = () => {
          const database = request.result;
          if (!database.objectStoreNames.contains(this.storeName)) {
            database.createObjectStore(this.storeName);
          }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error("Unable to open project storage."));
        request.onblocked = () => reject(new Error("Project storage upgrade is blocked by another tab."));
      });
      this.backend = "indexeddb";
      return this.backend;
    }

    throw new Error("Neither OPFS nor IndexedDB is available in this browser context.");
  }

  assertReady() {
    if (this.closed) throw new Error("ProjectStorage has been closed.");
    if (!this.backend) throw new Error("ProjectStorage has not been initialized.");
  }

  async getDirectory(pathParts, create) {
    let directory = this.root;
    for (const part of pathParts) {
      directory = await directory.getDirectoryHandle(part, { create });
    }
    return directory;
  }

  async writeText(path, content) {
    this.assertReady();
    const normalizedPath = normalizeProjectPath(path);
    const text = String(content ?? "");
    const bytes = new TextEncoder().encode(text).byteLength;
    if (bytes > this.maxFileBytes) {
      throw new RangeError("File exceeds the configured project storage size limit.");
    }

    const previous = this.writeQueues.get(normalizedPath) || Promise.resolve();
    const next = previous.catch(() => {}).then(async () => {
      if (this.backend === "indexeddb") {
        const transaction = this.database.transaction(this.storeName, "readwrite");
        transaction.objectStore(this.storeName).put(text, normalizedPath);
        await new Promise((resolve, reject) => {
          transaction.oncomplete = resolve;
          transaction.onerror = () => reject(transaction.error || new Error("Project write failed."));
          transaction.onabort = () => reject(transaction.error || new Error("Project write was aborted."));
        });
        return;
      }

      const parts = normalizedPath.split("/");
      const directory = await this.getDirectory(parts.slice(0, -1), true);
      const fileHandle = await directory.getFileHandle(parts[parts.length - 1], { create: true });
      const writable = await fileHandle.createWritable({ keepExistingData: false });
      try {
        await writable.write(text);
        await writable.close();
      } catch (error) {
        await writable.abort().catch(() => {});
        throw error;
      }
    });

    this.writeQueues.set(normalizedPath, next);
    try {
      await next;
    } finally {
      if (this.writeQueues.get(normalizedPath) === next) {
        this.writeQueues.delete(normalizedPath);
      }
    }
  }

  async readText(path) {
    this.assertReady();
    const normalizedPath = normalizeProjectPath(path);

    if (this.backend === "indexeddb") {
      const transaction = this.database.transaction(this.storeName, "readonly");
      const result = await requestResult(transaction.objectStore(this.storeName).get(normalizedPath));
      return typeof result === "string" ? result : null;
    }

    const parts = normalizedPath.split("/");
    try {
      const directory = await this.getDirectory(parts.slice(0, -1), false);
      const fileHandle = await directory.getFileHandle(parts[parts.length - 1], { create: false });
      const file = await fileHandle.getFile();
      return await file.text();
    } catch (error) {
      if (error?.name === "NotFoundError") return null;
      throw error;
    }
  }

  async remove(path) {
    this.assertReady();
    const normalizedPath = normalizeProjectPath(path);

    if (this.backend === "indexeddb") {
      const transaction = this.database.transaction(this.storeName, "readwrite");
      transaction.objectStore(this.storeName).delete(normalizedPath);
      await new Promise((resolve, reject) => {
        transaction.oncomplete = resolve;
        transaction.onerror = () => reject(transaction.error || new Error("Project delete failed."));
        transaction.onabort = () => reject(transaction.error || new Error("Project delete was aborted."));
      });
      return;
    }

    const parts = normalizedPath.split("/");
    const directory = await this.getDirectory(parts.slice(0, -1), false);
    await directory.removeEntry(parts[parts.length - 1]);
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.database?.close();
    this.database = null;
    this.root = null;
    this.writeQueues.clear();
  }
}
