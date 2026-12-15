import app from "./src/index";

const hostname = process.env.HOST || "127.0.0.1";
const port = Number(process.env.PORT || "4441");

const required = (name: string): string => {
	const value = process.env[name]?.trim();
	if (!value) {
		throw new Error(`Missing required environment variable: ${name}`);
	}
	return value;
};

const env = {
	APP_URL: process.env.APP_URL?.trim() || "https://live.incord.ai",
	RELAY_URL: required("RELAY_URL"),
	RELAY_PREFIX: process.env.RELAY_PREFIX?.trim() || "live",
	RELAY_SECRET: required("RELAY_SECRET"),
	VERSION: {
		id: process.env.APP_VERSION?.trim() || "vps-live",
		tag: "vps",
		timestamp: new Date().toISOString(),
	},
};

const server = Bun.serve({
	hostname,
	port,
	fetch(request: Request) {
		return app.fetch(request, env as never);
	},
});

console.log(`watchman-live-api listening on http://${server.hostname}:${server.port} (relay=${env.RELAY_URL})`);
