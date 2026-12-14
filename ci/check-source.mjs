import { execFileSync } from 'node:child_process';

const files = execFileSync('git', ['ls-files', '--stage', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean);
const pathRule = /^(?:README\.md|\.github\/workflows\/apps\.yml|ci\/(?:prepare|check-source)\.mjs|tools\/frontend-tests\/(?:apps|notes-rich-text|project-workspace-navigation)\.test\.mjs|components\/contacts\/catalog-(?:picker\.tsx|types\.ts)|packages\/(?:kitchen|projects|notes)\/resources\/js\/pages\/(?:contact-panels\/kitchen\/)?[a-z][a-z0-9-]*\.tsx?)$/u;
const sensitive = /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----|\b(?:gh[pousr]_[A-Za-z0-9]{36,255}|github_pat_[A-Za-z0-9_]{40,255}|AKIA[A-Z0-9]{16})\b|(?:https?|mysql):\/\/[^\s/:]+:[^\s/]+@|\bBearer\s+[A-Za-z0-9_=-]{24,}/u;
for (const entry of files) {
    const [, oid, path] = /^100644 ([a-f0-9]{40}) 0\t(.+)$/u.exec(entry) ?? [];
    if (!path || !pathRule.test(path)) throw new Error('File outside the public app selection');
    const data = execFileSync('git', ['cat-file', 'blob', oid], { maxBuffer: 150_000 });
    const text = data.toString('utf8');
    if (data.includes(0) || sensitive.test(text)) throw new Error('Unexpected content in ' + path);
    if (path.endsWith('.tsx') || path.endsWith('.ts')) {
        if (/\b(?:Licensing|SignedDocuments|EntitlementAccess|VerifiedLicenses)\b|apps\/control|\.env\b|@kampilo\/control|\blicen[sc](?:e|ing)\b/iu.test(text)) throw new Error('Unexpected dependency in ' + path);
    }
}
console.log('Checked public app sources:', files.length);
