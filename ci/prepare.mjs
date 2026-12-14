import { cpSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const app = 'base/apps/core';
const js = join(app, 'resources/js');
const entries = {};
for (const name of ['projects', 'kitchen', 'notes']) {
    const source = `packages/${name}/resources/js/pages`;
    const dest = `composition-pages/${name}`;
    cpSync(source, join(js, dest), { recursive: true, errorOnExist: true, force: false });
    // The editor tests use the original source layout.
    mkdirSync(`base/packages/${name}`, { recursive: true });
    cpSync(source, 'base/' + source, { recursive: true });
    for (const file of readdirSync(source, { recursive: true }).sort()) {
        if (!file.endsWith('.tsx') || !/^export default /m.test(readFileSync(join(source, file), 'utf8'))) continue;
        entries[name + '-' + file.slice(0, -4).replaceAll('/', '-')] = dest + '/' + file;
    }
    if (!entries[name + '-index']) throw new Error('Missing app entry point for ' + name);
}
cpSync('components/contacts', join(js, 'components/contacts'), { recursive: true, errorOnExist: true, force: false });
cpSync('tools/frontend-tests', 'base/tools/frontend-tests', { recursive: true, errorOnExist: true, force: false });
const config = join(app, 'vite.config.ts');
const original = readFileSync(config, 'utf8');
const anchor = 'entry: {';
if (original.split(anchor).length !== 2) throw new Error('Unexpected public build configuration');
const extra = Object.entries(entries).map(([name, path]) => JSON.stringify(name) + ': source(' + JSON.stringify(path) + '),');
writeFileSync(config, original.replace(anchor, anchor + '\n' + extra.join('\n')));
console.log('App entry points:', Object.keys(entries).join(', '));
