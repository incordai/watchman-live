import type * as Moq from "@moq/net";
import { createSignal, type JSX, Show } from "solid-js";
import Tooltip from "../components/tooltip";
import { isMobile } from "../util/mobile";
import { Logo } from "./logo";

// The layout inside a room, under its header.
export default function App(props: { children: JSX.Element; connection: Moq.Connection }) {
	return (
		<div class="p-4 mx-auto w-full flex flex-col min-h-screen">
			<Header connection={props.connection} />
			{props.children}
		</div>
	);
}

function Header(props: { connection: Moq.Connection }) {
	const mobile = isMobile();
	const [showMobileNav, setShowMobileNav] = createSignal(false);

	return (
		<header class="flex items-center justify-between leading-none text-xl relative transition-all duration-300">
			{/* Removed, not just hidden, so the open navigation has the full width. */}
			<Show when={!mobile() || !showMobileNav()}>
				<Logo connection={props.connection} />
			</Show>
			<nav class="rounded p-3 flex items-center gap-3 transition-all duration-300 ease-in-out">
				<Show
					when={!mobile()}
					fallback={
						<Show
							when={!showMobileNav()}
							fallback={
								<>
									<div
										class="flex items-center gap-3 transition-all duration-300 ease-in-out"
										style={{
											animation: "slideInFromRight 0.3s ease-out",
										}}
									>
										<RoomNav />
									</div>
									<button
										type="button"
										onClick={() => setShowMobileNav(false)}
										class="p-2 text-red-500 hover:text-red-400 hover:bg-gray-700 rounded-lg transition-all cursor-pointer"
										aria-label="Close navigation"
										style={{
											animation: "fadeIn 0.2s ease-out",
										}}
									>
										<span class="icon-[mdi--close]" />
									</button>
									<style>
										{`
											@keyframes slideInFromRight {
												from {
													opacity: 0;
													transform: translateX(20px);
												}
												to {
													opacity: 1;
													transform: translateX(0);
												}
											}
											@keyframes fadeIn {
												from {
													opacity: 0;
												}
												to {
													opacity: 1;
												}
											}
										`}
									</style>
								</>
							}
						>
							{/* Mobile: Just hamburger button */}
							<button
								type="button"
								onClick={() => setShowMobileNav(true)}
								class="p-2 text-white hover:text-gray-300 hover:bg-gray-700 rounded-lg transition-all cursor-pointer"
								aria-label="Open navigation"
							>
								<span class="icon-[mdi--menu]" />
							</button>
						</Show>
					}
				>
					{/* Desktop: Show all nav items */}
					<RoomNav />
				</Show>
			</nav>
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
