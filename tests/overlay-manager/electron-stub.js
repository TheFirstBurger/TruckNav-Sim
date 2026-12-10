import { EventEmitter } from "node:events";
import os from "node:os"; import fs from "node:fs"; import path from "node:path";
export const calls = { windows: [], shortcuts: new Map(), ipc: new EventEmitter(), opened: [] };
const userData = fs.mkdtempSync(path.join(os.tmpdir(), "tn-"));
export const app = { getPath: () => userData, getAppPath: () => "/app" };
export const shell = { openPath: (p) => calls.opened.push(p) };
export const screen = { getAllDisplays: () => [{ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }], getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }) };
export const globalShortcut = { register: (a, fn) => (calls.shortcuts.set(a, fn), true), unregister: (a) => calls.shortcuts.delete(a) };
export const ipcMain = { on: (ch, fn) => calls.ipc.on(ch, fn) };
export class BrowserWindow {
  constructor(opts) {
    this.opts = opts; this.log = []; this.destroyed = false; this.loadedUrl = null;
    this.wc = new EventEmitter(); this.wc.sent = [];
    Object.assign(this.wc, { send: (ch, d) => this.wc.sent.push([ch, d]), setZoomFactor() {}, isLoading: () => !this.loaded, setWindowOpenHandler() {} });
    this.webContents = this.wc; this.handlers = {}; calls.windows.push(this);
  }
  loadURL(u) { this.loadedUrl = u; return Promise.resolve(); }
  on(ev, fn) { this.handlers[ev] = fn; }
  isDestroyed() { return this.destroyed; }
  setAlwaysOnTop(...a) { this.log.push(["setAlwaysOnTop", ...a]); }
  setIgnoreMouseEvents(...a) { this.log.push(["setIgnoreMouseEvents", ...a]); }
  setFocusable(v) { this.log.push(["setFocusable", v]); }
  blur() {} showInactive() { this.log.push(["showInactive"]); }
  getPosition() { return [100, 50]; } setContentSize() {}
  close() { this.destroyed = true; this.handlers.closed?.(); } destroy() { this.destroyed = true; }
}
