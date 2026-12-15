import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const require = createRequire(new URL('../../apps/core/package.json', import.meta.url));
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const tag = name => ({ asChild, variant, ...props }) => React.createElement(name, props);
const views = {
    '@inertiajs/react': { Link: tag('a'), Head: tag('title') },
    '@kampilo/ui': {},
    '@kampilo/ui/components/button': { Button: tag('button') },
    '@kampilo/ui/components/input': { Input: tag('input') },
    '@kampilo/ui/components/label': { Label: tag('label') },
};
function load(page) {
    const url = new URL('../../apps/core/resources/js/composition-pages/' + page + '.tsx', import.meta.url);
    const compiled = ts.transpileModule(readFileSync(url, 'utf8'), {
        compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
    });
    const exports = {};
    new Function('require', 'exports', compiled.outputText)(name => views[name] ?? require(name), exports);
    return exports;
}

test('Kompas uses the selected organisation and keeps calendar dates in UTC', () => {
    const { pathFor, projectDate } = load('projects/shared');
    assert.equal(pathFor({ id: 'example' }), '/organisations/example/projects');
    assert.match(projectDate('2026-01-01'), /2026/);
});
test('Proviand disables unavailable days and links to the next project day', () => {
    const { DayNavigation } = load('kitchen/day-navigation');
    const html = renderToStaticMarkup(React.createElement(DayNavigation, {
        date: '2026-04-10', min: '2026-04-10', max: '2026-04-11', previous: null, next: '2026-04-11',
        href: date => '/day/' + date, onDate: () => {},
    }));
    assert.match(html, /disabled=""[^>]*>Vorige dag/);
    assert.match(html, /href="\/day\/2026-04-11"/);
    assert.match(html, /aria-label="Projectdag"/);
});

test('Proviand displays decimal quantities with a comma and keeps their precision', async () => {
    const { localizeQuantityInput, quantityForInput } = await import(
        '../../apps/core/resources/js/composition-pages/kitchen/quantity-input.ts'
    );
    assert.equal(quantityForInput('50.0000'), '50');
    assert.equal(quantityForInput('2.5000'), '2,5');
    assert.equal(quantityForInput('0.0001000'), '0,0001');
    assert.equal(quantityForInput('1000'), '1000');
    assert.equal(localizeQuantityInput('2.'), '2,');
    assert.equal(localizeQuantityInput('2.0500'), '2,0500');
    assert.equal(localizeQuantityInput('2,5'), '2,5');
});
