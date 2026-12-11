import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';

export const backendBinary = resolve('backend/bin', process.platform === 'win32' ? 'observatory.exe' : 'observatory');
export async function buildBackend() {
  await mkdir('backend/bin', { recursive: true });
  await new Promise((resolve, reject) => {
    const child = spawn(process.env.GO_BINARY || 'go', ['-C', 'backend', 'build', '-o', backendBinary, './cmd/observatory'], { stdio: 'inherit' });
    const stop = () => child.kill('SIGTERM');
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
    const cleanup = () => { process.off('SIGINT', stop); process.off('SIGTERM', stop); };
    child.once('error', (error) => { cleanup(); reject(error); });
    child.once('exit', (code) => { cleanup(); code === 0 ? resolve() : reject(new Error(`Go build failed (${code})`)); });
  });
}
if (process.argv[1] === resolve('scripts/backend.mjs')) {
  try {
    await buildBackend();
    if (process.argv[2] !== 'build') {
      const args = process.argv[2] === 'probe' ? ['-probe'] : [];
      const child = spawn(backendBinary, args, { stdio: 'inherit' });
      process.on('SIGINT', () => child.kill('SIGINT'));
      process.on('SIGTERM', () => child.kill('SIGTERM'));
      child.once('error', (error) => { console.error(error.message); process.exitCode = 1; });
      child.once('exit', (code) => { process.exitCode = code ?? 1; });
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
