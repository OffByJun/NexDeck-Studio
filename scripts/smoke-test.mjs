/**
 * Headless smoke test for the packaged app.
 *
 * Launches the built Electron binary, drives the real IPC surface from inside
 * the renderer (create a project, edit it, save, reopen) and asserts the files
 * on disk. It exists because a green unit suite says nothing about whether the
 * app actually boots: the preload bridge, the CSP, the window flags and the
 * main-process wiring are only exercised by running it.
 *
 * Usage: node scripts/smoke-test.mjs
 */
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const electronBin = path.join(repoRoot, 'node_modules', 'electron', 'dist', 'electron.exe');
const harness = path.join(repoRoot, 'scripts', 'smoke-main.cjs');

const workDir = await mkdtemp(path.join(tmpdir(), 'nexdeck-smoke-'));
let exitCode = 1;

try {
  exitCode = await new Promise((resolve) => {
    const child = spawn(electronBin, [harness, workDir], {
      cwd: repoRoot,
      stdio: 'inherit',
      env: { ...process.env, ELECTRON_ENABLE_LOGGING: '1' },
    });
    child.on('exit', (code) => resolve(code ?? 1));
    child.on('error', (error) => {
      console.error('Could not start Electron:', error);
      resolve(1);
    });
  });
} finally {
  await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
}

process.exit(exitCode);
