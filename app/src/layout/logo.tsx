import type * as Moq from "@moq/net";
import { createMemo } from "solid-js";
import { solid } from "../util/solid";

// Watchman Live by Incord AI logo with live connection status dot.
export function Logo(props: { connection?: Moq.Connection }) {
	const status = props.connection ? solid(props.connection.status) : () => "connected";

	const isOffline = createMemo(() => status() === "disconnected");

	return (
		<a
			href="https://incord.ai"
			target="_blank"
			rel="noopener noreferrer"
			class="rounded-xl bg-black/75 border border-white/10 backdrop-blur-md px-3.5 py-2 text-white hover:bg-white/10 transition-all cursor-pointer flex items-center gap-2.5"
		>
			<img src="/image/watchman-logo.png" alt="Watchman" class="h-7 w-7 rounded-lg object-contain" />
			<div class="flex flex-col leading-tight">
				<span class="flex items-center gap-1.5 text-sm font-semibold tracking-tight text-white">
					Watchman Live
					<span
						class={`inline-block h-2 w-2 rounded-full ${isOffline() ? "bg-red-400" : "bg-emerald-400"}`}
						title={isOffline() ? "Offline" : "Live"}
					/>
				</span>
				<span class="text-[10px] font-medium tracking-wide text-white/55">by Incord AI</span>
			</div>
		</a>
	);
}
