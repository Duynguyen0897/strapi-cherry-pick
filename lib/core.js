import { randomUUID } from 'node:crypto';
import { BackupStore } from './backups.js';
import { compareEntries, hasDraftChanges, indexById } from './compare.js';
import { pickKey, planFields, project, same } from './fields.js';

const pickFields = (values, names) => Object.fromEntries(names.map((name) => [name, values[name]]));

const createBatchId = () =>
  `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`;

function getRefusal(row, item) {
  if (!row) return 'No longer on the source.';
  if (row.hash !== item.hash) return 'Changed since you compared. Compare again.';
  if (row.blocked) return row.blocked;
  if (row.status === 'same') return 'Nothing to push.';
  if (row.skipped.length && !item.allowSkipped) {
    const names = row.skipped.map(({ name }) => name).join(', ');
    return `Not confirmed: ${names} will not be copied.`;
  }
  return null;
}

function createBackupEntry(row) {
  const names = row.changes.map(({ field }) => field);
  return {
    key: row.key,
    title: row.title,
    action: row.status === 'new' ? 'create' : 'update',
    documentId: row.targetId,
    before: row.before && pickFields(row.before, names),
    after: pickFields(row.after, names),
    state: 'pending',
  };
}

export class CherryPick {
  constructor({ source, target, backupDir }) {
    this.source = source;
    this.target = target;
    this.backups = new BackupStore(backupDir);
    this.types = new Map();
  }

  async discover() {
    if (this.source.base === this.target.base) {
      throw new Error('Source and target are the same server.');
    }
    const [sourceTypes, sourceComponents, targetTypes, targetComponents] = await Promise.all([
      this.source.contentTypes(),
      this.source.components(),
      this.target.contentTypes(),
      this.target.components(),
    ]);

    this.types.clear();
    for (const sourceType of sourceTypes) {
      const { uid, schema } = sourceType;
      const targetType = targetTypes.find((type) => type.uid === uid);
      const isCollection = uid.startsWith('api::') && schema.kind === 'collectionType';
      if (!isCollection || !targetType) continue;
      if (!!schema.draftAndPublish !== !!targetType.schema.draftAndPublish) continue;

      const plan = planFields(sourceType, targetType, sourceComponents, targetComponents);
      this.types.set(uid, {
        uid,
        name: schema.displayName,
        sourcePlural: schema.pluralName,
        targetPlural: targetType.schema.pluralName,
        hasDrafts: !!schema.draftAndPublish,
        ...plan,
        key: pickKey(sourceType, plan.fields),
      });
    }
    return [...this.types.values()];
  }

  getType(uid) {
    const type = this.types.get(uid);
    if (!type) throw new Error('Unknown content type. Connect again.');
    return type;
  }

  listTarget(type) {
    return Promise.all([
      this.target.list(type.targetPlural, type.hasDrafts ? 'published' : undefined),
      type.hasDrafts ? this.target.list(type.targetPlural, 'draft') : [],
    ]);
  }

  async compare(uid, key) {
    const type = this.getType(uid);
    if (!type.key.options.includes(key)) {
      throw new Error('This field cannot be used to match entries.');
    }
    const [sourceEntries, [targetEntries, targetDrafts]] = await Promise.all([
      this.source.list(type.sourcePlural, type.hasDrafts ? 'published' : undefined),
      this.listTarget(type),
    ]);
    return compareEntries({ type, key, sourceEntries, targetEntries, targetDrafts });
  }

  async push(uid, key, items) {
    const type = this.getType(uid);
    const { rows } = await this.compare(uid, key);
    const rowsByKey = new Map(rows.map((row) => [row.key, row]));
    const batch = {
      version: 1,
      id: createBatchId(),
      at: new Date().toISOString(),
      target: this.target.base,
      uid,
      typeName: type.name,
      key,
      entries: [],
    };

    const results = [];
    for (const item of items) {
      const row = rowsByKey.get(item.key);
      const refusal = getRefusal(row, item);
      if (refusal) {
        results.push({ key: item.key, ok: false, message: refusal });
        continue;
      }
      const entry = createBackupEntry(row);
      batch.entries.push(entry);
      await this.backups.save(batch);
      results.push(await this.pushEntry(type, entry));
      await this.backups.save(batch);
    }
    return { batchId: batch.entries.length ? batch.id : null, results };
  }

  async pushEntry(type, entry) {
    const isNew = entry.action === 'create';
    try {
      if (isNew) {
        const { data } = await this.target.create(type.targetPlural, entry.after);
        entry.documentId = data.documentId;
      } else {
        await this.target.update(type.targetPlural, entry.documentId, entry.after);
      }
      entry.state = 'pushed';
      return { key: entry.key, ok: true, message: isNew ? 'Created' : 'Updated' };
    } catch (error) {
      entry.state = 'failed';
      entry.error = error.message;
      return { key: entry.key, ok: false, message: error.message };
    }
  }

  async undo(id) {
    const batch = await this.backups.load(id);
    if (batch.target !== this.target.base) {
      throw new Error(`This backup belongs to ${batch.target}.`);
    }
    const type = this.getType(batch.uid);
    const [published, drafts] = (await this.listTarget(type)).map(indexById);

    const results = [];
    for (const entry of batch.entries.filter(({ state }) => state === 'pushed').reverse()) {
      const live = published.get(entry.documentId);
      results.push(await this.undoEntry(type, entry, live, drafts.get(entry.documentId)));
      await this.backups.save(batch);
    }
    return { results };
  }

  async undoEntry(type, entry, live, draft) {
    const { key, action, documentId, before, after } = entry;
    if (!live) return { key, ok: false, message: 'The entry is no longer on the target.' };

    const pushedFields = type.fields.filter(({ name }) => name in after);
    if (!same(project(live, pushedFields), after) || hasDraftChanges(draft, live)) {
      return { key, ok: false, message: 'Edited on the target after the push. Not touched.' };
    }

    const isNew = action === 'create';
    try {
      if (isNew) await this.target.remove(type.targetPlural, documentId);
      else await this.target.update(type.targetPlural, documentId, before);
      entry.state = 'undone';
      return { key, ok: true, message: isNew ? 'Removed' : 'Restored' };
    } catch (error) {
      return { key, ok: false, message: error.message };
    }
  }

  history() {
    return this.backups.history(this.target.base);
  }
}
