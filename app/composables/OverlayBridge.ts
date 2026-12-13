import type { Ref } from "vue";
import type { DirectionStep } from "~/assets/utils/routing/directions";
import { convertGeoToEts2 } from "~/assets/utils/map/converters";
import {
    buildOverlayState,
    isUkLeftHandZone,
} from "~/assets/utils/overlay/overlayState";

/**
 * Desktop (Electron) only: mirrors the active turn + speed info to the floating
 * overlay window. No-op in the browser / on mobile, and does no work at all while the
 * overlay is switched off. Rate limiting happens in the main process (overlay.ts), not
 * here: timers are throttled to ~1 Hz when TruckNav's window is hidden in the tray.
 */
export const useOverlayBridge = (options: {
    upcomingTurns: Ref<DirectionStep[]>;
    distanceToNextTurn: Ref<number>;
    showTurn: Ref<boolean>;
    followRouteText: () => string;
}) => {
    const api =
        typeof window !== "undefined"
            ? (window as any).electronAPI
            : undefined;
    if (!api?.sendOverlayState) return;

    const { activeSettings, settings } = useSettings();
    const { settings: desktopSettings } = useDesktopSettings();
    const { truckSpeed, speedLimit } = useEtsTelemetry();

    const overlayOn = computed(() => desktopSettings.value.overlayEnabled === true);

    const state = computed(() => {
        if (!overlayOn.value) return null; // switched off: don't even build the state

        const step = options.upcomingTurns.value[1];

        let leftHandTraffic = false;
        if (step && settings.value.selectedGame === "ets2") {
            const [x, z] = convertGeoToEts2(step.coords[0], step.coords[1]);
            leftHandTraffic = isUkLeftHandZone(x, z);
        }

        return buildOverlayState({
            navigating: options.showTurn.value,
            stepType: step?.type ?? null,
            exitCount: step?.exitCount,
            instruction: step?.text || options.followRouteText(),
            distanceKm: options.distanceToNextTurn.value,
            leftHandTraffic,
            truckSpeedKmh: truckSpeed.value ?? 0,
            speedLimitKmh: speedLimit.value ?? 0,
            units: activeSettings.value.units === "metric" ? "metric" : "imperial",
            laneRange: desktopSettings.value.overlayLaneRange,
        });
    });

    let lastKey = "";
    watch(
        state,
        (s) => {
            if (!s) return;
            const key = JSON.stringify(s);
            if (key === lastKey) return; // nothing visible changed
            lastKey = key;
            api.sendOverlayState(s);
        },
        { immediate: true },
    );

    onScopeDispose(() => {
        if (!overlayOn.value) return;
        // Don't leave a stale turn showing when the map view goes away.
        api.sendOverlayState(
            buildOverlayState({
                navigating: false,
                stepType: null,
                instruction: "",
                distanceKm: 0,
                leftHandTraffic: false,
                truckSpeedKmh: 0,
                speedLimitKmh: 0,
                units: "metric",
            }),
        );
    });
};
