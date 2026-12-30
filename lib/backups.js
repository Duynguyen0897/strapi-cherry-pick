import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

const HISTORY_LIMIT = 20;

export class BackupStore {
  constructor(dir) {
    this.dir = dir;
  }

  filePath(id) {
    if (!/^[\w-]+$/.test(id)) throw new Error('Invalid backup id.');
    return path.join(this.dir, `${id}.json`);
  }

  async save(batch) {
    await mkdir(this.dir, { recursive: true });
    const file = this.filePath(batch.id);
    await writeFile(`${file}.tmp`, JSON.stringify(batch, null, 2), { mode: 0o600 });
    await rename(`${file}.tmp`, file);
  }

  async load(id) {
    return JSON.parse(await readFile(this.filePath(id), 'utf8'));
  }

  async loadOrNull(id) {
    try {
      return await this.load(id);
    } catch {
      return null;
    }
  }

  async ids() {
    try {
      const files = await readdir(this.dir);
      const backups = files.filter((file) => file.endsWith('.json'));
      return backups
        .map((file) => path.basename(file, '.json'))
        .sort()
        .reverse();
    } catch {
      return [];
    }
  }

  async history(target) {
    const history = [];
    for (const id of await this.ids()) {
      if (history.length >= HISTORY_LIMIT) break;
      const batch = await this.loadOrNull(id);
      if (batch?.target !== target) continue;
      history.push({
        id: batch.id,
        at: batch.at,
        typeName: batch.typeName,
        entries: batch.entries.map(({ title, action, state }) => ({ title, action, state })),
      });
    }
    return history;
  }
}
