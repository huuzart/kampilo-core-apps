import { execFileSync } from 'node:child_process';

const allowed = new Set(JSON.parse(execFileSync('git', ['show', ':ci/paths.json'], { encoding: 'utf8' })));
const uiDependency = /\b(?:Licensing|SignedDocuments|EntitlementAccess|VerifiedLicenses)\b|apps\/control|\.env\b|@kampilo\/control|\blicen[sc](?:e|ing)\b/iu;
const restricted = /(?:verified_control_|control_onboardings|control_protocol|control_licenses|control_organisation_|system_installations|signed_control|\\Licensing\\|SignedDocuments|VerifiedLicenses|EntitlementAccess|\bID\d{5,}_|(?:dev|test|control)\.kampilo\.be|(?:^|\/)\.env(?:\.|$)|apps\/control\b)/imu;
const sensitive = /\bBearer\s+[A-Za-z0-9_=-]{24,}|-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----|\b(?:gh[pousr]_[A-Za-z0-9]{36,255}|github_pat_[A-Za-z0-9_]{40,255})\b|\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|\b(?:https?|mysql|postgres(?:ql)?):\/\/[^\s/:"']+:[^\s/@"']+@|[A-Z]:[\\/](?:Users|Documents)[\\/]/u;
const files = execFileSync('git', ['ls-files', '--stage', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean);

for (const entry of files) {
    const [mode, oid, stage, file] = /^(\d+) ([a-f0-9]{40}) (\d)\t(.+)$/u.exec(entry)?.slice(1) ?? [];
    if (!['100644', '100755'].includes(mode) || stage !== '0' || !allowed.delete(file) || restricted.test(file)) {
        throw new Error(`PUBLIC_SOURCE_PATH_REFUSED ${file ?? '(invalid index entry)'}`);
    }
    const bytes = execFileSync('git', ['cat-file', 'blob', oid], { maxBuffer: 2 * 1024 * 1024 });
    if ((file.endsWith('.ts') || file.endsWith('.tsx')) && uiDependency.test(bytes.toString('utf8'))) throw new Error('Unexpected dependency in ' + file);
    if (bytes.includes(0) || sensitive.test(bytes.toString('utf8')) ||
        (file !== process.argv[1].split('/').slice(-2).join('/') && restricted.test(file === '.gitignore' ? bytes.toString('utf8').replace(/^\.env(?:\.\*)?$/gmu, '') : bytes.toString('utf8')))) throw new Error(`PUBLIC_SOURCE_CONTENT_REFUSED ${file}`);
}

if (allowed.size) throw new Error('Review removed files in ci/paths.json');
console.log(`Public source boundary checked for ${files.length} files.`);
