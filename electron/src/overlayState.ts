/**
 * State pushed from the main TruckNav window to the floating overlay window.
 * Pure module (no electron / vue imports) so both sides and the tests can use it.
 */
export type OverlayStepType =
    | "depart"
    | "straight"
    | "left"
    | "right"
    | "slight-left"
    | "slight-right"
    | "sharp-left"
    | "sharp-right"
    | "ferry"
    | "roundabout"
    | "destination"
    | "exit-highway";

export interface OverlayLane {
    /** Number of lanes drawn. */
    count: number;
    /** 0-based lane indexes (left -> right) the driver should be in. */
    active: number[];
    /** true = derived from the maneuver side only, not from real road data. */
    approx: boolean;
    /** true = no specific lane advice; all lanes are fine (drawn neutral). */
    any?: boolean;
}

export interface OverlayState {
    navigating: boolean;
    stepType: OverlayStepType | null;
    exitCount: number | null;
    instruction: string;
    distance: string;
    distanceUnit: string;
    lane: OverlayLane | null;
    speed: number | null;
    speedLimit: number | null;
    speedUnit: string;
}

const STEP_TYPES: ReadonlySet<string> = new Set([
    "depart", "straight", "left", "right", "slight-left", "slight-right",
    "sharp-left", "sharp-right", "ferry", "roundabout", "destination",
    "exit-highway",
]);

const str = (v: unknown, max = 64): string =>
    typeof v === "string" ? v.slice(0, max) : "";

const num = (v: unknown, min: number, max: number): number | null =>
    typeof v === "number" && Number.isFinite(v)
        ? Math.min(max, Math.max(min, Math.round(v)))
        : null;

/**
 * The overlay is a separate window, so treat whatever arrives over IPC as untrusted:
 * keep only known fields, with bounded sizes and types.
 */
export function sanitizeOverlayState(raw: unknown): OverlayState | null {
    if (!raw || typeof raw !== "object") return null;
    const r = raw as Record<string, unknown>;

    let lane: OverlayLane | null = null;
    if (r.lane && typeof r.lane === "object") {
        const l = r.lane as Record<string, unknown>;
        const count = num(l.count, 1, 8);
        if (count !== null && Array.isArray(l.active)) {
            const active = l.active
                .slice(0, 8)
                .map((a) => num(a, 0, count - 1))
                .filter((a): a is number => a !== null);
            lane = { count, active, approx: l.approx !== false };
            if (l.any === true) lane.any = true;
        }
    }

    return {
        navigating: r.navigating === true,
        stepType:
            typeof r.stepType === "string" && STEP_TYPES.has(r.stepType)
                ? (r.stepType as OverlayStepType)
                : null,
        exitCount: num(r.exitCount, 1, 12),
        instruction: str(r.instruction),
        distance: str(r.distance, 8),
        distanceUnit: str(r.distanceUnit, 4),
        lane,
        speed: num(r.speed, 0, 999),
        speedLimit: num(r.speedLimit, 0, 999),
        speedUnit: str(r.speedUnit, 6),
    };
}
