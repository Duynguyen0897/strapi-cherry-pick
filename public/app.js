import { diffLines } from './diff.js';

const byId = (id) => document.getElementById(id);
const boot = JSON.parse(byId('boot').textContent);

const LINE_PREFIX = { add: '+ ', del: '- ', same: '  ' };
const STATUS_LABEL = { new: 'New', changed: 'Changed' };

const state = {
  types: [],
  targetUrl: '',
  selected: new Map(),
  confirmedSkips: new Set(),
};

function createElement(tag, props = {}, ...children) {
  const element = Object.assign(document.createElement(tag), props);
  element.append(...children);
  return element;
}

const pluralize = (count) => `${count} ${count === 1 ? 'entry' : 'entries'}`;

function showMessage(text = '', isError = false) {
  const message = byId('message');
  message.hidden = !text;
  message.textContent = text;
  message.className = isError ? 'error' : '';
  if (text) window.scrollTo({ top: 0 });
}

function showResults(results) {
  const lines = results.map(({ ok, key, message }) => `${ok ? 'OK' : 'Failed'} ${key}: ${message}`);
  showMessage(
    lines.join('\n'),
    results.some(({ ok }) => !ok),
  );
}

async function callApi(name, body = {}) {
  document.body.inert = true;
  try {
    const response = await fetch(`/api/${name}`, {
      method: 'POST',
      headers: { 'x-cherry-secret': boot.secret },
      body: JSON.stringify(body),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    return result;
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    throw new Error('The local app is not running any more. Start it again.', { cause: error });
  } finally {
    document.body.inert = false;
  }
}

const withErrors = (handler) => async (event) => {
  event.preventDefault();
  showMessage();
  try {
    await handler();
  } catch (error) {
    showMessage(error.message, true);
  }
};

function confirmAction({ title, text, items, action }) {
  const dialog = byId('dialog');
  byId('dialog-title').textContent = title;
  byId('dialog-text').textContent = text;
  byId('dialog-items').replaceChildren(
    ...items.map((item) => createElement('li', { textContent: item })),
  );
  byId('dialog-confirm').textContent = action;
  dialog.returnValue = '';
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), {
      once: true,
    });
  });
}

const getSelectedType = () => state.types.find(({ uid }) => uid === byId('type').value);

const canSelect = (row) =>
  !row.blocked && (!row.skipped.length || state.confirmedSkips.has(row.key));

function updateSelectionBar() {
  byId('selection-bar').hidden = !state.selected.size;
  byId('selection-count').textContent = `${pluralize(state.selected.size)} selected`;
}

function clearSelection() {
  state.selected.clear();
  state.confirmedSkips.clear();
  updateSelectionBar();
}

function toText(value) {
  if (value === null || value === undefined) return '';
  return typeof value === 'string' ? value : JSON.stringify(value, null, 2);
}

function renderChange({ field, from, to }) {
  const lines = diffLines(toText(from), toText(to)).map(({ kind, text }) =>
    createElement('div', { className: `line ${kind}`, textContent: LINE_PREFIX[kind] + text }),
  );
  return createElement(
    'div',
    { className: 'field' },
    createElement('span', { textContent: field }),
    createElement('div', { className: 'lines' }, ...lines),
  );
}

function renderCheckbox(row) {
  const checkbox = createElement('input', {
    type: 'checkbox',
    disabled: !canSelect(row),
    ariaLabel: `Select ${row.title}`,
  });
  checkbox.addEventListener('change', () => {
    if (checkbox.checked) state.selected.set(row.key, row);
    else state.selected.delete(row.key);
    updateSelectionBar();
  });
  return checkbox;
}

function renderSkipNotice(row, rowCheckbox) {
  const fields = row.skipped.map(({ name, reason }) => `"${name}" ${reason}`).join('; ');
  const consent = createElement('input', { type: 'checkbox' });
  consent.addEventListener('change', () => {
    if (consent.checked) {
      state.confirmedSkips.add(row.key);
    } else {
      state.confirmedSkips.delete(row.key);
      state.selected.delete(row.key);
      rowCheckbox.checked = false;
    }
    rowCheckbox.disabled = !canSelect(row);
    updateSelectionBar();
  });
  const label =
    row.status === 'new'
      ? 'Create it without these fields'
      : 'Leave these fields as they are on the target';
  return createElement(
    'div',
    { className: 'note' },
    createElement('p', { textContent: `Not copied: ${fields}.` }),
    createElement('label', {}, consent, label),
  );
}

function renderRow(row) {
  const checkbox = renderCheckbox(row);
  const changes = createElement(
    'div',
    { className: 'diff', hidden: true },
    ...row.changes.map(renderChange),
  );
  const toggle = createElement('button', { textContent: 'Show changes', ariaExpanded: 'false' });
  toggle.addEventListener('click', () => {
    changes.hidden = !changes.hidden;
    toggle.textContent = changes.hidden ? 'Show changes' : 'Hide changes';
    toggle.ariaExpanded = String(!changes.hidden);
  });

  const name = createElement(
    'div',
    { className: 'name' },
    createElement('b', { textContent: row.title }),
    createElement('span', { className: 'key', textContent: row.key }),
  );
  const status = createElement('span', {
    className: `tag ${row.status}`,
    textContent: STATUS_LABEL[row.status],
  });

  const notes = row.warnings.map((text) =>
    createElement('p', { className: 'note', textContent: text }),
  );
  if (row.blocked) {
    const text = `Cannot push. ${row.blocked}`;
    notes.unshift(createElement('p', { className: 'note', textContent: text }));
  } else if (row.skipped.length) {
    notes.unshift(renderSkipNotice(row, checkbox));
  }
  const header = createElement('div', { className: 'head' }, checkbox, name, status, toggle);
  return createElement('div', { className: 'row' }, header, ...notes, changes);
}

function getSummary({ rows, targetOnly, noKey }, key) {
  const different = rows.filter(({ status }) => status !== 'same').length;
  const parts = [
    different ? `${different} different` : 'No differences',
    `${rows.length - different} identical`,
  ];
  if (targetOnly.length) parts.push(`${targetOnly.length} only on the target (left alone)`);
  if (noKey) parts.push(`${noKey} skipped because "${key}" is empty`);
  return parts.join(' | ');
}

async function loadComparison() {
  const { uid, notes } = getSelectedType();
  const key = byId('key').value;
  clearSelection();
  byId('rows').replaceChildren();
  byId('notes').replaceChildren(
    ...notes.map((text) => createElement('p', { className: 'note', textContent: text })),
  );
  byId('summary').textContent = '';
  const comparison = await callApi('compare', { uid, key });
  byId('summary').textContent = getSummary(comparison, key);
  byId('rows').replaceChildren(
    ...comparison.rows.filter(({ status }) => status !== 'same').map(renderRow),
  );
}

async function undoPush(id, entries) {
  const confirmed = await confirmAction({
    title: 'Undo this push?',
    text: `This changes ${state.targetUrl}. Entries edited since the push are left alone.`,
    items: entries.map(
      ({ title, action }) =>
        `${title}: ${action === 'create' ? 'delete it' : 'restore the old version'}`,
    ),
    action: 'Undo',
  });
  if (!confirmed) return;
  const { results } = await callApi('undo', { id });
  await loadComparison();
  await loadHistory();
  showResults(results);
}

function renderBatch({ id, at, typeName, entries }) {
  const undoable = entries.filter(({ state: entryState }) => entryState === 'pushed');
  const button = createElement('button', {
    textContent: undoable.length ? 'Undo' : 'Nothing to undo',
    disabled: !undoable.length,
  });
  button.addEventListener(
    'click',
    withErrors(() => undoPush(id, undoable)),
  );
  const details = createElement(
    'div',
    {},
    createElement('b', { textContent: entries.map(({ title }) => title).join(', ') }),
    createElement('p', {
      className: 'soft',
      textContent: `${typeName} | ${new Date(at).toLocaleString()}`,
    }),
  );
  return createElement('div', { className: 'batch' }, details, button);
}

async function loadHistory() {
  const batches = await callApi('history');
  const empty = createElement('p', {
    className: 'soft',
    textContent: 'Nothing pushed yet. A backup is saved before every push.',
  });
  byId('history').replaceChildren(...(batches.length ? batches.map(renderBatch) : [empty]));
}

function renderKeyOptions() {
  const { key } = getSelectedType();
  byId('key').replaceChildren(
    ...key.options.map((name) => createElement('option', { value: name, textContent: name })),
  );
  byId('key').value = key.suggested;
}

function showWorkspace(isVisible) {
  byId('connect').hidden = isVisible;
  byId('workspace').hidden = !isVisible;
}

async function connect() {
  const { types, source, target } = await callApi('connect', {
    source: { url: byId('source-url').value, token: byId('source-token').value },
    target: { url: byId('target-url').value, token: byId('target-token').value },
  });
  if (!types.length) throw new Error('These servers have no collection type in common.');

  state.types = types;
  state.targetUrl = target;
  byId('source-token').value = '';
  byId('target-token').value = '';
  byId('source-name').textContent = source;
  byId('target-name').textContent = target;
  byId('type').replaceChildren(
    ...types.map(({ uid, name }) => createElement('option', { value: uid, textContent: name })),
  );
  renderKeyOptions();
  showWorkspace(true);
  await loadComparison();
  await loadHistory();
}

async function pushSelected() {
  const rows = [...state.selected.values()];
  const confirmed = await confirmAction({
    title: `Push ${pluralize(rows.length)}?`,
    text: `They go live on ${state.targetUrl} right away.`,
    items: rows.map(({ title, status, changes }) => {
      const fields = changes.map(({ field }) => field).join(', ');
      return `${title} (${status === 'new' ? 'create' : `update ${fields}`})`;
    }),
    action: 'Push',
  });
  if (!confirmed) return;
  const { results } = await callApi('push', {
    uid: byId('type').value,
    key: byId('key').value,
    items: rows.map(({ key, hash }) => ({
      key,
      hash,
      allowSkipped: state.confirmedSkips.has(key),
    })),
  });
  await loadComparison();
  await loadHistory();
  showResults(results);
}

function fillDefaults(side) {
  byId(`${side}-url`).value = boot[side].url;
  if (boot[side].hasToken) byId(`${side}-token`).placeholder = 'Already set';
}

byId('connect-form').addEventListener('submit', withErrors(connect));
byId('push').addEventListener('click', withErrors(pushSelected));
byId('refresh').addEventListener('click', withErrors(loadComparison));
byId('key').addEventListener('change', withErrors(loadComparison));
byId('type').addEventListener(
  'change',
  withErrors(async () => {
    renderKeyOptions();
    await loadComparison();
  }),
);
byId('change-servers').addEventListener('click', () => {
  showMessage();
  clearSelection();
  showWorkspace(false);
});
byId('dialog-cancel').addEventListener('click', () => byId('dialog').close());
byId('dialog-confirm').addEventListener('click', () => byId('dialog').close('confirm'));

fillDefaults('source');
fillDefaults('target');
if (boot.demo) {
  byId('subtitle').textContent = 'Demo with two fake servers. Nothing real is changed.';
}
