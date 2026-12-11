/**
 * Deterministically serialize JSON values so object key order
 * does not change the resulting hash.
 */
export function canonicalize(value) {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }

  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalize(item)).join(",")}]`;
  }

  const sortedKeys = Object.keys(value).sort();
  const entries = sortedKeys
    .filter((key) => value[key] !== undefined)
    .map((key) => `${JSON.stringify(key)}:${canonicalize(value[key])}`);

  return `{${entries.join(",")}}`;
}