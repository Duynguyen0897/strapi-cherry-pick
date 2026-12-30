import { comparable, hash, isEmpty, project, same } from './fields.js';

function groupByKey(entries, key) {
  const groups = new Map();
  for (const entry of entries) {
    if (hasNoKey(entry, key)) continue;
    const value = String(entry[key]);
    groups.set(value, [...(groups.get(value) || []), entry]);
  }
  return groups;
}

const hasNoKey = (entry, key) => isEmpty(entry[key]) || entry[key] === '';

export const indexById = (entries) => new Map(entries.map((entry) => [entry.documentId, entry]));

export const hasDraftChanges = (draft, published) =>
  !!draft && !same(comparable(draft), comparable(published));

function findSkipped(type, readable, sourceEntry, targetEntry) {
  const unreadable = type.fields
    .filter((field) => !readable.includes(field))
    .map(({ name }) => ({ name, reason: 'was not returned by the API' }));

  const unsupported = [];
  for (const { name, reason } of type.skipped) {
    if (!(name in sourceEntry)) {
      unsupported.push({ name, reason: `${reason}, and this token cannot read it` });
    } else if (!isEmpty(sourceEntry[name]) || !isEmpty(targetEntry?.[name])) {
      unsupported.push({ name, reason });
    }
  }
  return [...unreadable, ...unsupported];
}

function findChanges(fields, before, after) {
  return fields
    .filter(({ name }) => (before ? !same(before[name], after[name]) : !isEmpty(after[name])))
    .map(({ name }) => ({ field: name, from: before?.[name] ?? null, to: after[name] }));
}

function findBlocker({ key, keyValue, sources, targets, draftsByKey, draftsById }) {
  const [target] = targets;
  if (sources.length > 1) return `${sources.length} source entries share this ${key}.`;
  if (targets.length > 1) return `${targets.length} target entries share this ${key}.`;
  if (target) {
    return hasDraftChanges(draftsById.get(target.documentId), target)
      ? 'The target has unpublished draft changes. Pushing would publish them too.'
      : null;
  }
  if (key === 'documentId') {
    return 'Strapi does not let the API set a documentId, so new entries need another match field.';
  }
  if (draftsByKey.has(keyValue)) {
    return `The target already has an unpublished draft with this ${key}.`;
  }
  return null;
}

function getStatus(target, changes) {
  if (!target) return 'new';
  return changes.length ? 'changed' : 'same';
}

export function compareEntries({ type, key, sourceEntries, targetEntries, targetDrafts }) {
  const sourcesByKey = groupByKey(sourceEntries, key);
  const targetsByKey = groupByKey(targetEntries, key);
  const draftsByKey = groupByKey(targetDrafts, key);
  const draftsById = indexById(targetDrafts);

  const rows = [...sourcesByKey].map(([keyValue, sources]) => {
    const targets = targetsByKey.get(keyValue) || [];
    const [source] = sources;
    const [target] = targets;
    const readable = type.fields.filter(
      ({ name }) => name in source && (!target || name in target),
    );
    const before = target ? project(target, readable) : null;
    const after = project(source, readable);
    const changes = findChanges(readable, before, after);
    const skipped = findSkipped(type, readable, source, target);
    const blocked = findBlocker({ key, keyValue, sources, targets, draftsByKey, draftsById });
    const targetId = target?.documentId ?? null;
    const linksToUploads = changes.some(({ to }) => JSON.stringify(to)?.includes('/uploads/'));

    return {
      key: keyValue,
      title: String(source.title ?? source.name ?? source.headline ?? keyValue),
      status: getStatus(target, changes),
      blocked,
      changes,
      skipped,
      warnings: linksToUploads
        ? ['The text links to files in /uploads. Those files are not copied.']
        : [],
      targetId,
      before,
      after,
      hash: hash([keyValue, before, after, skipped, blocked, targetId]),
    };
  });

  return {
    rows,
    targetOnly: [...targetsByKey.keys()].filter((value) => !sourcesByKey.has(value)),
    noKey: sourceEntries.filter((entry) => hasNoKey(entry, key)).length,
  };
}
