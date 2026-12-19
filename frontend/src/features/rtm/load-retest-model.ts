import 'server-only';

import { readFile, stat } from 'node:fs/promises';
import { parseRetestModel } from './retest-model';

export async function loadRetestModel() {
  const path = process.env.RTM_RETEST_MODEL;
  if (!path) return;
  try {
    const file = await stat(path);
    if (!file.isFile() || file.size > 256 * 1024) return;
    return parseRetestModel(JSON.parse(await readFile(path, 'utf8')));
  } catch {
    return undefined;
  }
}
