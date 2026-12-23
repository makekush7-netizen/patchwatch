export function count(rows, keys) {
  let total = 0;
  for (const row of rows) {
    for (const key of keys) if (key === row) total++;
  }
  return total;
}
