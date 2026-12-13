/**
 * Input validation for the map download / uninstall features.
 * Pure module (no electron / express imports) so it can be unit-tested.
 *
 * Why this exists: the local web server listens on the LAN and its map endpoints used to
 * trust `mapId` (used in file paths) and `url` (fetched server-side) straight from the
 * request body. A crafted mapId like "..\..\Microsoft\...\Startup\x" escaped the maps
 * folder (arbitrary extract / recursive delete) and any URL could be fetched.
 */
import path from "path";
import { URL } from "url";

/** Real IDs look like: ets2, ats, none, promods-europe, ets2-core-combo ... */
const MAP_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/i;

/** Where map archives may be downloaded from (initial URL; https only). */
export const ALLOWED_DOWNLOAD_HOSTS: readonly string[] = [
    "trucknavapp.com",
    "www.trucknavapp.com",
    "github.com",
];

/**
 * Resolves a map ID to its folder inside `mapsDir`, or null if the ID is not a plain
 * name or would land outside `mapsDir`.
 */
export function resolveMapPath(mapsDir: string, mapId: unknown): string | null {
    if (typeof mapId !== "string" || !MAP_ID_RE.test(mapId)) return null;

    const full = path.resolve(mapsDir, mapId);
    const rel = path.relative(path.resolve(mapsDir), full);
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return null;
    return full;
}

export function isAllowedDownloadUrl(raw: unknown): boolean {
    if (typeof raw !== "string") return false;
    try {
        const url = new URL(raw);
        return (
            url.protocol === "https:" &&
            !url.username &&
            !url.password &&
            ALLOWED_DOWNLOAD_HOSTS.includes(url.hostname.toLowerCase())
        );
    } catch {
        return false;
    }
}

// ---------------------------------------------------------------------------------------
// Who may change state (download / uninstall) through the web server?
// ---------------------------------------------------------------------------------------

const IPV4_RE = /^\d{1,3}(\.\d{1,3}){3}$/;

/** "host:port" / "[::1]:port" -> bare host, lower-cased. */
function bareHost(hostHeader: string): string {
    const h = hostHeader.trim().toLowerCase();
    if (h.startsWith("[")) return h.slice(1, h.indexOf("]")); // IPv6 literal
    return h.split(":")[0] ?? "";
}

/**
 * Only IP literals, localhost and this machine's own name are accepted as the Host.
 * A DNS-rebinding page (evil.example resolving to your PC) has a real domain name here,
 * so it is refused even though its Origin and Host would otherwise "match".
 */
export function isTrustedHost(
    hostHeader: string | undefined,
    machineHostname: string,
): boolean {
    if (!hostHeader) return false;
    const host = bareHost(hostHeader);
    if (!host) return false;
    if (host === "localhost" || IPV4_RE.test(host) || host.includes(":")) {
        return true;
    }
    const me = machineHostname.toLowerCase();
    return host === me || host === `${me}.local`;
}

export interface RequestHeaders {
    host?: string;
    origin?: string;
    "sec-fetch-site"?: string;
}

export interface MutationCheck {
    ok: boolean;
    reason?: string;
}

/**
 * Gate for POST /api/download-map and /api/uninstall-map.
 *  - Host must be trusted (blocks DNS rebinding).
 *  - A browser must be on the app's own page: Origin has to equal this server's host.
 *    Other websites the user happens to visit are refused.
 *  - Non-browser callers send no Origin and are allowed (inputs are still validated).
 */
export function checkMutationRequest(
    headers: RequestHeaders,
    machineHostname: string,
    allowedExtraOrigins: readonly string[] = [],
): MutationCheck {
    if (!isTrustedHost(headers.host, machineHostname)) {
        return { ok: false, reason: "untrusted Host header" };
    }
    if (headers["sec-fetch-site"] === "cross-site") {
        return { ok: false, reason: "cross-site request" };
    }

    const origin = headers.origin;
    if (!origin) return { ok: true };

    if (allowedExtraOrigins.includes(origin)) return { ok: true };

    try {
        const o = new URL(origin);
        if (o.host.toLowerCase() === headers.host!.toLowerCase()) {
            return { ok: true };
        }
    } catch {
        /* fall through */
    }
    return { ok: false, reason: `origin not allowed: ${origin}` };
}
