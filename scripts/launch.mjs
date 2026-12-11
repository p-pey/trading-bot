import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { backendBinary, buildBackend } from './backend.mjs';

const require = createRequire(import.meta.url);
const nextBinary = require.resolve('next/dist/bin/next', { paths: [resolve('frontend')] });
const mode = process.argv[2];
if (!['dev', 'start', 'demo'].includes(mode)) throw new Error('Expected dev, start, or demo');
const demo = mode === 'demo';
const webPort = process.env.PORT || '3000';
const env = {
  ...process.env,
  PORT: webPort,
  API_PORT: process.env.API_PORT || String(Number(webPort) + 2),
  QUOTE_PORT: process.env.QUOTE_PORT || String(Number(webPort) + 1),
  SCANNER_DEMO: demo ? '1' : '0',
  ...(demo ? { SCANNER_DB: process.env.DEMO_DB || 'data/demo.sqlite' } : {}),
  NEXT_TELEMETRY_DISABLED: '1',
};
env.BACKEND_URL ??= `http://127.0.0.1:${env.API_PORT}`;
const children = [];
let stopping = false;
let killTimer;
function stop(code) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  for (const child of children) child.kill('SIGTERM');
  killTimer = setTimeout(() => { for (const child of children) child.kill('SIGKILL'); }, 15000);
  killTimer.unref();
}
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));
try {
  // Development rebuilds Go once at startup. Production uses the release binary.
  if (mode !== 'start') await buildBackend();
  if (!stopping) {
    for (const [command, args] of [
      [backendBinary, []],
      [process.execPath, [nextBinary, mode === 'start' ? 'start' : 'dev', '-H', '127.0.0.1', '-p', webPort]],
    ]) {
      const child = spawn(command, args, { env, stdio: 'inherit', cwd: command === backendBinary ? process.cwd() : resolve('frontend') });
      children.push(child);
      child.once('error', (error) => { console.error(error.message); stop(1); });
      child.once('exit', (code) => { if (!stopping) stop(code || 1); if (children.every((c) => c.exitCode !== null || c.signalCode !== null)) clearTimeout(killTimer); });
    }
  }
} catch (error) {
  console.error(error.message);
  stop(1);
}
