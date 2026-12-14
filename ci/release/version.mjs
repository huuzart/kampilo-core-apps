import { readFile } from 'node:fs/promises';
import path from 'node:path';

// Numeric SemVer prerelease identifiers permit zero, but never leading zeros.
export const PRODUCT_VERSION = /^(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)(?:-(?:alpha|beta|rc)\.(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*))*)?$/;

export function validateVersion(value, expected = {}) {
  const fail = () => { const error = new Error('VERSION_MISMATCH'); error.code = 'VERSION_MISMATCH'; throw error; };
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).sort().join('|') !== ['apiMajor', 'application', 'commit', 'version'].join('|')) fail();
  if (value.application !== 'core' || typeof value.version !== 'string' || (value.version !== value.version.trim() || !PRODUCT_VERSION.test(value.version)) || value.apiMajor !== 1 || !(value.commit === null || typeof value.commit === 'string' && value.commit.length === 40 && /^[a-f0-9]{40}$/.test(value.commit))) fail();
  for (const [key, val] of Object.entries(expected)) if (value[key] !== val) fail();
  return value;
}
export async function readVersion(root, expected = {}) {
  const bytes = await readFile(path.join(root, 'version.json'));
  if (bytes.length > 2048) { const error = new Error('VERSION_MISMATCH'); error.code = 'VERSION_MISMATCH'; throw error; }
  return validateVersion(JSON.parse(bytes.toString('utf8')), expected);
}
