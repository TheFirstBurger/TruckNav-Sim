import type {
    OverlayLane,
    OverlayState,
    OverlayStepType,
} from "../../../../electron/src/overlayState";

export type Units = "metric" | "imperial";

/** Distance as a HUD string: meters / feet when close, otherwise km / miles. */
export function formatDistance(
    km: number,
    units: Units,
): { value: string; unit: string } {
    const safeKm = Number.isFinite(km) && km > 0 ? km : 0;

    if (units === "metric") {
        const meters = safeKm * 1000;
        if (meters < 1000) {
            return { value: String(Math.round(meters / 10) * 10), unit: "m" };
        }
        return {
            value: safeKm >= 10 ? String(Math.round(safeKm)) : safeKm.toFixed(1),
            unit: "km",
        };
    }

    const miles = safeKm * 0.621371;
    if (miles < 0.2) {
        return { value: String(Math.round((miles * 5280) / 50) * 50), unit: "ft" };
    }
    return {
        value: miles >= 10 ? String(Math.round(miles)) : miles.toFixed(1),
        unit: "mi",
    };
}

/**
 * ETS2's UK is left-hand traffic. Same game-space box that routeStats.ts uses for
 * its UK scale rule. Takes game coordinates (x, z).
 */
export function isUkLeftHandZone(gameX: number, gameZ: number): boolean {
    return gameX < -31100 && gameZ < -5500;
}

const LEFT = new Set<OverlayStepType>(["left", "slight-left", "sharp-left"]);
const RIGHT = new Set<OverlayStepType>(["right", "slight-right", "sharp-right"]);

export type LaneRange = "near" | "early" | "always";

/** How far before a maneuver the lane hint appears (km). "always" = at any distance. */
export const LANE_HINT_MAX_KM = 2;
export function laneRangeKm(range: unknown): number {
    if (range === "near") return LANE_HINT_MAX_KM;
    if (range === "always") return Infinity;
    return 5; // "early" (default)
}

const SCHEMATIC_LANES = 3;

/**
 * Lane hint derived ONLY from which side the maneuver is on. The road graph has no
 * lane data, so this is schematic (approx: true). If per-edge lane data is added to
 * the graph later, build the real `OverlayLane` here instead.
 *
 * `alwaysShow`: when there is no side-specific advice (straight on, roundabout, or no
 * maneuver in range) still return a neutral "any lane" strip so the guide is always up.
 */
export function laneGuidance(
    stepType: OverlayStepType | null,
    distanceKm: number,
    leftHandTraffic: boolean,
    maxKm: number = LANE_HINT_MAX_KM,
    alwaysShow = false,
): OverlayLane | null {
    if (!stepType) return null;

    let side: "left" | "right" | null = null;
    if (LEFT.has(stepType)) side = "left";
    else if (RIGHT.has(stepType)) side = "right";
    else if (stepType === "exit-highway") side = leftHandTraffic ? "left" : "right";

    if (side && distanceKm <= maxKm) {
        return {
            count: SCHEMATIC_LANES,
            active: [side === "left" ? 0 : SCHEMATIC_LANES - 1],
            approx: true,
        };
    }

    if (alwaysShow) {
        return {
            count: SCHEMATIC_LANES,
            active: Array.from({ length: SCHEMATIC_LANES }, (_, i) => i),
            approx: true,
            any: true,
        };
    }
    return null;
}

export interface OverlayInput {
    navigating: boolean;
    stepType: OverlayStepType | null;
    exitCount?: number;
    instruction: string;
    distanceKm: number;
    leftHandTraffic: boolean;
    truckSpeedKmh: number;
    speedLimitKmh: number;
    units: Units;
    laneRange?: LaneRange;
}

export function buildOverlayState(i: OverlayInput): OverlayState {
    const imperial = i.units === "imperial";
    const toSpeed = (kmh: number) =>
        Math.round(imperial ? kmh * 0.621371 : kmh);
    const dist = formatDistance(i.distanceKm, i.units);

    return {
        navigating: i.navigating,
        stepType: i.navigating ? i.stepType : null,
        exitCount: i.stepType === "roundabout" ? i.exitCount ?? null : null,
        instruction: i.navigating ? i.instruction : "",
        distance: i.navigating ? dist.value : "",
        distanceUnit: i.navigating ? dist.unit : "",
        lane: i.navigating
            ? laneGuidance(
                  i.stepType,
                  i.distanceKm,
                  i.leftHandTraffic,
                  laneRangeKm(i.laneRange),
                  i.laneRange === "always",
              )
            : null,
        speed: toSpeed(Math.max(0, i.truckSpeedKmh)),
        speedLimit: i.speedLimitKmh > 0 ? toSpeed(i.speedLimitKmh) : null,
        speedUnit: imperial ? "mph" : "km/h",
    };
}
