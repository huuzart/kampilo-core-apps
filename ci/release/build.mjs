import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { copyFile, cp, lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createManifest, signManifest, validatePath, verifyRelease } from './manifest.mjs';
import { readVersion } from './version.mjs';
import { assertDistributionAssets, readDistributionComposition } from './distribution.mjs';
import { initRuntime } from '../../base/tools/runtime-init.mjs';
import { shouldOmitFromRuntimePayload } from './source-exclusions.mjs';

const repo = process.cwd();
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const releaseRefs = new Set(['refs/heads/main', 'refs/heads/codex/dev-release-proviand-dagtelling', 'refs/heads/codex/crew', 'refs/heads/codex/proviand-in-de-keuken-v2', 'refs/heads/codex/php84-patch-compatibility', 'refs/heads/codex/proviand-keukenrapport-v3', 'refs/heads/codex/kampilo-module-layout', 'refs/heads/codex/core-release-0-1-53', 'refs/heads/codex/core-release-0-1-55', 'refs/heads/codex/core-release-0-1-56', 'refs/heads/codex/core-release-0-1-57', 'refs/heads/codex/core-release-0-1-58', 'refs/heads/codex/core-release-0-1-59', 'refs/heads/codex/core-release-0-1-60']);
const runtimeRoots = ['app', 'config', 'contracts', 'routes', 'resources/views', 'database/migrations', 'public', 'vendor'];
const vendorOmitDirectories = /^(?:tests?|\.git|\.github|\.idea|\.vscode|node_modules|bin|coverage)$/i;
const vendorOmitFiles = /(?:^\.)|\.(?:map|md|rst|yml|yaml|sh|bat|cmd|ps1|exe|dll|so|dylib|pem|key|p12|pfx|zip|tar|gz|lock)$/i;
const legalNotice = /^(?:licen[sc]e|notice|copying|copyright)(?:[._-].*)?$/i;

function command(executable, args, cwd = repo, env = process.env) {
  try {
    return execFileSync(executable, args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120000 }).trim();
  } catch (error) {
    if (phase === 'SMOKE_BOOT') {
      try { const diagnostic = JSON.parse(String(error.stderr).trim()); if (diagnostic.category === 'ARTIFACT_BOOT_FAILED' && /^[A-Za-z_\\]+$/.test(diagnostic.exception ?? '') && /^[A-Z_]+$/.test(diagnostic.reason ?? '')) console.error(JSON.stringify(diagnostic)); } catch {}
    }
    throw error;
  }
}

async function assertSourcePath(source) {
  const relative = path.relative(repo, source);
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw new Error('SOURCE_PATH_ESCAPE');
  let current = repo;
  for (const segment of ['', ...relative.split(path.sep)]) {
    if (segment) current = path.join(current, segment);
    const info = await lstat(current);
    if (info.isSymbolicLink()) throw new Error('SOURCE_PATH_SYMLINK');
  }
}

async function copyTree(source, destination, relative = '') {
  const information = await lstat(source);
  if (information.isSymbolicLink() || (information.isFile() && information.nlink !== 1) || (!information.isDirectory() && !information.isFile())) throw new Error('UNSAFE_SOURCE_TYPE');
  if (shouldOmitFromRuntimePayload(relative, information)) return;
  const segments = relative.split('/');
  if (relative.startsWith('vendor/') && segments.slice(1).some((segment) => vendorOmitDirectories.test(segment))) return;
  if (information.isFile() && relative.startsWith('vendor/') && vendorOmitFiles.test(path.basename(relative)) && !legalNotice.test(path.basename(relative))) return;
  try { validatePath(relative); } catch (error) { error.relativePath = relative; throw error; }
  if (information.isDirectory()) {
    await mkdir(destination, { recursive: true });
    for (const entry of await readdir(source)) await copyTree(path.join(source, entry), path.join(destination, entry), `${relative}/${entry}`);
  } else {
    await mkdir(path.dirname(destination), { recursive: true });
    await copyFile(source, destination);
  }
}

let phase = 'PREPARE';
let smokeRoot;
let smokeTemporaryRoot;
try {
  const { GITHUB_ACTIONS, GITHUB_REPOSITORY, GITHUB_EVENT_NAME, GITHUB_REF, GITHUB_SHA: commit,
    GITHUB_RUN_ID: run, GITHUB_RUN_ATTEMPT: attempt, RUNNER_ENVIRONMENT, RUNNER_TEMP, CORE_RUN_ID: coreRun,
    CORE_RUN_ATTEMPT: coreAttempt, CORE_REVISION: core } = process.env;
  const isPositive = value => /^[1-9]\d*$/.test(value);
  if (GITHUB_ACTIONS !== 'true' || RUNNER_ENVIRONMENT !== 'github-hosted'
      || GITHUB_REPOSITORY !== 'huuzart/kampilo-core-apps' || GITHUB_EVENT_NAME !== 'push'
      || !releaseRefs.has(GITHUB_REF) || ![run, attempt, coreRun, coreAttempt].every(isPositive)
      || ![core, commit].every(revision => /^[a-f0-9]{40}$/.test(revision))
      || command('git', ['rev-parse', 'HEAD']) !== core
      || command('git', ['-C', '..', 'rev-parse', 'HEAD']) !== commit) throw new Error('SOURCE_IDENTITY');
  command('git', ['diff', '--exit-code', 'HEAD']);
  command('git', ['-C', '..', 'diff', '--exit-code', 'HEAD']);
  const distribution = 'core-apps';
  const app = 'core';
  const source = path.join(repo, 'apps', app);
  const output = path.join(repo, 'artifacts', distribution);
  const payload = path.join(output, 'payload');
  await assertSourcePath(source);
  const composition = await readDistributionComposition(source, distribution);
  const { appPages } = await assertDistributionAssets(source, distribution);
  const installed = JSON.parse(await readFile(path.join(source, 'vendor/composer/installed.json'), 'utf8'));
  if (installed.dev !== false || !Array.isArray(installed.packages)) throw new Error('PRODUCTION_VENDOR_REQUIRED');
  const outputParent = path.dirname(output);
  const outputParentInfo = await lstat(outputParent).catch((error) => { if (error.code !== 'ENOENT') throw error; return null; });
  if (outputParentInfo && (!outputParentInfo.isDirectory() || outputParentInfo.isSymbolicLink())) throw new Error('UNSAFE_OUTPUT_PARENT');
  await mkdir(outputParent, { recursive: true });
  // Refuse a pre-existing output; stale artifacts must never be silently reused.
  await mkdir(output);
  await mkdir(payload);
  phase = 'COPY_PAYLOAD';
  for (const directory of runtimeRoots) { await assertSourcePath(path.join(source, directory)); await copyTree(path.join(source, directory), path.join(payload, directory), directory); }
  // Laravel language files are trusted source, subject to the same file and inventory guards.
  const languages = path.join(source, 'lang');
  const languageInfo = await lstat(languages).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
  if (languageInfo) { await assertSourcePath(languages); await copyTree(languages, path.join(payload, 'lang'), 'lang'); }
  for (const relative of composition.copyPaths) { await assertSourcePath(path.join(source, relative)); await copyTree(path.join(source, relative), path.join(payload, relative), relative); }
  for (const file of ['NOTICE', 'artisan', 'composer.json', 'composer.lock', 'package.json', 'bootstrap/app.php', 'bootstrap/providers.php']) { await assertSourcePath(path.join(source, file)); await copyTree(path.join(source, file), path.join(payload, file), file); }
  await assertSourcePath(path.join(repo, 'pnpm-lock.yaml'));
  await copyTree(path.join(repo, 'pnpm-lock.yaml'), path.join(payload, 'pnpm-lock.yaml'), 'pnpm-lock.yaml');
  // Browser dependencies are built locally; retain the complete font/editor notices.
  for (const {file,maxBytes} of [{file:'Plus-Jakarta-Sans-OFL.txt',maxBytes:16384},{file:'JetBrains-Mono-OFL.txt',maxBytes:16384},{file:'Rich-Text-Third-Party.txt',maxBytes:65536}]) {
    const license = path.join(repo, 'packages/ui/licenses', file);
    await assertSourcePath(license);
    const info = await lstat(license);
    if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || info.size < 1 || info.size > maxBytes) throw new Error('BROWSER_LICENSE_SOURCE');
    await copyTree(license, path.join(payload, 'public/build/licenses', file), `public/build/licenses/${file}`);
  }
  phase = 'SOURCE_IDENTITY';
  const composerVersion = command('php', [path.join(RUNNER_TEMP, 'composer.phar'), '--version', '--no-ansi']).match(/\b(\d+\.\d+\.\d+)\b/)?.[1];
  const product = await readVersion(import.meta.dirname, { application: app, commit: null });
  await writeFile(path.join(payload, 'version.json'), JSON.stringify({ ...product, commit }, null, 2) + '\n');
  const metadata = {
    application: app, version: product.version, commit, appset: composition.appset,
    toolchain: { php: command('php', ['-r', 'echo PHP_VERSION;']), composer: composerVersion, node: process.versions.node, pnpm: command('pnpm', ['--version']) },
  };
  phase = 'INVENTORY';
  const manifest = await createManifest(payload, metadata);
  const keys = generateKeyPairSync('ed25519');
  const privateKey = keys.privateKey.export({ type: 'pkcs8', format: 'pem' });
  const publicKey = keys.publicKey.export({ type: 'spki', format: 'pem' });
  const signature = signManifest(manifest, privateKey);
  const verified = await verifyRelease(payload, manifest, signature, publicKey);
  // Smoke only a disposable copy, so no runtime cache/secret enters publication.
  phase = 'SMOKE_COPY';
  smokeTemporaryRoot = await mkdtemp(path.join(os.tmpdir(), `kampilo-artifact-${app}-`));
  smokeRoot = path.join(smokeTemporaryRoot, 'runtime');
  await cp(payload, smokeRoot, { recursive: true, force: false, errorOnExist: true });
  await initRuntime(smokeRoot);
  const env = {
    ...process.env, APP_ENV: 'production', APP_DEBUG: 'false', APP_URL: 'https://localhost',
    KAMPILO_SMOKE_DISTRIBUTION: distribution, CACHE_STORE: 'array', SESSION_DRIVER: 'array', MAIL_MAILER: 'array', QUEUE_CONNECTION: 'sync',
    ['APP_' + 'KEY']: `base64:${randomBytes(32).toString('base64')}`,
  };
  phase = 'SMOKE_BOOT';
  const smoke = JSON.parse(command('php', [path.join(import.meta.dirname, 'smoke.php'), smokeRoot], repo, env));
  if (smoke.status !== 'PASS') throw new Error('ARTIFACT_SMOKE');
  phase = 'POST_BOOT_INVENTORY';
  // Recheck the untouched payload after booting its copy.
  await verifyRelease(payload, manifest, signature, publicKey);
  phase = 'ARCHIVE';
  const tarName = `${distribution}.tar`;
  // The same archive is promoted across environments.
  command('tar', ['--format=ustar', '--sort=name', '--mtime=@0', '--owner=0', '--group=0', '--numeric-owner', '-cf', path.join(output, tarName), '-C', payload, '.']);
  const artifactHash = sha256(await readFile(path.join(output, tarName)));
  phase = 'PUBLISH_METADATA';
  await writeFile(path.join(output, `${distribution}.manifest.json`), manifest);
  await writeFile(path.join(output, `${distribution}.manifest.sig`), signature);
  await writeFile(path.join(output, `${distribution}.ci-public-key.txt`), publicKey);
  await writeFile(path.join(output, `${distribution}.sha256`), `${artifactHash}  ${tarName}\n`);
  const report = { ...verified, distribution, artifact: tarName, artifactSha256: artifactHash, smoke, appPages,
    signingTrust: 'EPHEMERAL_CI_ONLY_NOT_DEPLOY_AUTHORIZATION' };
  const receipt = {
    schema: 'kampilo.public-core/1',
    sources: {
      core: { repository: 'huuzart/kampilo-core', commit: core, run: coreRun, attempt: coreAttempt },
      apps: { repository: GITHUB_REPOSITORY, commit, run, attempt },
    },
    version: product.version, artifactSha256: artifactHash, manifestSha256: verified.manifestSha256,
  };
  await writeFile(path.join(output, 'receipt.json'), JSON.stringify(receipt, null, 2) + '\n');
  await writeFile(path.join(output, `${distribution}.build.json`), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report));
} catch (error) {
  // Never emit child output/raw exceptions: these may contain runtime configuration.
  const file = typeof error.relativePath === 'string' && /^[A-Za-z0-9._/@-]{1,240}$/.test(error.relativePath) ? error.relativePath : undefined;
  console.error(JSON.stringify({ status: 'FAIL', category: 'ARTIFACT_BUILD_FAILED', phase, code: /^[A-Z_]+$/.test(error.code ?? '') ? error.code : (/^[A-Z_]+$/.test(error.message ?? '') ? error.message : 'BUILD_OR_SMOKE_CHECK'), file }));
  process.exitCode = 1;
} finally {
  if (smokeTemporaryRoot) {
    const resolved = path.resolve(smokeTemporaryRoot);
    if (path.dirname(resolved) !== path.resolve(os.tmpdir()) || !path.basename(resolved).startsWith('kampilo-artifact-')) throw new Error('CLEANUP_GUARD');
    await rm(resolved, { recursive: true, force: true });
  }
}
