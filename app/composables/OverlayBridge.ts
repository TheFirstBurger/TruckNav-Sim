import type { Ref } from "vue";
import type { DirectionStep } from "~/assets/utils/routing/directions";
import { convertGeoToEts2 } from "~/assets/utils/map/converters";
import {
    buildOverlayState,
    isUkLeftHandZone,
} from "~/assets/utils/overlay/overlayState";

const MIN_INTERVAL_MS = 200;

/**
 * Desktop (Electron) only: mirrors the active turn + speed info to the floating
 * overlay window. No-op in the browser / on mobile.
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
    const { truckSpeed, speedLimit } = useEtsTelemetry();

    const state = computed(() => {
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
        });
    });

    let lastKey = "";
    let lastSent = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const send = (s: unknown) => {
        const key = JSON.stringify(s);
        if (key === lastKey) return;
        lastKey = key;
        lastSent = Date.now();
        api.sendOverlayState(s);
    };

    watch(
        state,
        (s) => {
            const wait = MIN_INTERVAL_MS - (Date.now() - lastSent);
            if (wait <= 0) return send(s);

            // Telemetry updates many times per second; keep the overlay at ~5 Hz.
            if (timer) clearTimeout(timer);
            timer = setTimeout(() => {
                timer = null;
                send(state.value);
            }, wait);
        },
        { immediate: true },
    );

    onScopeDispose(() => {
        if (timer) clearTimeout(timer);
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
