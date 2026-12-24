const VALID_STATES = new Set(["stopped", "running", "paused"]);

export class RuntimeController {
  constructor(engine, options = {}) {
    if (!engine || typeof engine.setPreviewState !== "function") {
      throw new TypeError("RuntimeController requires an engine with setPreviewState().");
    }
    this.engine = engine;
    this.state = "stopped";
    this.listeners = new Set();
    this.onChange = typeof options.onChange === "function" ? options.onChange : () => {};
  }

  subscribe(listener) {
    if (typeof listener !== "function") throw new TypeError("listener must be a function.");
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  publish() {
    const snapshot = { state: this.state };
    this.onChange(snapshot);
    for (const listener of [...this.listeners]) listener(snapshot);
  }

  transition(nextState) {
    if (!VALID_STATES.has(nextState)) {
      throw new TypeError("Invalid runtime preview state.");
    }
    if (this.state === nextState) return false;
    this.engine.setPreviewState(nextState);
    this.state = nextState;
    this.publish();
    return true;
  }

  play() {
    if (this.state === "running") return false;
    return this.transition("running");
  }

  pause() {
    if (this.state !== "running") return false;
    return this.transition("paused");
  }

  stop() {
    if (this.state === "stopped") return false;
    return this.transition("stopped");
  }

  toggle() {
    return this.state === "running" ? this.stop() : this.play();
  }

  dispose() {
    this.stop();
    this.listeners.clear();
    this.engine = null;
  }
}
