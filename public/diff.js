const MAX_DIFF_CELLS = 400_000;

const splitLines = (text) => (text === '' ? [] : text.split('\n'));

function buildLcsTable(oldLines, newLines) {
  const table = Array.from(
    { length: oldLines.length + 1 },
    () => new Uint32Array(newLines.length + 1),
  );
  for (let i = oldLines.length - 1; i >= 0; i--) {
    for (let j = newLines.length - 1; j >= 0; j--) {
      table[i][j] =
        oldLines[i] === newLines[j]
          ? table[i + 1][j + 1] + 1
          : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }
  return table;
}

export function diffLines(oldText, newText) {
  const oldLines = splitLines(oldText);
  const newLines = splitLines(newText);
  const removed = (text) => ({ kind: 'del', text });
  const added = (text) => ({ kind: 'add', text });
  if (oldLines.length * newLines.length > MAX_DIFF_CELLS) {
    return [...oldLines.map(removed), ...newLines.map(added)];
  }

  const table = buildLcsTable(oldLines, newLines);
  const result = [];
  let i = 0;
  let j = 0;
  while (i < oldLines.length && j < newLines.length) {
    if (oldLines[i] === newLines[j]) {
      result.push({ kind: 'same', text: oldLines[i] });
      i++;
      j++;
    } else if (table[i + 1][j] >= table[i][j + 1]) {
      result.push(removed(oldLines[i++]));
    } else {
      result.push(added(newLines[j++]));
    }
  }
  return [...result, ...oldLines.slice(i).map(removed), ...newLines.slice(j).map(added)];
}
