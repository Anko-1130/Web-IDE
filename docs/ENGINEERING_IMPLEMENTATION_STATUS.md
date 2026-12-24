# Engineering implementation status

This branch adds a first implementation pass for the editor/runtime issues identified during review. The notes below distinguish shipped foundations from capabilities that still require a real language runtime, browser test environment, or device-level validation.

## Implemented in this branch

### Editor core and source analysis
- EditorDocument owns the active document value, version, dirty state, bounded edit history, grouped typing, undo, and redo.
- EditorAnalysisService sends document snapshots to a module Worker when Worker is available.
- Responses carry a per-document version. Results from older versions are discarded.
- Worker construction/runtime failures fall back to an asynchronous main-thread analysis path.
- The current scanner recognizes common JavaScript/TypeScript lexical forms, comments, strings, regular-expression literals, delimiters, TODO and FIXME markers.
- Highlighting escapes source text before writing markup and is throttled to one animation frame. Very large documents fall back to plain text rendering.

### Diagnostics and editor usability
- Diagnostics are displayed in a Problems dock panel and are navigable to the reported source location.
- The editor reports cursor line and column and tracks saved/unsaved state.
- Undo/redo buttons and Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z, Ctrl/Cmd+Y are wired to the document model.

### Persistence
- ProjectStorage uses OPFS where available and IndexedDB as a fallback.
- Project paths reject absolute paths, traversal segments, empty path segments, backslashes, NUL and colon characters.
- File writes have a configurable size limit and are serialized per path.
- The current UI persists the open Scripts/PlayerController.ts document and restores it at startup. The storage API can address multiple project paths, but project-tree import/export and directory synchronization are not implemented yet.

### Scene preview controls
- Play, Pause, Resume and Stop now control the renderer preview clock.
- Scene objects with time-based rotation pause when paused and reset when stopped.
- This is a scene preview clock, not a TypeScript compiler or arbitrary user-script execution runtime.

### Graphics profiling
- WebGL2 optionally uses EXT_disjoint_timer_query_webgl2 to collect GPU elapsed time without synchronously waiting for the GPU.
- Disjoint samples are discarded and query count is bounded.
- GPU time is displayed when supported. Unsupported devices show no GPU timing sample.
- WebGPU timestamp-query support has not been implemented in this pass.

## Known limitations / follow-up work

### Language intelligence
The current language service is a local lexical helper, not a complete TypeScript compiler or an LSP server. A basic completion popup (Ctrl/Cmd+Space), hover title, Ctrl/Cmd-click definition lookup, F2 lexical rename and Shift+Alt+F whitespace formatter are wired into the editor. Completion candidates, hover help, lexical references/rename, simple definition lookup and formatting do not yet have project-wide semantic information. Rename is file-local and lexical; it is not type-safe or project-wide. The delimiter scanner is intentionally not a full parser and can report false positives for complex language constructs.

Next step: select and integrate a TypeScript language service or a server implementation behind a transport abstraction; then wire LSP lifecycle, document synchronization, completion, hover, definition, references, rename, formatting, cancellation and multi-file diagnostics.

### Runtime and security boundary
The Play controls currently drive the renderer preview clock only. User code is not compiled or evaluated. Do not add eval, new Function, or direct execution in the IDE page. Before user scripts are executed, introduce an isolated runtime on a separate origin or equivalently hardened sandbox, with a restrictive CSP, a minimal sandbox allowlist, validated message schemas, resource/time limits and no implicit access to editor storage or credentials. An iframe using the same origin or combining allow-scripts with allow-same-origin is not an acceptable security boundary for untrusted code.

### GPU profiling
WebGL2 timer queries are optional and device-dependent. WebGPU timestamp queries still need adapter feature negotiation, query-set/buffer lifecycle, async readback, disjoint/loss handling and browser testing.

### Quality assurance
Node unit tests have been added, but this branch has not been executed in a local browser or on physical GPU devices. Browser interaction tests, WebGL2/WebGPU integration tests, mobile long-session tests and screenshot-based visual regression still need a browser automation environment and stable CI runners.

## Validation

Run npm test with Node.js 20 or later. The test suite covers lexical edge cases, diagnostic positions, editor history/limits, language helper behavior, project path safety, Worker fallback/version ordering and preview state transitions.

A green Node test suite does not prove browser Worker loading, OPFS availability, IndexedDB quota behavior, WebGL extension availability, WebGPU pipeline validity, mobile touch behavior or visual layout stability. Those require browser/device-level tests.