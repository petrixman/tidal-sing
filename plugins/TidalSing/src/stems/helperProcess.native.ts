/**
 * Runs in TIDAL's main process (Luna bundles `*.native.ts` for Node and calls it over IPC).
 * Starts and stops the Python separation helper.
 */
import { spawn, type ChildProcess } from "child_process";
import { existsSync } from "fs";
import { join } from "path";

let proc: ChildProcess | undefined;

const pythonIn = (dir: string) =>
	process.platform === "win32" ? join(dir, ".venv", "Scripts", "python.exe") : join(dir, ".venv", "bin", "python");

/** Start the helper from its folder (the one with tidal_sing_helper.py and .venv). */
export const startHelper = async (dir: string, port: number): Promise<{ ok: boolean; message: string }> => {
	if (proc && proc.exitCode === null) return { ok: true, message: "already running" };
	const python = pythonIn(dir);
	const script = join(dir, "tidal_sing_helper.py");
	if (!existsSync(script)) return { ok: false, message: `tidal_sing_helper.py not found in ${dir}` };
	if (!existsSync(python)) return { ok: false, message: `Python environment not found: ${python}. Run helper/install.ps1 first.` };
	proc = spawn(python, [script, "--port", String(port)], { cwd: dir, windowsHide: true, stdio: "ignore" });
	proc.on("exit", () => (proc = undefined));
	proc.on("error", () => (proc = undefined));
	return { ok: true, message: "started" };
};

export const stopHelper = async () => {
	proc?.kill();
	proc = undefined;
};
