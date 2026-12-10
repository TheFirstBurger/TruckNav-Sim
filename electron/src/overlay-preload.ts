// Minimal preload for the floating overlay window: it can only RECEIVE state.
// (No sandbox-incompatible helpers here: plain requires only.)
import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("overlayAPI", {
    onState: (callback: (state: unknown) => void) => {
        ipcRenderer.on("overlay-state", (_event, state) => callback(state));
    },
    onLocked: (callback: (locked: boolean) => void) => {
        ipcRenderer.on("overlay-locked", (_event, locked) =>
            callback(locked === true),
        );
    },
});
