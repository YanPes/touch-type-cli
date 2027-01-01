import { type ChildProcess, spawn } from "node:child_process";
import {
	accessSync,
	constants,
	mkdtempSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import type { Socket } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import {
	encodeWav,
	pickVariant,
	renderSounds,
	type SoundKind,
} from "../core/sounds.ts";

export interface SoundPlayer {
	/** False when this machine has no supported audio player. */
	available: boolean;
	/** Renders the clips ahead of the first key press. */
	prepare: () => void;
	/** Fire and forget; never throws and never blocks typing. */
	play: (kind: SoundKind) => void;
}

/** Overlapping clips allowed at once, so a stuck audio device cannot pile up processes. */
const MAX_ACTIVE = 8;
/** A run of mistakes gives one error sound per this long, not one per key. */
const ERROR_GAP_MS = 250;

/** Command-line players that ship with the OS, best first. */
const PLAYERS: Partial<Record<NodeJS.Platform, [string, string[]][]>> = {
	darwin: [["afplay", []]],
	linux: [
		["paplay", ["--latency-msec=30"]],
		["pw-play", []],
		["aplay", ["-q"]],
	],
};

/** PowerShell starts too slowly to launch per key, so one process reads paths from stdin. */
const POWERSHELL_LOOP = `
$clips = @{}
while ($null -ne ($path = [Console]::In.ReadLine())) {
	if (-not $clips[$path]) {
		$clips[$path] = New-Object System.Media.SoundPlayer $path
		$clips[$path].Load()
	}
	$clips[$path].Play()
}`;

function findOnPath(command: string, path = ""): string | undefined {
	for (const dir of path.split(delimiter)) {
		if (!dir) continue;
		const file = join(dir, command);
		try {
			accessSync(file, constants.X_OK);
			return file;
		} catch {
			// not in this directory
		}
	}
	return undefined;
}

type PlayFile = (path: string) => void;

function spawningPlayer(command: string, args: string[]): PlayFile {
	let active = 0;
	return (path) => {
		if (active >= MAX_ACTIVE) return;
		active++;
		const child = spawn(command, [...args, path], { stdio: "ignore" });
		// "close" also follows a failed spawn, after "error".
		child.on("error", () => {});
		child.on("close", () => {
			active--;
		});
		child.unref();
	};
}

function powershellPlayer(): PlayFile {
	let child: ChildProcess | undefined;
	return (path) => {
		if (!child) {
			child = spawn(
				"powershell.exe",
				["-NoProfile", "-NonInteractive", "-Command", POWERSHELL_LOOP],
				{ stdio: ["pipe", "ignore", "ignore"], windowsHide: true },
			);
			child.on("error", () => {});
			child.stdin?.on("error", () => {});
			child.unref();
			(child.stdin as Socket | null)?.unref();
		}
		if (child.stdin?.writable) child.stdin.write(`${path}\n`);
	};
}

function findPlayer(
	platform: NodeJS.Platform,
	env: NodeJS.ProcessEnv,
): PlayFile | undefined {
	if (platform === "win32") return powershellPlayer();
	for (const [command, args] of PLAYERS[platform] ?? []) {
		const file = findOnPath(command, env.PATH);
		if (file) return spawningPlayer(file, args);
	}
	return undefined;
}

function writeClips(): Record<SoundKind, string[]> {
	const dir = mkdtempSync(join(tmpdir(), "ttc-sounds-"));
	process.once("exit", () => {
		try {
			rmSync(dir, { recursive: true, force: true });
		} catch {
			// the OS cleans its temp directory eventually
		}
	});
	const bank = renderSounds();
	const write = (kind: SoundKind) =>
		bank[kind].map((samples, i) => {
			const path = join(dir, `${kind}-${i}.wav`);
			writeFileSync(path, encodeWav(samples));
			return path;
		});
	return { key: write("key"), space: write("space"), error: write("error") };
}

/** Plays sounds through whatever audio player the OS already has. */
export function createSoundPlayer(
	platform: NodeJS.Platform = process.platform,
	env: NodeJS.ProcessEnv = process.env,
	now: () => number = () => performance.now(),
): SoundPlayer {
	const playFile = findPlayer(platform, env);
	let clips: Record<SoundKind, string[]> | undefined;
	let broken = false;
	const previous: Partial<Record<SoundKind, number>> = {};
	let lastError = Number.NEGATIVE_INFINITY;

	const prepare = () => {
		if (!playFile || clips || broken) return;
		try {
			clips = writeClips();
		} catch {
			broken = true; // e.g. temp directory not writable: stay silent
		}
	};

	return {
		available: playFile !== undefined,
		prepare,
		play(kind) {
			prepare();
			if (!playFile || !clips) return;
			if (kind === "error") {
				if (now() - lastError < ERROR_GAP_MS) return;
				lastError = now();
			}
			const files = clips[kind];
			const i = pickVariant(files.length, previous[kind], Math.random);
			previous[kind] = i;
			try {
				playFile(files[i] as string);
			} catch {
				// out of processes or similar: skip this sound
			}
		},
	};
}
