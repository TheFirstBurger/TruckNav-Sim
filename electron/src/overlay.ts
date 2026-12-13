import { app, BrowserWindow, globalShortcut, ipcMain, screen, shell } from "electron";
import { appendFileSync, existsSync, statSync, writeFileSync } from "fs";
import { join } from "path";
import { getSettings, saveSettings } from "./settingsManager";
import { sanitizeOverlayState, type OverlayState } from "./overlayState";

const BASE_WIDTH = 360;
const BASE_HEIGHT = 170;
const MIN_SCALE = 0.7;
const MAX_SCALE = 1.8;

interface OverlayOptions {
    /** e.g. http://127.0.0.1:8628 (the local web server) */
    url: string;
    preloadPath: string;
    getMainWindow: () => BrowserWindow | null;
}

let opts: OverlayOptions | null = null;
let win: BrowserWindow | null = null;
let locked = true;
let lastState: OverlayState | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

// The app window can send many updates per second; the overlay only needs a few.
const MIN_FLUSH_MS = 200;
let lastFlush = 0;
let dirty = false;
let flushTimer: ReturnType<typeof setTimeout> | null = null;

function flush() {
    flushTimer = null;
    if (!dirty || !lastState) return;
    if (!win || win.isDestroyed() || win.webContents.isLoading()) return;
    dirty = false;
    lastFlush = Date.now();
    win.webContents.send("overlay-state", lastState);
}

function scheduleFlush() {
    dirty = true;
    const wait = MIN_FLUSH_MS - (Date.now() - lastFlush);
    if (wait <= 0) flush();
    else if (!flushTimer) flushTimer = setTimeout(flush, wait);
}

function cancelFlush() {
    if (flushTimer) clearTimeout(flushTimer);
    flushTimer = null;
    dirty = false;
}

// ---- tiny diagnostics log (%APPDATA%\\TruckNav\\overlay.log) -------------------------
function logPath(): string {
    return join(app.getPath("userData"), "overlay.log");
}

function log(message: string) {
    try {
        appendFileSync(logPath(), `${new Date().toISOString()} ${message}\n`);
    } catch {
        /* logging must never break the app */
    }
}

export function openOverlayLog() {
    if (!existsSync(logPath())) log("(log created)");
    shell.openPath(logPath());
}

const clampScale = (s: number) =>
    Math.min(MAX_SCALE, Math.max(MIN_SCALE, Number.isFinite(s) ? s : 1));

function currentScale(): number {
    return clampScale(getSettings().overlayScale);
}

function sizeFor(scale: number) {
    return {
        width: Math.round(BASE_WIDTH * scale),
        height: Math.round(BASE_HEIGHT * scale),
    };
}

function positionIsVisible(x: number, y: number, w: number, h: number) {
    return screen.getAllDisplays().some((d) => {
        const b = d.workArea;
        return x + w > b.x + 20 && x < b.x + b.width - 20 && y + h > b.y && y < b.y + b.height - 20;
    });
}

function initialBounds() {
    const { width, height } = sizeFor(currentScale());
    const saved = getSettings().overlayPosition;
    if (saved && positionIsVisible(saved.x, saved.y, width, height)) {
        return { x: saved.x, y: saved.y, width, height };
    }
    const area = screen.getPrimaryDisplay().workArea;
    return {
        x: Math.round(area.x + (area.width - width) / 2),
        y: area.y + 20,
        width,
        height,
    };
}

function applyLock() {
    if (!win || win.isDestroyed()) return;
    // Locked: click-through and never steals focus from the game.
    // No `forward: true`: on Windows that makes Electron watch every mouse movement
    // system-wide (to deliver hover events), which a click-through HUD doesn't need.
    win.setIgnoreMouseEvents(locked);
    win.setFocusable(!locked);
    if (locked) win.blur();
    win.webContents.send("overlay-locked", locked);
}

function createWindow() {
    if (!opts || (win && !win.isDestroyed())) return;

    win = new BrowserWindow({
        ...initialBounds(),
        frame: false,
        transparent: true,
        backgroundColor: "#00000000",
        hasShadow: false,
        alwaysOnTop: true,
        skipTaskbar: true,
        focusable: false,
        resizable: false, // transparent windows can't be resized reliably on Windows; use the scale shortcuts
        maximizable: false,
        minimizable: false,
        fullscreenable: false,
        show: false,
        webPreferences: {
            preload: opts.preloadPath,
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            // Own in-memory session: the app-wide CSP hook (default session) only
            // allows capacitor-electron:// and would block this page's scripts.
            partition: "overlay",
            backgroundThrottling: false,
        },
    });

    // "screen-saver" level keeps it above borderless-fullscreen games.
    win.setAlwaysOnTop(true, "screen-saver");

    // Hardening: this window only ever shows our own overlay page.
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (e) => e.preventDefault());

    win.webContents.on("did-fail-load", (_e, code, description, url) =>
        log(`LOAD FAILED code=${code} "${description}" url=${url}`),
    );
    win.webContents.on("preload-error", (_e, file, error) =>
        log(`PRELOAD ERROR ${file}: ${error?.message ?? error}`),
    );
    win.webContents.on("render-process-gone", (_e, details) =>
        log(`renderer gone: ${details.reason}`),
    );
    win.webContents.on("console-message", (_e, level, message) => {
        if (level >= 2) log(`page console [${level}]: ${message}`);
    });

    win.webContents.on("did-finish-load", () => {
        log("page loaded, showing overlay");
        if (!win || win.isDestroyed()) return;
        win.webContents.setZoomFactor(currentScale());
        applyLock();
        if (lastState) {
            win.webContents.send("overlay-state", lastState);
            lastFlush = Date.now();
            dirty = false;
        }
        win.showInactive();
    });

    win.on("moved", () => {
        if (saveTimer) clearTimeout(saveTimer);
        saveTimer = setTimeout(() => {
            if (!win || win.isDestroyed()) return;
            const [x, y] = win.getPosition();
            saveSettings({ ...getSettings(), overlayPosition: { x, y } });
        }, 400);
    });

    win.on("closed", () => {
        win = null;
    });

    const target = `${opts.url}/overlay/index.html`;
    log(`creating overlay window, loading ${target}`);
    win.loadURL(target).catch((err) => log(`loadURL rejected: ${err}`));
}

export function setOverlayEnabled(enabled: boolean) {
    if (enabled) {
        createWindow();
    } else if (win && !win.isDestroyed()) {
        // destroy(), not close(): index.ts intercepts every window's "close" event
        // (so the main window hides to the tray), which would only HIDE the overlay and
        // leave a stale window behind that the next toggle mistakes for "still open".
        win.destroy();
        win = null;
        cancelFlush();
    }
}

export function toggleOverlay() {
    const next = !(win && !win.isDestroyed());
    setOverlayEnabled(next);
    const settings = { ...getSettings(), overlayEnabled: next };
    saveSettings(settings);

    // The hotkey/tray bypass the settings UI, so tell the app window to refresh its switches.
    const main = opts?.getMainWindow();
    if (main && !main.isDestroyed() && !main.webContents.isDestroyed()) {
        main.webContents.send("settings-updated", settings);
    }
}

export function toggleOverlayLock() {
    locked = !locked;
    applyLock();
}

function changeScale(delta: number) {
    const scale = clampScale(Math.round((currentScale() + delta) * 100) / 100);
    saveSettings({ ...getSettings(), overlayScale: scale });
    if (win && !win.isDestroyed()) {
        const { width, height } = sizeFor(scale);
        win.setContentSize(width, height);
        win.webContents.setZoomFactor(scale);
    }
}

export function initOverlay(options: OverlayOptions) {
    opts = options;

    try {
        if (existsSync(logPath()) && statSync(logPath()).size > 200_000) {
            writeFileSync(logPath(), "");
        }
    } catch {
        /* ignore */
    }
    log(`init: url=${options.url} preload=${options.preloadPath}`);

    let statesSeen = 0;
    ipcMain.on("overlay-state", (event, raw) => {
        // Only the main TruckNav window may drive the overlay.
        const main = opts?.getMainWindow();
        if (!main || event.sender !== main.webContents) {
            if (statesSeen === 0) log("state ignored: sender is not the main window");
            return;
        }

        const state = sanitizeOverlayState(raw);
        if (!state) return;
        if (statesSeen++ === 0) log("first state received from main window");
        lastState = state;
        scheduleFlush();
    });

    // Best effort: a shortcut already taken by another app just won't register.
    const shortcuts: [string, () => void][] = [
        ["CommandOrControl+Alt+O", toggleOverlay],
        ["CommandOrControl+Alt+L", toggleOverlayLock],
        ["CommandOrControl+Alt+Plus", () => changeScale(0.1)],
        ["CommandOrControl+Alt+-", () => changeScale(-0.1)],
    ];
    for (const [accelerator, handler] of shortcuts) {
        const ok = globalShortcut.register(accelerator, handler);
        log(`shortcut ${accelerator}: ${ok ? "registered" : "FAILED (already in use?)"}`);
    }

    if (getSettings().overlayEnabled) setOverlayEnabled(true);
}

export function destroyOverlay() {
    globalShortcut.unregister("CommandOrControl+Alt+O");
    globalShortcut.unregister("CommandOrControl+Alt+L");
    globalShortcut.unregister("CommandOrControl+Alt+Plus");
    globalShortcut.unregister("CommandOrControl+Alt+-");
    cancelFlush();
    if (win && !win.isDestroyed()) win.destroy();
    win = null;
}
