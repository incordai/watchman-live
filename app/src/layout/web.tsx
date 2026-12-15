import type { JSX } from "solid-js";
import Divider from "../components/divider";
import { Logo } from "./logo";

// The layout outside a room, with Watchman / Incord AI branding.
export default function Web(props: { children: JSX.Element }) {
	return (
		<div class="p-4 mx-auto w-full flex flex-col max-w-[1150px]">
			<header class="flex items-center justify-between leading-none text-xl">
				<Logo />
			</header>

			<Divider />

			<main class="flex flex-col relative p-4 sm:p-8 w-full bg-black text-white rounded-lg">
				{props.children}
			</main>

			<footer class="flex justify-center items-center mt-4 sm:mt-8 text-xs text-center text-white/45">
				<span>Incord AI · Watchman Live</span>
			</footer>
		</div>
	);
}
