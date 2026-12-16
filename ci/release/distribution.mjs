import { normalizeContactExtensions } from '../../base/tools/composition/contact-extensions.mjs';
import { assertAssetGraph } from './asset-graph.mjs';
import { lstat, readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { normalizeRolePresets } from '../../base/tools/composition/role-presets.mjs';
import { loadCompositionCatalogue } from '../../base/tools/composition/catalogue.mjs';

const expectedApps = [
  {
    "id": "kampilo.kitchen",
    "version": "0.1.0"
  },
  {
    "id": "kampilo.notes",
    "version": "0.1.2"
  },
  {
    "id": "kampilo.projects",
    "version": "0.1.0"
  }
];
const expectedPages = {
  "notes": [
    "form.tsx",
    "index.tsx",
    "show.tsx"
  ],
  "projects": [
    "crew.tsx",
    "form.tsx",
    "index.tsx",
    "project-roles.tsx",
    "shared.tsx",
    "show.tsx",
    "team.tsx",
    "type-form.tsx",
    "types-list.tsx",
    "workspace.tsx"
  ],
  "kitchen": [
    "contact-diet.tsx",
    "contact-panels/kitchen/diet.tsx",
    "crew-meals.tsx",
    "day-navigation.tsx",
    "day.tsx",
    "diet-fields.tsx",
    "index.tsx",
    "menu.tsx",
    "purchases.tsx",
    "recipes.tsx",
    "retention.tsx",
    "roster-person-dialog.tsx",
    "shared.tsx",
    "substances.tsx"
  ]
};

function distributionPolicy(distribution) {
    if (distribution !== 'core-apps') throw new Error('DISTRIBUTION_GUARD');
    return { application: 'core', appIds: expectedApps.map(entry => entry.id) };
}

function approvedApps() {
    return loadCompositionCatalogue(process.cwd());
}

async function information(file) {
    return lstat(file).catch((error) => { if (error.code !== 'ENOENT') throw error; return null; });
}
async function plainJson(file) {
    const info = await information(file);
    if (!info || !info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || info.size > 65536) throw new Error('COMPOSITION_JSON_GUARD');
    return JSON.parse(await readFile(file, 'utf8'));
}
const keys = (value, expected) => value !== null && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).sort().join('|') === [...expected].sort().join('|');

export async function readDistributionComposition(root, distribution) {
    const policy = distributionPolicy(distribution);
    const rootInfo = await information(root);
    if (!rootInfo || !rootInfo.isDirectory() || rootInfo.isSymbolicLink()) throw new Error('COMPOSITION_PATH_GUARD');
    const packages = path.join(root, 'packages');
    const packageInformation = await information(packages);
    if (packageInformation && (!packageInformation.isDirectory() || packageInformation.isSymbolicLink())) throw new Error('COMPOSITION_PATH_GUARD');
    if (policy.appIds.length === 0) {
        if (packageInformation) throw new Error('BARE_DISTRIBUTION_HAS_PACKAGES');
        return { application: policy.application, appset: [], copyPaths: [] };
    }
    if (!packageInformation) throw new Error('COMPOSITION_REQUIRED');
    const entries = await plainJson(path.join(packages, 'installed.json'));
    if (!Array.isArray(entries) || entries.length !== policy.appIds.length || new Set(entries.map(e=>e?.id)).size!==entries.length || entries.some(e=>!policy.appIds.includes(e?.id))) throw new Error('COMPOSITION_APPSET_GUARD');
    const expectedRoots=['installed.json','.kampilo-generated.json'];
    const appset=[],copyPaths=['packages/installed.json'];
    const catalogue = approvedApps(distribution);
    for(const entry of entries) {
        const approved=catalogue.find(app=>app.id===entry.id);
        const namespace=entry.namespace;
        const baseEntryKeys=['id','name','version','namespace','provider','directory','navigation'];
        const optionalEntryKeys = ['dependencies','role_presets','contact_extensions'];
        const hasAllowedEntryKeys = keys(entry, [...baseEntryKeys, ...optionalEntryKeys.filter(key => Object.hasOwn(entry,key))]);
        if (!hasAllowedEntryKeys || entry.name!==approved.name || typeof entry.version!=='string' || !/^\d+\.\d+\.\d+$/.test(entry.version)
            || typeof namespace!=='string' || !/^Kampilo\\[A-Z][A-Za-z0-9]*\\$/.test(namespace) || ['Kampilo\\Contracts\\','Kampilo\\Core\\','Kampilo\\Control\\'].includes(namespace) || entry.provider!==namespace+namespace.split('\\')[1]+'ServiceProvider' || entry.directory!==approved.directory
            || !keys(entry.navigation,['title','path','permission','icon',...(entry.navigation?.directAccess===true?['directAccess']:[])]) || entry.navigation.path!=='/organisations/{organisation}/'+entry.directory || typeof entry.navigation.permission!=='string' || typeof entry.navigation.icon!=='string' || typeof entry.navigation.title!=='string') throw new Error('COMPOSITION_ENTRY_GUARD');
        expectedRoots.push(entry.directory);
        const packageRoot=path.join(packages,entry.directory);
        const appInformation=await information(packageRoot);
        if(!appInformation || !appInformation.isDirectory() || appInformation.isSymbolicLink()) throw new Error('COMPOSITION_PATH_GUARD');
        const manifest=await plainJson(path.join(packageRoot,'manifest.json'));
        if(manifest.manifest_schema!=='kampilo.app/1' || manifest.id!==entry.id || manifest.name!==entry.name || manifest.version!==entry.version || manifest.namespace!==entry.namespace || manifest.provider!==entry.provider || manifest.source!=='src' || manifest.pages!=='resources/js/pages' || manifest.openapi!=='openapi.json' || manifest.code_installation_scope!=='instance' || manifest.activation_scope!=='organisation' || JSON.stringify(manifest.navigation)!==JSON.stringify(entry.navigation) || JSON.stringify(manifest.dependencies??{})!==JSON.stringify(entry.dependencies??{})) throw new Error('COMPOSITION_MANIFEST_MISMATCH');
        if (entry.navigation.directAccess === true && !manifest.permissions?.includes(entry.navigation.permission)) throw new Error('COMPOSITION_ENTRY_GUARD');
        const entryRolePresets=normalizeRolePresets(entry.id,entry.role_presets,manifest.permissions);
        const manifestRolePresets=normalizeRolePresets(manifest.id,manifest.role_presets,manifest.permissions);
        if(JSON.stringify(entryRolePresets)!==JSON.stringify(manifestRolePresets)) throw new Error('COMPOSITION_MANIFEST_MISMATCH');
        const declaredExtensions = normalizeContactExtensions(entry.id, entry.contact_extensions, manifest.permissions);
        const manifestExtensions = normalizeContactExtensions(entry.id, manifest.contact_extensions, manifest.permissions);
        if (JSON.stringify(declaredExtensions) !== JSON.stringify(manifestExtensions)) throw new Error('COMPOSITION_MANIFEST_MISMATCH');
        const allowedPaths=['src','routes','database','manifest.json','openapi.json'];
        if((await readdir(packageRoot)).some(name=>!allowedPaths.includes(name))) throw new Error('COMPOSITION_UNEXPECTED_PACKAGE');
        for(const name of allowedPaths) { const info=await information(path.join(packageRoot,name)); if(!info || info.isSymbolicLink() || (name.endsWith('.json')?!info.isFile():!info.isDirectory())) throw new Error('COMPOSITION_PATH_GUARD'); }
        appset.push({id:entry.id,version:entry.version}); copyPaths.push(...allowedPaths.map(name=>'packages/'+entry.directory+'/'+name));
    }
    if((await readdir(packages)).some(name=>!expectedRoots.includes(name))) throw new Error('COMPOSITION_UNEXPECTED_ROOT');
    appset.sort((left, right) => left.id.localeCompare(right.id));
    if (JSON.stringify(appset) !== JSON.stringify(expectedApps)) throw new Error('COMPOSITION_APPSET_GUARD');
    return { application: 'core', appset, copyPaths };
}

export async function assertDistributionAssets(root, distribution) {
    distributionPolicy(distribution);
    const manifest = await plainJson(path.join(root, 'public', 'build', 'manifest.json'));
    const pages = Object.keys(manifest).filter(name => name.includes('composition-pages/'));
    const expected = Object.entries(expectedPages).flatMap(([directory, files]) =>
        files.map(file => 'resources/js/composition-pages/' + directory + '/' + file));
    if (pages.length !== expected.length || expected.some(page => !pages.includes(page))) {
        throw Object.assign(new Error('COMPOSITION_FRONTEND_MISMATCH'), { code: 'COMPOSITION_FRONTEND_MISMATCH' });
    }
    await assertAssetGraph(root, manifest);
    return { appPages: pages.length };
}
