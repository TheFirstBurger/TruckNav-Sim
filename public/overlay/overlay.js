(() => {
    "use strict";

    const api = window.overlayAPI;
    const $ = (id) => document.getElementById(id);
    const el = {
        hud: $("hud"), maneuver: $("maneuver"), icon: $("icon"),
        dist: $("dist"), distUnit: $("distUnit"), instruction: $("instruction"),
        lanes: $("lanes"), speed: $("speed"), speedUnit: $("speedUnit"),
        limit: $("limit"), limitVal: $("limitVal"), moveHint: $("moveHint"),
        status: $("status"), speedRow: $("speedRow"),
    };

    const NS = "http://www.w3.org/2000/svg";
    // Arrow pointing UP; rotated for each maneuver.
    const ARROW = "M12 2 L21 12 H15 V22 H9 V12 H3 Z";
    const ROTATION = {
        depart: 0, straight: 0,
        "slight-right": 45, right: 90, "sharp-right": 135,
        "slight-left": -45, left: -90, "sharp-left": -135,
    };

    function svg(inner, rotate) {
        const s = document.createElementNS(NS, "svg");
        s.setAttribute("viewBox", "0 0 24 24");
        if (rotate) s.style.transform = "rotate(" + rotate + "deg)";
        inner(s);
        return s;
    }
    function path(d) {
        const p = document.createElementNS(NS, "path");
        p.setAttribute("d", d);
        return p;
    }

    function iconFor(type, exitCount) {
        if (type === "roundabout") {
            return svg((s) => {
                const ring = document.createElementNS(NS, "circle");
                ring.setAttribute("cx", "12"); ring.setAttribute("cy", "12");
                ring.setAttribute("r", "8"); ring.setAttribute("fill", "none");
                ring.setAttribute("stroke", "currentColor"); ring.setAttribute("stroke-width", "3");
                s.appendChild(ring);
                const t = document.createElementNS(NS, "text");
                t.setAttribute("x", "12"); t.setAttribute("y", "16");
                t.setAttribute("text-anchor", "middle"); t.setAttribute("font-size", "11");
                t.setAttribute("font-weight", "700");
                t.textContent = exitCount ? String(exitCount) : "";
                s.appendChild(t);
            });
        }
        if (type === "destination") {
            return svg((s) => s.appendChild(path("M12 2 C7.6 2 4 5.4 4 9.7 C4 15.5 12 22 12 22 C12 22 20 15.5 20 9.7 C20 5.4 16.4 2 12 2 Z M12 12.5 A2.8 2.8 0 1 1 12 6.9 A2.8 2.8 0 0 1 12 12.5 Z")));
        }
        if (type === "ferry") {
            return svg((s) => s.appendChild(path("M3 17 L5 11 H19 L21 17 Z M7 9 V5 H17 V9 Z M2 20 Q5 18 8 20 T14 20 T20 20 T22 20 V22 H2 Z")));
        }
        if (type === "exit-highway") {
            // Straight road plus a branch peeling off to the upper right.
            return svg((s) => {
                s.appendChild(path("M9 22 V8 H11 V22 Z"));
                s.appendChild(path("M11 14 L19 5 V10 H21 V2 H13 V4 H18 L10 13 Z"));
            });
        }
        return svg((s) => s.appendChild(path(ARROW)), ROTATION[type] || 0);
    }

    function render(state) {
        el.hud.classList.remove("faded");
        el.status.classList.add("hidden");
        el.speedRow.classList.remove("hidden");

        el.speed.textContent = state.speed == null ? "0" : String(state.speed);
        el.speedUnit.textContent = state.speedUnit || "";
        if (state.speedLimit) {
            el.limit.classList.remove("hidden");
            el.limitVal.textContent = String(state.speedLimit);
        } else {
            el.limit.classList.add("hidden");
        }

        const showTurn = state.navigating && state.stepType;
        el.maneuver.classList.toggle("off", !showTurn);
        el.hud.classList.toggle("no-turn", !showTurn);
        if (showTurn) {
            el.dist.textContent = state.distance || "–";
            el.distUnit.textContent = state.distanceUnit || "";
            el.instruction.textContent = state.instruction || "";
            el.icon.replaceChildren(iconFor(state.stepType, state.exitCount));
        }

        el.lanes.replaceChildren();
        if (showTurn && state.lane) {
            // exit-highway has no fixed angle: point toward the side of the active lane.
            const rot =
                state.stepType === "exit-highway"
                    ? (state.lane.active[0] === 0 ? -45 : 45)
                    : ROTATION[state.stepType] || 0;
            const anyLane = state.lane.any === true;
            for (let i = 0; i < state.lane.count; i++) {
                const isActive = !anyLane && state.lane.active.indexOf(i) !== -1;
                const lane = document.createElement("div");
                lane.className = "lane" + (anyLane ? " any" : isActive ? " on" : "");
                lane.appendChild(svg((s) => s.appendChild(path(ARROW)), isActive ? rot : 0));
                el.lanes.appendChild(lane);
            }
            el.lanes.classList.remove("hidden");
        } else {
            el.lanes.classList.add("hidden");
        }
    }

    if (api) {
        api.onState(render);
        api.onLocked((locked) => {
            el.hud.classList.toggle("unlocked", !locked);
            el.moveHint.classList.toggle("hidden", locked);
            if (!locked) el.hud.classList.remove("faded");
        });
    }
})();
