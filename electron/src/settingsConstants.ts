export type OverlayLaneRange = "near" | "early" | "always";

export interface OverlayPosition {
    x: number;
    y: number;
}

export interface AppSettings {
    startWithWindows: boolean;
    startMinimized: boolean;
    rpcEnabled: boolean;
    autoStartNavigation: boolean;
    overlayEnabled: boolean;
    overlayPosition: OverlayPosition | null;
    overlayScale: number;
    overlayLaneRange: OverlayLaneRange;
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
    startWithWindows: false,
    startMinimized: false,
    rpcEnabled: true,
    autoStartNavigation: false,
    overlayEnabled: false,
    overlayPosition: null,
    overlayScale: 1,
    overlayLaneRange: "early",
};
