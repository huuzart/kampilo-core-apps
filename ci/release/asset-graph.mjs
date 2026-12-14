import { lstat } from 'node:fs/promises';
import path from 'node:path';

// Vite describes both eager and lazy dependencies. Every declared edge and every
// JS/CSS/font/image must resolve inside this exact immutable build directory.
export async function assertAssetGraph(root, manifest) {
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest) || Object.keys(manifest).length === 0 || Object.keys(manifest).length > 4096) throw new Error('ASSET_MANIFEST_GUARD');
    const build = path.join(root, 'public', 'build');
    for (const directory of [root, path.join(root, 'public'), build]) {
        const info = await lstat(directory);
        if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('ASSET_PATH_GUARD');
    }
    const checkedFiles = new Set();
    const checkedDirectories = new Set();
    const assertFile = async (relative) => {
        if (typeof relative !== 'string' || relative.length > 512 || !/^assets\/[A-Za-z0-9_./-]+$/.test(relative) || relative.split('/').some(part => part === '' || part === '.' || part === '..')) throw new Error('ASSET_PATH_GUARD');
        if (checkedFiles.has(relative)) return;
        const segments = relative.split('/');
        for (let i = 1; i < segments.length; i++) {
            const directory = path.join(build, ...segments.slice(0, i));
            if (!checkedDirectories.has(directory)) {
                const info = await lstat(directory).catch(() => null);
                if (!info || !info.isDirectory() || info.isSymbolicLink()) throw new Error('ASSET_PATH_GUARD');
                checkedDirectories.add(directory);
            }
        }
        const info = await lstat(path.join(build, relative)).catch(() => null);
        if (!info || !info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || info.size === 0 || info.size > 16 * 1024 * 1024) throw new Error('ASSET_FILE_GUARD');
        checkedFiles.add(relative);
    };
    const visited = new Set();
    const visit = async (key) => {
        if (typeof key !== 'string' || !Object.hasOwn(manifest, key)) throw new Error('ASSET_IMPORT_GUARD');
        if (visited.has(key)) return;
        const entry = manifest[key];
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error('ASSET_MANIFEST_GUARD');
        visited.add(key); // Shared chunks and legitimate cycles are visited once.
        await assertFile(entry.file);
        for (const name of ['css', 'assets']) {
            if (entry[name] !== undefined && (!Array.isArray(entry[name]) || entry[name].length > 4096 || new Set(entry[name]).size !== entry[name].length)) throw new Error('ASSET_MANIFEST_GUARD');
            for (const file of entry[name] ?? []) await assertFile(file);
        }
        for (const name of ['imports', 'dynamicImports']) {
            if (entry[name] !== undefined && (!Array.isArray(entry[name]) || entry[name].length > 4096 || new Set(entry[name]).size !== entry[name].length)) throw new Error('ASSET_MANIFEST_GUARD');
            for (const dependency of entry[name] ?? []) await visit(dependency);
        }
    };
    // Also check disconnected entries: an unused stale manifest entry cannot hide
    // a missing payload file, and page preloading must work for every composition.
    for (const key of Object.keys(manifest)) await visit(key);
    return { entries: visited.size, files: checkedFiles.size };
}
