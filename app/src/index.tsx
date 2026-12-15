import * as Publish from "@moq/publish";
import * as Watch from "@moq/watch";
import { Route, Router, type RouteSectionProps, useCurrentMatches, useLocation } from "@solidjs/router";
import { onCleanup, Show } from "solid-js";
import type { JSX } from "solid-js/jsx-runtime";
import { render } from "solid-js/web";
import { About } from "./about";
import { NotFound } from "./not-found";
import Privacy from "./privacy";
import { Canvas } from "./room/canvas";
import { Sup } from "./sup";

function Hang(): JSX.Element {
	return (
		<Router root={Root}>
			<Route path="/" component={() => <About />} />
			<Route path="/about" component={() => <About />} />
			<Route path="/privacy" component={() => <Privacy />} />
			<Route path="*" component={() => <Fallback />} />
		</Router>
	);
}

// The router matches no route at all, not even `*`, when the path has an empty segment like `/a//b`.
function Root(props: RouteSectionProps): JSX.Element {
	const matches = useCurrentMatches();
	return (
		<Show when={matches().length > 0} fallback={<NotFound />}>
			{props.children}
		</Show>
	);
}

function Fallback() {
	const path = useLocation();
	const route = () => {
		const p = path.pathname;
		if (p.startsWith("/team/")) {
			return { room: `team-${p.slice(6).replace(/^\/+|\/+$/g, "")}`, mode: "team" as const };
		}
		if (p === "/uma" || p.startsWith("/uma/")) {
			const sid = p.startsWith("/uma/") ? p.slice(5).replace(/^\/+|\/+$/g, "") : "default";
			return { room: `uma-${sid || "default"}`, mode: "uma" as const };
		}
		if (p.startsWith("/@")) {
			const params = new URLSearchParams(path.search);
			const mode = params.get("mode") === "uma" ? ("uma" as const) : ("team" as const);
			return { room: p.slice(2), mode };
		}
		return null;
	};
	return (
		<Show when={route()} fallback={<NotFound />}>
			{(r) => (
				<RoomCanvas>
					{(canvas) => <Sup canvas={canvas} room={r().room} mode={r().mode} />}
				</RoomCanvas>
			)}
		</Show>
	);
}

// The room's full-page WebGL canvas, created only once a room opens so other pages hold no GPU context.
// It outlives a switch between rooms, since the `*` route stays mounted.
function RoomCanvas(props: { children: (canvas: Canvas) => JSX.Element }): JSX.Element {
	const background = (<canvas class="fixed inset-0 w-full h-full bg-black" />) as HTMLCanvasElement;
	const canvas = new Canvas(background);
	onCleanup(() => canvas.close());

	return (
		<>
			{background}
			{props.children(canvas)}
		</>
	);
}

// Host MoQ audio worklets & libav WebAssembly polyfill from /assets/ (required for iOS/macOS Safari audio).
Publish.assets("/assets/");
Watch.assets("/assets/");

const hang = document.getElementById("hang");
if (!hang) {
	throw new Error("No hang element found");
}

render(() => <Hang />, hang);
