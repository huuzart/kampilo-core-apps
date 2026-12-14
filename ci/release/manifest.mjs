import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, opendir, realpath } from 'node:fs/promises';
import path from 'node:path';
import { PRODUCT_VERSION, readVersion } from './version.mjs';

// This policy is trusted source code. A manifest cannot expand its own allowlist.
export const LIMITS = Object.freeze({ fileBytes: 32 * 1024 * 1024, totalBytes: 512 * 1024 * 1024, files: 30000, entries: 50000, manifestBytes: 8 * 1024 * 1024 });
const ROOT_FILES = new Set(['artisan', 'composer.json', 'composer.lock', 'package.json', 'pnpm-lock.yaml', 'version.json', 'LICENSE', 'NOTICE']);
const PREFIXES = ['app/', 'catalogue/', 'bootstrap/', 'config/', 'contracts/', 'database/migrations/', 'lang/', 'packages/', 'public/', 'resources/views/', 'routes/', 'vendor/'];
const REQUIRED = ['artisan', 'bootstrap/app.php', 'composer.json', 'composer.lock', 'package.json', 'pnpm-lock.yaml', 'version.json', 'public/index.php', 'public/build/manifest.json', 'vendor/autoload.php'];
const LOCKS = ['composer.lock', 'pnpm-lock.yaml'];
const HASH = /^[a-f0-9]{64}$/;
// Identifiers are metadata, never filesystem paths or executable names.
const APP_ID = /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)*$/;
const RESERVED = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;
const DENIED_SEGMENTS = /^(?:\.env(?:\..*)?|\.git|\.github|\.ssh|\.aws|node_modules|tests?|coverage|screenshots?|traces?|profiles?|browser-profiles?|playwright-report|test-results)$/i;
const DENIED_FILES = /(?:^|\/)(?:auth\.json|credentials(?:\..*)?|id_rsa|id_ed25519|known_hosts|cookies?(?:\.(?!php$).*)?|(?:storage|session)[-_]?state(?:\..*)?|\.DS_Store)$|\.(?:sqlite3?|db|sql|dump|log|har|trace|cookie|bak|zip|tar|gz|7z|p12|pfx|key|pem|map)$/i;
const PRIVATE_KEY = /-----BEGIN (?:[A-Z0-9 ]*PRIVATE KEY|OPENSSH PRIVATE KEY)-----/;
const TOKEN = /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,}|(?:AKIA|ASIA)[A-Z0-9]{16})\b/;
const CREDENTIAL_URL = /\b(?:https?|mysql|postgres(?:ql)?):\/\/[^\s/:"']+:[^\s/@"']+@/i;
const BEARER_LITERAL = /\bBearer\s+[A-Za-z0-9_.=-]{24,}/;
const SECRET_ASSIGNMENT = /(?:^|[\s{,])['"]?(?:DB_PASSWORD|SMTP_PASSWORD|MAIL_PASSWORD|APP_KEY|AWS_SECRET_ACCESS_KEY|GITHUB_TOKEN)['"]?\s*[:=]\s*['"]?([^\r\n'",}]+)['"]?/gm;
const PLACEHOLDER = /^(?:|null|CHANGEME|REPLACE_ME|PLACEHOLDER|<[^>]+>|\$\{[^}]+\})$/;
const LOCAL_PATH = /(?:[A-Za-z]:[\\/]Users[\\/]|\/home\/runner\/work\/|\/Users\/[^/]+\/)/;

export class ReleaseError extends Error {
  constructor(code) { super(code); this.name = 'ReleaseError'; this.code = code; }
}

function fail(code) { throw new ReleaseError(code); }
function sha256(bytes) { return createHash('sha256').update(bytes).digest('hex'); }
function plainObject(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
function exactKeys(value, expected) {
  return plainObject(value) && Object.keys(value).sort().join('|') === [...expected].sort().join('|');
}

export function validatePath(relative) {
  if (typeof relative !== 'string' || relative.length === 0 || relative.length > 240 || !/^[A-Za-z0-9._/@-]+$/.test(relative) || relative.startsWith('/') || relative.includes('//')) fail('UNSAFE_PATH');
  for (const segment of relative.split('/')) {
    if (!segment || segment === '.' || segment === '..' || segment.endsWith('.') || RESERVED.test(segment)) fail('UNSAFE_PATH');
    if (DENIED_SEGMENTS.test(segment)) fail('FORBIDDEN_PAYLOAD');
    // Symfony's vendor namespace Session/Storage contains PHP code, not runtime data.
    if (segment.toLowerCase() === 'storage' && !(segment === 'Storage' && relative.startsWith('vendor/'))) fail('FORBIDDEN_PAYLOAD');
    if (segment.startsWith('.') && !(relative === 'public/.htaccess' && segment === '.htaccess')) fail('FORBIDDEN_DOTFILE');
  }
  if (relative === 'public/hot') fail('FORBIDDEN_PAYLOAD');
  const vendorCookieDirectory = relative.startsWith('vendor/') && relative.endsWith('/Cookie');
  if ((DENIED_FILES.test(relative) && !vendorCookieDirectory) || /^bootstrap\/cache(?:\/|$)/i.test(relative) || /^vendor\/bin(?:\/|$)/i.test(relative)) fail('FORBIDDEN_PAYLOAD');
  return relative;
}

function allowedFile(relative) {
  validatePath(relative);
  // Cookie is a PHP namespace directory, never an extensionless capture file.
  if (relative.endsWith('/Cookie')) fail('FORBIDDEN_PAYLOAD');
  if (!ROOT_FILES.has(relative) && !PREFIXES.some((prefix) => relative.startsWith(prefix))) fail('NOT_ALLOWLISTED');
  // PHP may execute only at the known public front controller.
  if (relative.startsWith('public/') && /\.(?:php\d*|phtml|phar)$/i.test(relative) && relative !== 'public/index.php') fail('PUBLIC_EXECUTABLE');
  if (/\.(?:exe|dll|bat|cmd|ps1|sh|so|dylib)$/i.test(relative)) fail('FORBIDDEN_EXECUTABLE');
}

function checkContent(bytes, relative) {
  const text = bytes.toString('utf8');
  if (PRIVATE_KEY.test(text) || TOKEN.test(text) || CREDENTIAL_URL.test(text) || BEARER_LITERAL.test(text)) fail('SECRET_PATTERN');
  for (const match of text.matchAll(SECRET_ASSIGNMENT)) {
    const value = match[1].trim();
    // Laravel's key generator concatenates a variable after an empty ENV prefix.
    // This is PHP source syntax, not a literal credential; real values still fail.
    if (relative.endsWith('.php') && /^\.\$[A-Za-z_][A-Za-z0-9_]*;?$/.test(value)) continue;
    if (!PLACEHOLDER.test(value) && !value.startsWith('process.env.') && !value.startsWith('env(')) fail('SECRET_PATTERN');
  }
  if (LOCAL_PATH.test(text)) fail('DEVELOPMENT_PATH');
}

function bounds(overrides = {}) {
  if (!plainObject(overrides) || Object.keys(overrides).some((key) => !(key in LIMITS))) fail('INVALID_LIMITS');
  const limits = { ...LIMITS, ...overrides };
  for (const [key, value] of Object.entries(limits)) {
    if (!Number.isSafeInteger(value) || value <= 0 || value > LIMITS[key]) fail('INVALID_LIMITS');
  }
  return limits;
}

function sameFile(a, b) { return a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs; }

async function readPayloadFile(absolute, before, limits, relative) {
  if (!before.isFile() || before.nlink !== 1) fail('UNSAFE_FILE_TYPE');
  if (before.size > limits.fileBytes) fail('FILE_SIZE_LIMIT');
  const handle = await open(absolute, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const opened = await handle.stat();
    if (!sameFile(before, opened)) fail('PAYLOAD_CHANGED');
    // Bound allocation even if a file is concurrently appended to.
    const buffer = Buffer.alloc(before.size + 1);
    let length = 0;
    while (length < buffer.length) {
      const result = await handle.read(buffer, length, buffer.length - length, null);
      if (result.bytesRead === 0) break;
      length += result.bytesRead;
    }
    const bytes = buffer.subarray(0, length);
    const after = await lstat(absolute);
    if (!sameFile(before, after) || !sameFile(opened, await handle.stat()) || bytes.length !== before.size) fail('PAYLOAD_CHANGED');
    checkContent(bytes, relative);
    return { bytes: bytes.length, sha256: sha256(bytes) };
  } finally { await handle.close(); }
}

export async function inventory(root, options = {}) {
  const limits = bounds(options);
  const suppliedRoot = path.resolve(root);
  const rootInfo = await lstat(suppliedRoot);
  if (rootInfo.isSymbolicLink() || !rootInfo.isDirectory()) fail('UNSAFE_ROOT');
  const resolvedRoot = await realpath(suppliedRoot);
  const found = [];
  const seen = new Set();
  let total = 0;
  let entriesVisited = 0;
  async function walk(directory, prefix = '') {
    const entries = await opendir(directory);
    for await (const entry of entries) {
      entriesVisited += 1;
      if (entriesVisited > limits.entries) fail('ENTRY_COUNT_LIMIT');
      const relative = prefix + entry.name;
      validatePath(relative);
      const folded = relative.toLowerCase();
      if (seen.has(folded)) fail('CASE_COLLISION');
      seen.add(folded);
      const absolute = path.join(directory, entry.name);
      const information = await lstat(absolute);
      if (information.isSymbolicLink()) fail('SYMLINK');
      const resolved = await realpath(absolute);
      const within = path.relative(resolvedRoot, resolved);
      if (within === '..' || within.startsWith(`..${path.sep}`) || path.isAbsolute(within)) fail('PATH_ESCAPE');
      if (information.isDirectory()) {
        // Reject even empty unapproved trees, before traversing their contents.
        if (!PREFIXES.some((allowed) => (relative + '/').startsWith(allowed) || allowed.startsWith(relative + '/'))) fail('NOT_ALLOWLISTED');
        await walk(absolute, relative + '/');
      } else {
        allowedFile(relative);
        if (found.length >= limits.files) fail('FILE_COUNT_LIMIT');
        let item;
        try { item = await readPayloadFile(absolute, information, limits, relative); }
        catch (error) { if (error instanceof ReleaseError) error.relativePath = relative; throw error; }
        total += item.bytes;
        if (total > limits.totalBytes) fail('TOTAL_SIZE_LIMIT');
        found.push({ path: relative, ...item });
      }
    }
  }
  await walk(resolvedRoot);
  return found.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
}

function validateMetadata(metadata) {
  if (!exactKeys(metadata, ['application', 'version', 'commit', 'toolchain', 'appset'])) fail('INVALID_METADATA');
  if (typeof metadata.version !== 'string' || (metadata.version !== metadata.version.trim() || !PRODUCT_VERSION.test(metadata.version))) fail('INVALID_METADATA');
  if (metadata.application !== 'core' || typeof metadata.commit !== 'string' || metadata.commit.length !== 40 || !/^[a-f0-9]{40}$/.test(metadata.commit)) fail('INVALID_METADATA');
  if (!exactKeys(metadata.toolchain, ['php', 'composer', 'node', 'pnpm']) || Object.values(metadata.toolchain).some((value) => typeof value !== 'string' || !/^\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?$/.test(value))) fail('INVALID_TOOLCHAIN');
  if (!Array.isArray(metadata.appset) || metadata.appset.length > 100 || metadata.appset.some((app) => !exactKeys(app, ['id', 'version']) || typeof app.id !== 'string' || app.id.length > 64 || !APP_ID.test(app.id) || typeof app.version !== 'string' || !/^\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?$/.test(app.version))) fail('INVALID_APPSET');
  if (new Set(metadata.appset.map((app) => app.id)).size !== metadata.appset.length) fail('INVALID_APPSET');
}

function validateManifest(manifest, limits) {
  if (!exactKeys(manifest, ['schema', 'application', 'version', 'commit', 'toolchain', 'appset', 'dependencyLocks', 'files', 'totalBytes']) || manifest.schema !== 'kampilo.release.v1') fail('INVALID_MANIFEST');
  validateMetadata({ application: manifest.application, version: manifest.version, commit: manifest.commit, toolchain: manifest.toolchain, appset: manifest.appset });
  if (!Array.isArray(manifest.files) || manifest.files.length > limits.files) fail('INVALID_MANIFEST');
  const seen = new Set();
  let total = 0;
  for (const item of manifest.files) {
    if (!exactKeys(item, ['path', 'bytes', 'sha256'])) fail('INVALID_MANIFEST');
    allowedFile(item.path);
    const folded = item.path.toLowerCase();
    if (seen.has(folded)) fail('DUPLICATE_PATH');
    seen.add(folded);
    if (!Number.isSafeInteger(item.bytes) || item.bytes < 0 || item.bytes > limits.fileBytes || !HASH.test(item.sha256)) fail('INVALID_MANIFEST');
    total += item.bytes;
  }
  if (total > limits.totalBytes || total !== manifest.totalBytes) fail('INVALID_MANIFEST');
  if (REQUIRED.some((file) => !manifest.files.some((item) => item.path === file))) fail('INCOMPLETE_PAYLOAD');
  if (!exactKeys(manifest.dependencyLocks, LOCKS)) fail('INVALID_LOCKS');
  for (const lock of LOCKS) {
    if (!HASH.test(manifest.dependencyLocks[lock]) || manifest.files.find((item) => item.path === lock)?.sha256 !== manifest.dependencyLocks[lock]) fail('INVALID_LOCKS');
  }
}

export async function createManifest(root, metadata, options = {}) {
  validateMetadata(metadata);
  const files = await inventory(root, options);
  await readVersion(root, { application: metadata.application, version: metadata.version, commit: metadata.commit });
  const manifest = { schema: 'kampilo.release.v1', ...metadata, dependencyLocks: Object.fromEntries(LOCKS.map((lock) => [lock, files.find((file) => file.path === lock)?.sha256])), files, totalBytes: files.reduce((sum, file) => sum + file.bytes, 0) };
  validateManifest(manifest, bounds(options));
  const bytes = Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  if (bytes.length > bounds(options).manifestBytes) fail('MANIFEST_SIZE_LIMIT');
  return bytes;
}

export function signManifest(bytes, privateKey) {
  const key = createPrivateKey(privateKey);
  if (key.asymmetricKeyType !== 'ed25519') fail('WRONG_KEY_TYPE');
  return sign(null, bytes, key);
}

export async function verifyRelease(root, manifestBytes, signatureBytes, trustedPublicKey, options = {}) {
  const limits = bounds(options);
  if (!Buffer.isBuffer(manifestBytes) || manifestBytes.length > limits.manifestBytes || !Buffer.isBuffer(signatureBytes) || signatureBytes.length !== 64) fail('INVALID_SIGNATURE_INPUT');
  const key = createPublicKey(trustedPublicKey);
  if (key.asymmetricKeyType !== 'ed25519') fail('WRONG_KEY_TYPE');
  if (!verify(null, manifestBytes, key, signatureBytes)) fail('INVALID_SIGNATURE');
  let manifest;
  try { manifest = JSON.parse(manifestBytes.toString('utf8')); } catch { fail('INVALID_MANIFEST'); }
  validateManifest(manifest, limits);
  const actual = await inventory(root, options);
  if (actual.length !== manifest.files.length) fail('INVENTORY_MISMATCH');
  const expected = new Map(manifest.files.map((item) => [item.path, item]));
  for (const item of actual) {
    const recorded = expected.get(item.path);
    if (!recorded || recorded.bytes !== item.bytes || recorded.sha256 !== item.sha256) fail('FILE_MISMATCH');
  }
  await readVersion(root, { application: manifest.application, version: manifest.version, commit: manifest.commit });
  return { status: 'VERIFIED_INVENTORY', application: manifest.application, version: manifest.version, commit: manifest.commit, appset: manifest.appset, manifestSha256: sha256(manifestBytes), files: actual.length, totalBytes: manifest.totalBytes };
}
