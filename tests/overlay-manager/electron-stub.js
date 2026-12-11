import { EventEmitter } from "node:events";
import os from "node:os"; import fs from "node:fs"; import path from "node:path";
export const calls = { windows: [], shortcuts: new Map(), ipc: new EventEmitter(), opened: [] };
const userData = fs.mkdtempSync(path.join(os.tmpdir(), "tn-"));
const appListeners = {};
export const app = { getPath: () => userData, getAppPath: () => "/app", isQuitting: false, on: (ev, fn) => (appListeners[ev] ||= []).push(fn) };
export const shell = { openPath: (p) => calls.opened.push(p) };
export const screen = { getAllDisplays: () => [{ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }], getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }) };
export const globalShortcut = { register: (a, fn) => (calls.shortcuts.set(a, fn), true), unregister: (a) => calls.shortcuts.delete(a) };
export const ipcMain = { on: (ch, fn) => calls.ipc.on(ch, fn) };
export class BrowserWindow {
  constructor(opts) {
    this.opts = opts; this.log = []; this.destroyed = false; this.loadedUrl = null;
    this.wc = new EventEmitter(); this.wc.sent = [];
    Object.assign(this.wc, { send: (ch, d) => this.wc.sent.push([ch, d]), setZoomFactor() {}, isLoading: () => !this.loaded, setWindowOpenHandler() {} });
    this.webContents = this.wc; this.handlers = {}; this.hidden = false; calls.windows.push(this);
    (appListeners["browser-window-created"] || []).forEach((fn) => fn({}, this)); // like Electron does
  }
  loadURL(u) { this.loadedUrl = u; return Promise.resolve(); }
  on(ev, fn) { (this.handlers[ev] ||= []).push(fn); }
  emit(ev, ...a) { (this.handlers[ev] || []).forEach((fn) => fn(...a)); }
  hide() { this.hidden = true; this.log.push(["hide"]); }
  isDestroyed() { return this.destroyed; }
  setAlwaysOnTop(...a) { this.log.push(["setAlwaysOnTop", ...a]); }
  setIgnoreMouseEvents(...a) { this.log.push(["setIgnoreMouseEvents", ...a]); }
  setFocusable(v) { this.log.push(["setFocusable", v]); }
  blur() {} showInactive() { this.log.push(["showInactive"]); }
  getPosition() { return [100, 50]; } setContentSize() {}
  close() {
    let prevented = false;
    this.emit("close", { preventDefault: () => (prevented = true) });
    if (prevented) return;                       // real Electron: close is vetoed
    this.destroyed = true; this.emit("closed");
  }
  destroy() { this.destroyed = true; this.emit("closed"); } // real Electron: skips 'close'
  isVisibleNow() { return !this.destroyed && !this.hidden; }
}
