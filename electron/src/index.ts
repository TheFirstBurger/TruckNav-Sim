import type { CapacitorElectronConfig } from "@capacitor-community/electron";
import {
    getCapacitorElectronConfig,
    setupElectronDeepLinking,
} from "@capacitor-community/electron";
import type { MenuItemConstructorOptions } from "electron";
import {
    app,
    BrowserWindow,
    dialog,
    ipcMain,
    MenuItem,
    powerSaveBlocker,
    shell,
} from "electron";
import electronIsDev from "electron-is-dev";
import unhandled from "electron-unhandled";
import express from "express";
import net from "net";

import {
    ElectronCapacitorApp,
    setupContentSecurityPolicy,
    setupReloadWatcher,
} from "./setup";
import path from "path";
import { hostname } from "os";
import {
    resolveMapPath,
    isAllowedDownloadUrl,
    checkMutationRequest,
} from "./mapSecurity";
import { spawn, spawnSync, ChildProcess } from "child_process";
import {
    copyFileSync,
    existsSync,
    mkdirSync,
    readFileSync,
    createWriteStream,
    rmSync,
    readdirSync,
} from "fs";
import * as dgram from "dgram";
import * as registry from "native-reg";

import { getSettings, saveSettings } from "./settingsManager";
import {
    initOverlay,
    setOverlayEnabled,
    toggleOverlay,
    toggleOverlayLock,
    destroyOverlay,
    openOverlayLog,
} from "./overlay";
import type { AppSettings } from "./settingsConstants";
import {
    clearDiscordRpc,
    destroyDiscordRpc,
    initDiscordRpc,
    setDiscordRpcEnabled,
    updateDiscordRpc,
} from "./discordRpc";
import axios from "axios";
import extract from "extract-zip";

const appSettings = getSettings();

let forceKeepHidden =
    appSettings.startMinimized || process.argv.includes("--hidden");
let isQuittingForRpcCleanup = false;

// Graceful handling of unhandled errors.
unhandled();

app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");

// Define our menu templates (these are optional)
const trayMenuTemplate: (MenuItemConstructorOptions | MenuItem)[] = [
    new MenuItem({
        label: "Show App",
        click: () => {
            forceKeepHidden = false;
            const win = myCapacitorApp.getMainWindow();
            if (win) {
                if (win.isMinimized()) win.restore();
                win.show();
                win.focus();
            }
        },
    }),
    new MenuItem({ type: "separator" }),
    new MenuItem({
        label: "Toggle GPS Overlay (Ctrl+Alt+O)",
        click: () => toggleOverlay(),
    }),
    new MenuItem({
        label: "Lock / Unlock Overlay (Ctrl+Alt+L)",
        click: () => toggleOverlayLock(),
    }),
    new MenuItem({
        label: "Open Overlay Log",
        click: () => openOverlayLog(),
    }),
    new MenuItem({ type: "separator" }),
    new MenuItem({ label: "Quit App", role: "quit" }),
];

// Get Config options from capacitor.config
const capacitorFileConfig: CapacitorElectronConfig =
    getCapacitorElectronConfig();

if (forceKeepHidden) {
    if (!capacitorFileConfig.electron) capacitorFileConfig.electron = {};
    (capacitorFileConfig.electron as any).hideMainWindowOnLaunch = true;
    (capacitorFileConfig.electron as any).splashScreenEnabled = false;

    (capacitorFileConfig.electron as any).windowOptions = {
        ...(capacitorFileConfig.electron as any).windowOptions,
        show: false,
    };
}

// Initialize our app. You can pass menu templates into the app here.
const myCapacitorApp = new ElectronCapacitorApp(
    capacitorFileConfig,
    trayMenuTemplate,
    [],
);

// If deeplinking is enabled then we will set it up here.
if (capacitorFileConfig.electron?.deepLinkingEnabled) {
    setupElectronDeepLinking(myCapacitorApp, {
        customProtocol:
            capacitorFileConfig.electron.deepLinkingCustomProtocol ??
            "mycapacitorapp",
    });
}

// If we are in Dev mode, use the file watcher components.
if (electronIsDev) {
    setupReloadWatcher(myCapacitorApp);
}

app.on("browser-window-created", (_, window) => {
    window.webContents.on("before-input-event", (event, input) => {
        if (input.key === "F11") {
            const isFs = window.isFullScreen();

            if (isFs) {
                window.setFullScreen(false);
                window.maximize();
                window.setResizable(true);
                event.preventDefault();
            } else {
                window.setResizable(true);
                window.setFullScreen(true);
            }

            event.preventDefault();
        }

        if (input.key === "Escape" && window.isFullScreen()) {
            window.setFullScreen(false);
            window.maximize();
            window.setResizable(true);
            event.preventDefault();
        }
    });

    const originalShow = window.show.bind(window);
    window.show = () => {
        if (forceKeepHidden) return;

        originalShow();
    };

    window.on("close", (event: any) => {
        if (!(app as any).isQuitting) {
            event.preventDefault();
            window.hide();
        }
    });

    window.on("show", () => {
        window.webContents.setBackgroundThrottling(false);
    });

    window.on("hide", () => {
        window.webContents.setBackgroundThrottling(true);
    });

    window.webContents.on("did-finish-load", () => {
        window.webContents.setBackgroundThrottling(
            forceKeepHidden || !window.isVisible(),
        );
    });

    (window as any).on("minimize", (event: any) => {
        if (event && event.preventDefault) {
            event.preventDefault();
        }
        window.hide();
    });
});

const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
    app.quit();
} else {
    app.on("second-instance", () => {
        forceKeepHidden = false;
        const win = myCapacitorApp.getMainWindow();
        if (win) {
            if (win.isMinimized()) win.restore();
            win.show();
            win.focus();
        }
    });

    // Run Application
    (async () => {
        try {
            await app.whenReady();
            powerSaveBlocker.start("prevent-app-suspension");

            startTelemetryServer();
            const webPort: number = await startWebServer();
            setupContentSecurityPolicy(myCapacitorApp.getCustomURLScheme());
            initOverlay({
                url: `http://127.0.0.1:${webPort}`,
                preloadPath: path.join(
                    app.getAppPath(),
                    "build",
                    "src",
                    "overlay-preload.js",
                ),
                getMainWindow: () => myCapacitorApp.getMainWindow(),
            });
            if (appSettings.rpcEnabled) {
                await initDiscordRpc();
            }

            await myCapacitorApp.init();

            const tray = (myCapacitorApp as any).TrayIcon;

            if (tray) {
                tray.removeAllListeners("click");
                tray.removeAllListeners("double-click");

                const toggleAppWindow = () => {
                    forceKeepHidden = false;

                    const win = myCapacitorApp.getMainWindow();
                    if (win) {
                        if (win.isVisible() && !win.isMinimized()) {
                            win.hide();
                        } else {
                            if (win.isMinimized()) win.restore();
                            win.show();
                            win.focus();
                        }
                    }
                };

                tray.on("click", toggleAppWindow);
                tray.on("double-click", toggleAppWindow);
            }
        } catch (e) {
            console.error("Failed to init app", e);
        }
    })();
}

app.on("before-quit", function (event) {
    if (!isQuittingForRpcCleanup) {
        event.preventDefault();
        isQuittingForRpcCleanup = true;
        (app as any).isQuitting = true;
        killTelemetry();

        destroyDiscordRpc()
            .catch(() => {})
            .finally(() => {
                app.quit();
            });

        return;
    }

    (app as any).isQuitting = true;
    destroyOverlay();
    killTelemetry();
});

// Handle when all of our windows are close (platforms have their own expectations).
app.on("window-all-closed", function () {
    // On OS X it is common for applications and their menu bar
    // to stay active until the user quits explicitly with Cmd + Q
});

// When the dock icon is clicked.
app.on("activate", async function () {
    forceKeepHidden = false;
    const win = myCapacitorApp.getMainWindow();
    if (win && win.isDestroyed()) {
        await myCapacitorApp.init();
    } else if (win) {
        win.show();
    }
});

// --- Custom Functions ---

/**
 * Retrieves the local Steam installation path.
 * Defaults to the standard Program Files directory if the path cannot be located in the system registry.
 * @returns {string} The normalized steam path (e.g "C:\Games\Steam")
 */
async function getSteamPath() {
    let steamPath = "C:\\Program Files (x86)\\Steam";

    try {
        // Steam usually stores the path inside HKCU for the current user
        const key = registry.openKey(
            registry.HKCU,
            "Software\\Valve\\Steam",
            registry.Access.READ,
        );

        if (key) {
            const value = registry.getValue(key, null, "SteamPath");
            if (typeof value === "string") {
                // Ensure slashes are consistent with Windows standards
                steamPath = value.replace(/\//g, "\\");
            }

            registry.closeKey(key);
        }
    } catch (e) {
        return "C:\\Program Files (x86)\\Steam";
    }

    return steamPath;
}

const exeName = "TruckNavTelemetry.exe";
let telemetryProcess: ChildProcess | null = null;

async function startTelemetryServer() {
    try {
        const serverPath = app.isPackaged
            ? path.join(process.resourcesPath, "bin", exeName)
            : path.join(app.getAppPath(), "bin", exeName);

        if (!existsSync(serverPath)) {
            dialog.showErrorBox(
                "DEBUG: Path Error",
                `Telemetry .exe NOT found at:\n${serverPath}`,
            );
            return;
        }

        killTelemetry();
        const serverDir = path.dirname(serverPath);

        const logPath = path.join(
            app.getPath("userData"),
            "telemetry-crash-log.txt",
        );
        const logStream = createWriteStream(logPath, { flags: "w" });

        logStream.write(`\n\n--- App Boot: ${new Date().toISOString()} ---\n`);
        logStream.write(`Path: ${serverPath}\nPackaged: ${app.isPackaged}\n\n`);

        telemetryProcess = spawn(serverPath, [], {
            cwd: serverDir,
            windowsHide: true,
        });

        telemetryProcess.stdout?.pipe(logStream);
        telemetryProcess.stderr?.pipe(logStream);

        telemetryProcess.on("error", (err: any) => {
            logStream.write(
                `[FATAL ERROR]: Failed to start process: ${err.message}\n`,
            );
        });

        telemetryProcess.on("close", (code: number) => {
            logStream.write(
                `[INFO]: Server process exited with code ${code}\n`,
            );
            telemetryProcess = null;
        });
    } catch (globalError) {
        console.error("Failed to start telemetry server:", globalError);
    }
}

const killTelemetry = () => {
    console.log("[Telemetry] Cleaning up background processes...");

    if (telemetryProcess) {
        try {
            telemetryProcess.kill();
        } catch (e) {}
        telemetryProcess = null;
    }

    try {
        spawnSync("taskkill", ["/F", "/IM", exeName, "/T"], {
            stdio: "ignore",
            windowsHide: true,
        });
    } catch (e) {}
};

let currentDownloadProgress = 0;

function mapsRootDir() {
    return path.join(app.getPath("userData"), "maps");
}

async function checkMapExists(mapId: string) {
    const mapFolder = resolveMapPath(mapsRootDir(), mapId);
    return mapFolder !== null && existsSync(mapFolder);
}
async function removeMap(mapId: string) {
    const mapFolder = resolveMapPath(mapsRootDir(), mapId);
    if (!mapFolder) {
        console.error("Refusing to uninstall invalid map id:", mapId);
        return false;
    }
    if (existsSync(mapFolder)) {
        rmSync(mapFolder, { recursive: true, force: true });
    }
    return true;
}
async function handleMapDownload(mapId: string, url: string, event?: any) {
    const mapsDir = mapsRootDir();
    if (!existsSync(mapsDir)) mkdirSync(mapsDir, { recursive: true });

    const extractPath = resolveMapPath(mapsDir, mapId);
    if (!extractPath) {
        console.error("Refusing map download with invalid map id:", mapId);
        return false;
    }
    if (!isAllowedDownloadUrl(url)) {
        console.error("Refusing map download from a non-allowed URL:", url);
        return false;
    }
    const zipPath = `${extractPath}.zip`;

    try {
        currentDownloadProgress = 0;
        const response = await axios({
            url,
            method: "GET",
            responseType: "stream",
            // Redirects (e.g. GitHub -> its CDN) must stay on https.
            beforeRedirect: (options: any) => {
                if (options?.protocol && options.protocol !== "https:") {
                    throw new Error("Refusing non-https redirect");
                }
            },
            headers: {
                "User-Agent":
                    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
                "Accept-Encoding": "identity",
            },
        });

        const totalLength = parseInt(
            String(response.headers["content-length"] || "0"),
            10,
        );
        let downloadedBytes = 0;

        const writer = createWriteStream(zipPath);
        response.data.pipe(writer);

        response.data.on("data", (chunk: any) => {
            downloadedBytes += chunk.length;

            if (totalLength > 0) {
                currentDownloadProgress = Math.round(
                    (downloadedBytes / totalLength) * 100,
                );
            } else {
                currentDownloadProgress = -1;
            }

            if (event) {
                event.sender.send(
                    "map-download-progress",
                    currentDownloadProgress,
                );
            }
        });

        await new Promise((resolve, reject) => {
            writer.on("finish", resolve);
            writer.on("error", reject);
        });

        await extract(zipPath, { dir: extractPath });
        rmSync(zipPath, { force: true });
        currentDownloadProgress = 0;
        return true;
    } catch (e) {
        console.error("Map download failed:", e);
        currentDownloadProgress = 0;
        return false;
    }
}

const currentPort = { value: 0 };
async function startWebServer(): Promise<number> {
    const server = express();

    server.use(express.json());
    server.use((req, res, next) => {
        res.setHeader("Access-Control-Allow-Origin", "*");
        res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
        res.setHeader("Access-Control-Allow-Headers", "*");
        res.setHeader(
            "Access-Control-Expose-Headers",
            "Content-Length, Content-Range",
        );
        if (req.method === "OPTIONS") return res.sendStatus(200);
        next();
    });

    server.get("/api/map-status/:mapId", async (req, res) => {
        res.json({ downloaded: await checkMapExists(req.params.mapId) });
    });

    server.get("/api/download-progress", (req, res) => {
        res.json({ progress: currentDownloadProgress });
    });

    // Only the app's own page (or a non-browser tool) may change state; see mapSecurity.ts.
    const mutationGuard = (req: any, res: any, next: any) => {
        const check = checkMutationRequest(
            req.headers,
            hostname(),
            app.isPackaged ? [] : ["http://localhost:3000"], // nuxt dev server
        );
        if (!check.ok) {
            console.warn("Blocked map request:", check.reason);
            return res.status(403).json({ success: false });
        }
        next();
    };

    server.post("/api/download-map", mutationGuard, async (req, res) => {
        const success = await handleMapDownload(req.body.mapId, req.body.url);

        res.json({ success });
    });

    server.post("/api/uninstall-map", mutationGuard, async (req, res) => {
        const success = await removeMap(req.body.mapId);
        res.json({ success });
    });

    currentPort.value = await getAvailablePort(8628);
    const webDir = app.isPackaged
        ? path.join(process.resourcesPath, "app.asar", "app")
        : path.join(app.getAppPath(), "app");

    server.use(express.static(webDir));

    const mapsDir = path.join(app.getPath("userData"), "maps");
    if (!existsSync(mapsDir)) mkdirSync(mapsDir, { recursive: true });
    server.use("/maps", express.static(mapsDir));

    server.get("/*splat", (_req, res) => {
        res.sendFile(path.join(webDir, "index.html"));
    });

    await new Promise<void>((resolve) => {
        const httpServer = server.listen(currentPort.value, "0.0.0.0", () =>
            resolve(),
        );
        httpServer.once("error", (err) => {
            console.error("Web server failed to start:", err);
            resolve(); // keep the rest of app startup unchanged on failure
        });
    });

    return currentPort.value;
}

async function getAvailablePort(startingPort: number): Promise<number> {
    return new Promise((resolve) => {
        const server = net.createServer();

        server.once("error", (err: any) => {
            if (err.code === "EADDRINUSE") {
                resolve(getAvailablePort(startingPort + 1));
            } else {
                console.error("Unexpected server error:", err);
            }
        });

        server.listen(startingPort, "0.0.0.0", () => {
            const address = server.address();
            if (address && typeof address !== "string") {
                const port = address.port;
                server.close();
                console.log(`Port ${port} confirmed available.`);
                resolve(port);
            }
        });
    });
}

/**
 * Ipc Handlers
 */
ipcMain.handle("get-settings", () => {
    return getSettings();
});

ipcMain.handle(
    "update-setting",
    <K extends keyof AppSettings>(
        _event: any,
        key: K,
        value: AppSettings[K],
    ) => {
        const settings = getSettings();
        settings[key] = value;
        saveSettings(settings);

        if (key === "startWithWindows") {
            app.setLoginItemSettings({
                openAtLogin: value === true,
                path: app.getPath("exe"),
                args: ["--hidden"],
            });
        }

        if (key === "overlayEnabled") {
            setOverlayEnabled(Boolean(value));
        }

        if (key === "rpcEnabled") {
            return setDiscordRpcEnabled(Boolean(value)).then(() => {
                return settings;
            });
        }

        return settings;
    },
);

ipcMain.handle("get-local-port", () => {
    return currentPort.value;
});

ipcMain.handle("check-plugin-statuses", async () => {
    const steamRoot = await getSteamPath();
    const libraries = [steamRoot];
    const dllName = "scs-telemetry.dll";

    const vdfLocations = [
        path.join(steamRoot, "config", "libraryfolders.vdf"),
        path.join(steamRoot, "steamapps", "libraryfolders.vdf"),
    ];

    vdfLocations.forEach((vdfPath) => {
        if (existsSync(vdfPath)) {
            try {
                const content = readFileSync(vdfPath, "utf8");
                // Scan for matching paths. Find every line that has "path" + " " + "anything"
                const matches = content.match(/"path"\s+"([^"]+)"/g);
                if (matches) {
                    matches.forEach((m) => {
                        const match = m.match(/"path"\s+"([^"]+)"/);
                        if (match && match[1]) {
                            const cleanPath = match[1].replace(/\\\\/g, "\\");
                            if (!libraries.includes(cleanPath)) {
                                libraries.push(cleanPath);
                            }
                        }
                    });
                }
            } catch (e) {}
        }
    });

    const results = { ets2: false, ats: false };
    const games = [
        { key: "ets2", folder: "Euro Truck Simulator 2" },
        { key: "ats", folder: "American Truck Simulator" },
    ];

    libraries.forEach((lib) => {
        games.forEach((game) => {
            const gameBinPath = path.join(
                lib,
                lib.toLowerCase().includes("steamapps") ? "" : "steamapps",
                "common",
                game.folder,
                "bin",
                "win_x64",
            );

            const pluginFolder = path.join(gameBinPath, "plugins");
            const dllDest = path.join(pluginFolder, dllName);

            if (existsSync(gameBinPath)) {
                if (existsSync(dllDest)) {
                    results[game.key as "ets2" | "ats"] = true;
                } else {
                    try {
                        if (!existsSync(pluginFolder)) {
                            mkdirSync(pluginFolder, { recursive: true });
                        }

                        const dllSource = app.isPackaged
                            ? path.join(process.resourcesPath, "bin", dllName)
                            : path.join(app.getAppPath(), "bin", dllName);

                        if (existsSync(dllSource)) {
                            copyFileSync(dllSource, dllDest);
                            results[game.key as "ets2" | "ats"] = true;
                        }
                    } catch (err) {}
                }
            }
        });
    });

    return results;
});

ipcMain.handle("select-game-folder", async (event, gameName: string) => {
    const isAts = gameName.toUpperCase() === "ATS";
    const gameFolder = isAts
        ? "American Truck Simulator"
        : "Euro Truck Simulator 2";

    const steamRoot = await getSteamPath();
    const guessPlugins = path.join(
        steamRoot,
        "steamapps",
        "common",
        gameFolder,
        "bin",
        "win_x64",
        "plugins",
    );
    const guessBin = path.dirname(guessPlugins);

    let defaultPath = "scs-telemetry.dll";
    if (existsSync(guessPlugins)) {
        defaultPath = path.join(guessPlugins, "scs-telemetry.dll");
    } else if (existsSync(guessBin)) {
        defaultPath = path.join(guessBin, "scs-telemetry.dll");
    }

    const result = await dialog.showSaveDialog({
        title: `Install scs-telemetry.dll (${gameFolder}\\bin\\win_x64\\plugins)`,
        defaultPath,
        buttonLabel: "Install Plugin",
        filters: [
            { name: "Plugin DLL & Game EXE", extensions: ["dll", "exe"] },
            { name: "All Files", extensions: ["*"] },
        ],
    });

    if (result.canceled || !result.filePath) {
        return { success: false, message: "Cancelled" };
    }

    let targetDir = path.dirname(result.filePath);

    if (existsSync(path.join(targetDir, "bin", "win_x64"))) {
        targetDir = path.join(targetDir, "bin", "win_x64", "plugins");
    } else if (existsSync(path.join(targetDir, "win_x64"))) {
        targetDir = path.join(targetDir, "win_x64", "plugins");
    } else if (path.basename(targetDir).toLowerCase() !== "plugins") {
        targetDir = path.join(targetDir, "plugins");
    }

    try {
        if (!existsSync(targetDir)) {
            mkdirSync(targetDir, { recursive: true });
        }

        const dllSource = app.isPackaged
            ? path.join(process.resourcesPath, "bin", "scs-telemetry.dll")
            : path.join(app.getAppPath(), "bin", "scs-telemetry.dll");

        const dllDestination = path.join(targetDir, "scs-telemetry.dll");

        copyFileSync(dllSource, dllDestination);

        return { success: true, path: targetDir };
    } catch (err: any) {
        return { success: false, message: err.message };
    }
});

ipcMain.handle("get-local-ip", async () => {
    return new Promise((resolve) => {
        const socket = dgram.createSocket("udp4");

        socket.connect(53, "8.8.8.8", () => {
            try {
                const address = socket.address().address;
                socket.close();
                resolve(address);
            } catch (err) {
                socket.close();
                resolve("127.0.0.1");
            }
        });

        socket.on("error", () => {
            socket.close();
            resolve("127.0.0.1");
        });
    });
});

ipcMain.handle("check-map", (_event, mapId: string) => {
    return checkMapExists(mapId);
});

ipcMain.handle("uninstall-map", (_event, mapId: string) => {
    return removeMap(mapId);
});

ipcMain.handle("download-map", async (event, { mapId, url }) => {
    return await handleMapDownload(mapId, url, event);
});

ipcMain.handle("get-downloaded-maps", () => {
    const mapsDir = path.join(app.getPath("userData"), "maps");

    if (!existsSync(mapsDir)) return [];

    try {
        return readdirSync(mapsDir, { withFileTypes: true })
            .filter((dirent) => dirent.isDirectory())
            .map((dirent) => dirent.name);
    } catch (e) {
        return [];
    }
});

ipcMain.on("open-external", (_event, url) => {
    shell.openExternal(url);
});

ipcMain.on(
    "set-window-size",
    (_event, { width, height, resizable, maximize, fullscreen }) => {
        const win = myCapacitorApp.getMainWindow();

        if (win) {
            if (fullscreen) {
                win.setResizable(true);
                win.setFullScreen(true);
            } else {
                win.setFullScreen(false);
                if (!maximize) {
                    win.unmaximize();
                    win.setResizable(true);
                    win.setSize(width, height);
                    win.setResizable(resizable);
                    win.center();
                } else {
                    win.setResizable(true);
                    win.maximize();
                }
            }
        }
    },
);

ipcMain.on("manual-start-server", () => {
    startTelemetryServer();
});

ipcMain.on("update-discord-rpc", (_event, payload) => {
    updateDiscordRpc(payload);
});

ipcMain.on("clear-discord-rpc", () => {
    clearDiscordRpc();
});
