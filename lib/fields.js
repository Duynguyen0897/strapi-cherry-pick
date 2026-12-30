import { createHash } from 'node:crypto';

const SCALAR = new Set([
  'string',
  'text',
  'richtext',
  'blocks',
  'email',
  'uid',
  'integer',
  'biginteger',
  'float',
  'decimal',
  'date',
  'time',
  'datetime',
  'timestamp',
  'boolean',
  'enumeration',
  'json',
]);
const SKIP_REASONS = {
  media: 'is media',
  relation: 'is a relation',
  dynamiczone: 'is a dynamic zone',
};
const META = new Set(['id', 'createdAt', 'updatedAt', 'publishedAt', 'locale', 'localizations']);

const isObject = (value) => value !== null && typeof value === 'object';

function sortDeep(value) {
  if (Array.isArray(value)) return value.map(sortDeep);
  if (!isObject(value)) return value ?? null;
  const keys = Object.keys(value).sort();
  return Object.fromEntries(keys.map((key) => [key, sortDeep(value[key])]));
}

const serialize = (value) => JSON.stringify(sortDeep(value));

export const same = (a, b) => serialize(a) === serialize(b);

export const hash = (value) =>
  createHash('sha256').update(serialize(value)).digest('hex').slice(0, 16);

export const isEmpty = (value) =>
  value === null || value === undefined || (Array.isArray(value) && !value.length);

export function comparable(value) {
  if (Array.isArray(value)) return value.map(comparable);
  if (!isObject(value)) return value;
  const content = Object.entries(value).filter(([key]) => !META.has(key));
  return Object.fromEntries(content.map(([key, item]) => [key, comparable(item)]));
}

const attrsOf = (type) => type.schema.attributes;

function componentShape(uid, components) {
  const attributes = attrsOf(components.find((c) => c.uid === uid));
  return Object.fromEntries(Object.entries(attributes).map(([name, attr]) => [name, attr.type]));
}

function componentIsSimple(uid, components) {
  const c = components.find((x) => x.uid === uid);
  return !!c && Object.values(attrsOf(c)).every((attr) => SCALAR.has(attr.type) && !attr.private);
}

function isSameComponent(source, target, sourceComponents, targetComponents) {
  return (
    source.component === target.component &&
    !!source.repeatable === !!target.repeatable &&
    componentIsSimple(source.component, sourceComponents) &&
    componentIsSimple(target.component, targetComponents) &&
    same(
      componentShape(source.component, sourceComponents),
      componentShape(target.component, targetComponents),
    )
  );
}

function getSkipReason(source, target, sourceComponents, targetComponents) {
  if (!target) return 'does not exist on the target';
  if (target.type !== source.type) return `has another type on the target (${target.type})`;
  if (SCALAR.has(source.type)) return null;
  if (source.type === 'component') {
    return isSameComponent(source, target, sourceComponents, targetComponents)
      ? null
      : 'is a component with nested content, media, relations, or a different shape';
  }
  return SKIP_REASONS[source.type] || `has unsupported type ${source.type}`;
}

export function planFields(sourceType, targetType, sourceComponents, targetComponents) {
  const sourceAttrs = attrsOf(sourceType);
  const targetAttrs = attrsOf(targetType);
  const fields = [];
  const skipped = [];
  const notes = [];

  for (const [name, attr] of Object.entries(sourceAttrs)) {
    if (META.has(name) || name === 'createdBy' || name === 'updatedBy') continue;
    if (attr.private || attr.type === 'password') {
      notes.push(`"${name}" is private. It is never compared or copied.`);
      continue;
    }
    const reason = getSkipReason(attr, targetAttrs[name], sourceComponents, targetComponents);
    if (reason) skipped.push({ name, reason });
    else fields.push({ name, type: attr.type });
  }
  for (const [name, attr] of Object.entries(targetAttrs)) {
    if (sourceAttrs[name] || !attr.required) continue;
    notes.push(`"${name}" is required on the target only. Creating entries will fail.`);
  }
  if (sourceType.schema.pluginOptions?.i18n?.localized) {
    notes.push('This type is localized. Only the default locale is compared and pushed.');
  }
  return { fields, skipped, notes };
}

export function pickKey(type, fields) {
  const attributes = attrsOf(type);
  const usable = fields
    .filter((f) => ['uid', 'string', 'email', 'integer', 'biginteger'].includes(f.type))
    .map((f) => f.name);
  const suggested =
    usable.find((name) => name === 'slug') ||
    usable.find((name) => attributes[name].type === 'uid') ||
    usable.find((name) => attributes[name].unique) ||
    'documentId';
  return { options: [...usable, 'documentId'], suggested };
}

function cleanComponent(value) {
  if (Array.isArray(value)) return value.map(cleanComponent);
  if (!isObject(value)) return value ?? null;
  return Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'id'));
}

export function project(entry, fields) {
  const values = fields.map(({ name, type }) => {
    const value = entry[name] ?? null;
    return [name, type === 'component' ? cleanComponent(value) : value];
  });
  return Object.fromEntries(values);
}
