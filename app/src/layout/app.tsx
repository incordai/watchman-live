import type * as Moq from "@moq/net";
import { type JSX, Show } from "solid-js";
import Tooltip from "../components/tooltip";
import { isMobile } from "../util/mobile";
import { Logo } from "./logo";

// The layout inside a room, under its header.
// On mobile, all controls (including Leave) live in the fixed right-side vertical rail, so
// there is NO hamburger menu and only a compact symbol-only status indicator in the top-left.
export default function App(props: { children: JSX.Element; connection: Moq.Connection }) {
	return (
		<div class="p-3 sm:p-4 mx-auto w-full flex flex-col min-h-screen pointer-events-none">
			<Header connection={props.connection} />
			{props.children}
		</div>
	);
}

function Header(props: { connection: Moq.Connection }) {
	const mobile = isMobile();

	return (
		<header class="flex items-center justify-between leading-none text-xl relative z-[10] pointer-events-none">
			<div class="pointer-events-auto">
				<Logo connection={props.connection} compact={mobile()} />
			</div>
			<Show when={!mobile()}>
				<nav class="rounded p-2 flex items-center gap-3 pointer-events-auto">
					<RoomNav />
				</nav>
			</Show>
		</header>
	);
}

function RoomNav() {
	return (
		<Tooltip content="Leave meeting" position="bottom">
			<a
				href="/"
				class="p-2 text-white hover:text-red-500 hover:bg-gray-700 rounded-lg transition-all cursor-pointer"
				aria-label="Leave meeting"
			>
				<span class="icon-[mdi--exit-run]" />
			</a>
		</Tooltip>
	);
}
