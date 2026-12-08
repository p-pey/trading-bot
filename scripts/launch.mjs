import { spawn } from 'node:child_process';
const mode = process.argv[2],
  demo = mode === 'demo';
const env = {
  ...process.env,
  SCANNER_DEMO: demo ? '1' : '0',
  ...(demo ? { SCANNER_DB: 'data/demo.sqlite' } : {}),
  NEXT_TELEMETRY_DISABLED: '1',
};
const children = [];
let stopping = false;
function stop(code) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  for (const c of children) c.kill('SIGTERM');
}
for (const args of [
  ['src/worker.ts'],
  [
    'node_modules/next/dist/bin/next',
    mode === 'start' ? 'start' : 'dev',
    '-H',
    '127.0.0.1',
    '-p',
    process.env.PORT || '3000',
  ],
]) {
  const child = spawn(process.execPath, args, { env, stdio: 'inherit' });
  children.push(child);
  child.on('error', () => stop(1));
  child.on('exit', (code) => stop(code ?? 1));
}
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));
