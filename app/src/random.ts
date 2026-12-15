import { adjectives, animals, uniqueNamesGenerator } from "unique-names-generator";

// One of Watchman / Incord AI's 51 bundled public avatars (used automatically without login).
export function randomAvatar(): string {
	const index = Math.floor(Math.random() * 51) + 1;
	return `/avatar/${index}.svg`;
}

// A random two-word display name, such as "Brave Otter".
export function randomName(): string {
	return uniqueNamesGenerator({
		dictionaries: [adjectives, animals],
		separator: " ",
		style: "capital",
	});
}
