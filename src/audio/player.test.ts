import {
	chmodSync,
	existsSync,
	mkdtempSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createSoundPlayer } from "./player.ts";

describe("createSoundPlayer", () => {
	it("is silent and harmless without an audio player", () => {
		const player = createSoundPlayer("linux", { PATH: "" });
		expect(player.available).toBe(false);
		expect(() => player.play("key")).not.toThrow();
	});

	it.skipIf(process.platform === "win32")(
		"runs the OS player and thins out bursts of errors",
		async () => {
			const dir = mkdtempSync(join(tmpdir(), "ttc-test-"));
			const log = join(dir, "log");
			const bin = join(dir, "aplay");
			writeFileSync(bin, `#!/bin/sh\n[ -s "$2" ] && echo "$2" >> "${log}"\n`);
			chmodSync(bin, 0o755);
			let clock = 0;
			const player = createSoundPlayer("linux", { PATH: dir }, () => clock);
			expect(player.available).toBe(true);

			player.play("key");
			player.play("error");
			clock = 100;
			player.play("error"); // too soon
			clock = 300;
			player.play("error");

			const played = () =>
				existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [];
			await vi.waitFor(() => expect(played()).toHaveLength(3));
			expect(played().filter((p) => p.includes("error-"))).toHaveLength(2);
		},
	);
});
