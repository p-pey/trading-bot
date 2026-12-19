import 'server-only';

import { readFile, stat } from 'node:fs/promises';
import { parseConfluenceModel } from './confluence-model';

export async function loadConfluenceModel() {
  const path = process.env.RTM_CONFLUENCE_MODEL;
  if (!path) return;
  try {
    const file = await stat(path);
    if (!file.isFile() || file.size > 1024 * 1024) return;
    return parseConfluenceModel(JSON.parse(await readFile(path, 'utf8')));
  } catch {
    return undefined;
  }
}
