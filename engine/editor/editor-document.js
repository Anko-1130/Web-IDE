export class EditorDocument {
  constructor(initialValue = "", options = {}) {
    this.maxHistory = Math.max(2, options.maxHistory ?? 100);
    this.maxBytes = Math.max(1024, options.maxBytes ?? 10 * 1024 * 1024);
    this.groupDelayMs = Math.max(0, options.groupDelayMs ?? 700);
    this.value = String(initialValue ?? "");
    this.version = 0;
    this.savedValue = this.value;
    this.history = [this.value];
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
        this.history.splice(this.historyIndex + 1);
      }
      const withinTypingGroup = this.historyIndex > 0 &&
        now - this.lastEditAt <= this.groupDelayMs;
      if (withinTypingGroup) {
        this.history[this.historyIndex] = next;
      } else {
        this.history.push(next);
        this.historyIndex++;
      }
      if (this.history.length > this.maxHistory) {
        const excess = this.history.length - this.maxHistory;
        this.history.splice(0, excess);
        this.historyIndex = Math.max(0, this.historyIndex - excess);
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
