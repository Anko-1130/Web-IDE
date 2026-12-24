export class EditorDocument {
  constructor(initialValue = "", options = {}) {
    this.maxHistory = Math.max(2, options.maxHistory ?? 100);
    this.maxBytes = Math.max(1024, options.maxBytes ?? 10 * 1024 * 1024);
    this.maxHistoryBytes = Math.max(1, options.maxHistoryBytes ?? 32 * 1024 * 1024);
    this.groupDelayMs = Math.max(0, options.groupDelayMs ?? 700);
    this.value = String(initialValue ?? "");
    this.version = 0;
    this.savedValue = this.value;
    this.history = [this.value];
    this.historyBytes = new TextEncoder().encode(this.value).byteLength;
    this.historyIndex = 0;
    this.lastEditAt = 0;
    this.listeners = new Set();
  }

  get dirty() {
    return this.value !== this.savedValue;
  }

  get canUndo() {
    return this.historyIndex > 0;
  }

  get canRedo() {
    return this.historyIndex < this.history.length - 1;
  }

  subscribe(listener) {
    if (typeof listener !== "function") throw new TypeError("listener must be a function.");
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit(reason) {
    const event = {
      value: this.value,
      version: this.version,
      dirty: this.dirty,
      reason
    };
    for (const listener of [...this.listeners]) listener(event);
  }

  setValue(nextValue, options = {}) {
    const next = String(nextValue ?? "");
    if (next === this.value) return false;

    const byteLength = new TextEncoder().encode(next).byteLength;
    if (byteLength > this.maxBytes) {
      throw new RangeError("Document exceeds the configured editor size limit.");
    }

    const record = options.record !== false;
    const now = Number.isFinite(options.timestamp) ? options.timestamp : Date.now();
    this.value = next;
    this.version++;

    if (record) {
      if (this.historyIndex < this.history.length - 1) {
        const removed = this.history.splice(this.historyIndex + 1);
        for (const entry of removed) this.historyBytes -= new TextEncoder().encode(entry).byteLength;
      }
      const withinTypingGroup = this.historyIndex > 0 &&
        now - this.lastEditAt <= this.groupDelayMs;
      if (withinTypingGroup) {
        const previousBytes = new TextEncoder().encode(this.history[this.historyIndex]).byteLength;
        this.historyBytes += byteLength - previousBytes;
        this.history[this.historyIndex] = next;
      } else {
        this.history.push(next);
        this.historyBytes += byteLength;
        this.historyIndex++;
      }
      while (this.history.length > 1 &&
        (this.history.length > this.maxHistory || this.historyBytes > this.maxHistoryBytes)) {
        const removed = this.history.shift();
        this.historyBytes -= new TextEncoder().encode(removed).byteLength;
        this.historyIndex = Math.max(0, this.historyIndex - 1);
      }
      this.lastEditAt = now;
    }

    this.emit(options.reason || "edit");
    return true;
  }

  replaceFromStorage(value) {
    this.value = String(value ?? "");
    this.version++;
    this.history = [this.value];
    this.historyBytes = new TextEncoder().encode(this.value).byteLength;
    this.historyIndex = 0;
    this.lastEditAt = 0;
    this.savedValue = this.value;
    this.emit("restore");
  }

  markSaved() {
    this.savedValue = this.value;
    this.emit("saved");
  }

  undo() {
    if (!this.canUndo) return false;
    this.historyIndex--;
    this.value = this.history[this.historyIndex];
    this.version++;
    this.lastEditAt = 0;
    this.emit("undo");
    return true;
  }

  redo() {
    if (!this.canRedo) return false;
    this.historyIndex++;
    this.value = this.history[this.historyIndex];
    this.version++;
    this.lastEditAt = 0;
    this.emit("redo");
    return true;
  }
}
