import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const require = createRequire(new URL('../../apps/core/package.json', import.meta.url));
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const tag = name => ({ asChild, variant, preserveScroll, ...props }) => React.createElement(name, props);
const icons = await import(pathToFileURL(join(dirname(require.resolve('lucide-react/package.json')), 'dist/esm/lucide-react.js')));
const overview = {};
const overviewFile = new URL('../../packages/ui/src/components/module-overview.tsx', import.meta.url);
const overviewCode = ts.transpileModule(readFileSync(overviewFile, 'utf8'), {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
});
new Function('require', 'exports', overviewCode.outputText)((name) => name === 'lucide-react' ? icons : require(name), overview);
const views = {
    'lucide-react': icons,
    '@kampilo/ui/components/module-overview': overview,
    '@inertiajs/react': { Link: tag('a'), Head: tag('title') },
    '@kampilo/ui': {},
    '@kampilo/ui/components/button': { Button: tag('button') },
    '@kampilo/ui/components/input': { Input: tag('input') },
    '@kampilo/ui/components/label': { Label: tag('label') },
};
function load(page, overrides = {}) {
    const url = new URL('../../apps/core/resources/js/composition-pages/' + page + '.tsx', import.meta.url);
    const compiled = ts.transpileModule(readFileSync(url, 'utf8'), {
        compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
    });
    const exports = {};
    new Function('require', 'exports', compiled.outputText)(name => overrides[name] ?? views[name] ?? require(name), exports);
    return exports;
}

test('Kompas uses the selected organisation and keeps calendar dates in UTC', () => {
    const { pathFor, projectDate } = load('projects/shared');
    assert.equal(pathFor({ id: 'example' }), '/organisations/example/projects');
    assert.match(projectDate('2026-01-01'), /2026/);
});

test('Kompas, the project picker and Proviand fill the available width inside the sidebar', () => {
    const uiRequire = createRequire(new URL('../../packages/ui/package.json', import.meta.url));
    const { JSDOM } = uiRequire('jsdom');
    const dependencies = {
        '@inertiajs/react': { Head: () => null },
        '@kampilo/ui': { SectionHeading: () => null, ContextHelp: () => null },
        '@kampilo/ui/components/dialog': {},
        './kitchen-request': {},
    };
    const organisation = { id: 'group', name: 'Organisatie' };
    const { Screen } = load('projects/shared', dependencies);
    const { default: ProjectWorkspace } = load('projects/workspace', dependencies);
    const { KitchenScreen } = load('kitchen/shared', dependencies);
    for (const [component, props] of [
        [Screen, { title: 'Kompas', help: 'Projecten' }],
        [ProjectWorkspace, { app: { slug: 'kitchen', name: 'Proviand' }, selectedProject: null, projects: null, empty: null }],
        [KitchenScreen, { title: 'In de keuken', description: 'Maaltijden' }],
    ]) {
        const html = renderToStaticMarkup(React.createElement(component, { organisation, ...props }, 'Inhoud'));
        const frame = JSDOM.fragment(html).firstElementChild;
        assert.ok(frame.matches('.w-full.min-w-0.grid-cols-1.p-3'), component.name);
        assert.ok(frame.classList.contains('sm:p-5'), component.name);
        assert.ok(frame.classList.contains('[overflow-wrap:anywhere]'), component.name);
        assert.deepEqual([...frame.classList].filter(c => /(^|:)max-w-/.test(c)), ['max-w-none'], component.name);
    }
});

test('Proviand disables unavailable days and links to the next project day', () => {
    const { DayNavigation } = load('kitchen/day-navigation');
    const html = renderToStaticMarkup(React.createElement(DayNavigation, {
        date: '2026-04-10', min: '2026-04-10', max: '2026-04-11', previous: null, next: '2026-04-11',
        href: date => '/day/' + date, onDate: () => {},
    }));
    assert.match(html, /<button[^>]*disabled=""[^>]*>[^]*?<span[^>]*>Vorige dag<\/span><\/button>/);
    assert.match(html, /aria-label="Volgende dag"/);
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

test('Proviand keeps the count order and colour for each dish across menu layouts and kitchen sheets', async () => {
    const uiRequire = createRequire(new URL('../../packages/ui/package.json', import.meta.url));
    const { JSDOM } = uiRequire('jsdom');
    const shared = load('kitchen/shared', {
        '@kampilo/ui/components/dialog': {},
        './kitchen-request': {},
    });
    const dependencies = {
        './service-plan': await import('../../apps/core/resources/js/composition-pages/kitchen/service-plan.ts'),
        '@kampilo/ui/components/dialog': {},
        '@kampilo/ui/components/rich-text-viewer': {},
        './day-navigation': { DayNavigation: () => null },
        './diet-fields': {},
        './kitchen-request': {},
        'lucide-react': { ChevronRight: () => null },
        './shared': {
            ...shared,
            kitchen: () => '/kitchen', Feedback: () => null,
            KitchenScreen: ({ children }) => React.createElement('main', null, children),
        },
    };
    const { default: Menu } = load('kitchen/menu', dependencies);
    const { default: Day } = load('kitchen/day', dependencies);
    const date = '2027-07-20';
    const make = (name, group, fixed = null) => Object.freeze({
        name, id: name, group, fixed, portions: fixed ?? null, recipeVersion: 1, baseServings: 4,
        ingredients: [], equipment: [], preparation: 'Test',
    });
    const dishes = Object.freeze([
        make('Vast', null, 0), make('Klei', 'needs'), make('Groen B', 'vegi'),
        make('Totaal', null), make('Amber', 'ordinary'), make('Groen A', 'vegi'),
    ]);
    const moment = { time: 'lunch', total: 14, groups: { needs: null, vegi: 4, ordinary: 10 }, dishes, advice: [] };
    const screen = (view, print, archive = false) => {
        const html = renderToStaticMarkup(React.createElement(Menu, {
            organisation: { id: 'group' }, project: { id: 'summer', startsOn: date, endsOn: date, name: 'Test' },
            view, date, print, archive, time: 'lunch', times: { lunch: 'Lunch' }, days: [{ date, moments: [moment] }],
            sheet: moment, choices: [], canPlan: false,
        }));
        return new JSDOM(html).window.document;
    };
    const names = ['Amber', 'Groen B', 'Groen A', 'Klei', 'Totaal', 'Vast'];
    for (const [view, print] of [['full', false], ['today', false], ['full', true]]) {
        const root = screen(view, print);
        const counts = root.querySelectorAll('[aria-label^="Eetgroepen"]');
        assert.equal(counts.length, 2);
        for (const row of counts) {
            const columns = [...row.children];
            const cards = [...row.parentElement.children].filter((el) => el.querySelector('strong') && el !== row);
            assert.deepEqual(cards.map((el) => el.querySelector('strong').textContent), names);
            for (const [i, column] of [0, 1, 1, 2, 3].entries()) {
                const palette = [...columns[column].classList].filter((c) => /^(dark:)?bg-/.test(c));
                assert.equal(palette.length, 1);
                for (const colour of palette) assert.ok(cards[i].classList.contains(colour), names[i] + ' ' + colour);
            }
            assert.deepEqual(cards.map((el) => el.textContent), names);
            if (!print) {
                assert.match(cards[1].querySelector('button').getAttribute('aria-label'), /Groen B.*Vegi/);
                assert.match(cards[5].querySelector('button').getAttribute('aria-label'), /Vaste porties/);
            }
            assert.ok(!cards[5].classList.contains('bg-muted'));
        }
    }
    const colours = ['ochre-subtle', 'accent', 'terracotta-subtle', 'muted'];
    const assertCounts = (root, legend) => {
        const row = root.querySelector('[aria-label^="Eetgroepen"]');
        assert.ok(row);
        const cells = [...row.children];
        assert.deepEqual(cells.map((cell) => cell.querySelector('strong').textContent), ['10', '4', '—', '14']);
        const labels = legend ? [...legend.children] : cells;
        for (const [i, colour] of colours.entries()) {
            assert.ok(labels[i].classList.contains('bg-' + colour));
            assert.ok(labels[i].classList.contains('print:text-black!'));
        }
    };
    const day = new JSDOM(renderToStaticMarkup(React.createElement(Day, {
        organisation: { id: 'group' }, project: { id: 'summer', name: 'Test' },
        rows: [], times: { lunch: 'Lunch', supper: 'Avondmaal' },
        days: [date, '2027-07-21'].map((day) => ({
            date: day, totals: { lunch: 14, supper: 0 },
            groups: { lunch: moment.groups, supper: { ordinary: 0, vegi: 0, needs: 0 } },
        })),
    }))).window.document;
    const legends = day.querySelectorAll('th [data-meal-labels]');
    assert.equal(legends.length, 4); // Per meal in the desktop header, per day on mobile.
    for (const legend of legends) {
        assert.deepEqual([...legend.children].map((item) => item.textContent), ['Vlees', 'Vegi', 'Intol.', 'Totaal']);
        assertCounts(day, legend);
    }
    assert.equal(day.querySelectorAll('td button[aria-haspopup="dialog"]').length, 16);
    const lunch = [...day.querySelectorAll('td:first-of-type button')].slice(0, 4);
    assert.deepEqual(lunch.map((el) => el.textContent), ['10', '4', '—', '14']);
    assert.deepEqual(lunch.map((el) => el.getAttribute('aria-label')), ['Vlees: 10', 'Vegi: 4', 'Intolerantie: onbekend', 'Totaal: 14']);
    assert.equal(day.querySelectorAll('td button[aria-label="Totaal: 0"]').length, 2);
    for (const cell of day.querySelectorAll('tbody td')) {
        assert.ok(cell.classList.contains('border-black'));
        assert.ok(cell.classList.contains('border-t'));
        assert.ok(cell.classList.contains('md:border-l'));
    }
    for (const print of [true, false]) {
        // Full recipe sheets remain available for print and read-only archives.
        const sheet = screen('meal', print, !print);
        assertCounts(sheet);
        const headers = [...sheet.querySelectorAll('article header')];
        for (const [i, column] of [0, 1, 1, 2, 3].entries()) {
            assert.ok(headers[i].classList.contains('bg-' + colours[column]));
        }
        assert.match(headers[5].textContent, /0 porties.*Vaste porties.*v1/);
        assert.deepEqual([...sheet.querySelectorAll('article h3')].map((h) => h.textContent), names);
    }
});

test('Proviand counts one plate per person across preferences, restrictions, filters and courses', async () => {
    const { mainDishes, matchesPerson, propose, distribution } = await import(
        '../../apps/core/resources/js/composition-pages/kitchen/service-plan.ts'
    );
    const dish = (id, group, course = 'main') => ({ id, group, course, fixed: null });
    const person = (key, mealChoice, wishes, needs, conflicts = {}) => ({ key, name: key, mealChoice, wishes, needs, conflicts });
    const a = person('Ada', 'needs', ['vegetarian'], [
        { type: 'allergy', substance: 'peanuts' }, { type: 'intolerance', substance: 'milk' },
    ]);
    const b = person('Bea', 'needs', [], [{ type: 'allergy', substance: 'soy' }], { x: ['Soja'] });
    const c = person('Cam', 'vegi', ['vegetarian'], []);
    const dishes = [dish('soup', null, 'starter'), dish('regular', 'ordinary'), dish('v', 'vegi'), dish('x', 'needs'), dish('y', 'needs')];
    const sheet = { dishes, total: 59, groups: { ordinary: 56, needs: 2, vegi: 1 } };
    const data = { sheet, people: [a, b, c] };
    assert.deepEqual(mainDishes(dishes), dishes.slice(1));
    for (const type of ['combined', 'intolerance', 'need/milk', 'wish/vegetarian', 'allergy']) {
        assert.equal(matchesPerson(a, type, 'aDA'), true);
    }
    assert.equal(matchesPerson(a, 'need/soy', ''), false);
    assert.deepEqual(data.people.filter((p) => matchesPerson(p, 'combined', '')), [a]);
    const draft = propose(data);
    assert.deepEqual(draft, { ordinary: 'regular', selected: { Ada: '', Bea: '', Cam: 'v' } });
    assert.equal(distribution(data, draft).missing, 2);
    draft.selected.Ada = 'x';
    draft.selected.Bea = 'x';
    assert.equal(distribution(data, draft).ready, false);
    draft.selected.Bea = 'y';
    assert.equal(distribution(data, draft).ready, true);
    assert.deepEqual(distribution(data, draft).portions, { regular: 56, v: 1, x: 1, y: 1 });
    draft.selected.Ada = 'v';
    assert.deepEqual(distribution(data, draft).portions, { regular: 56, v: 2, x: 0, y: 1 });
    assert.equal(distribution({ ...data, people: null }, draft).ready, false);
    const evening = { sheet: { ...sheet, total: 120, groups: { ordinary: 118, needs: 1, vegi: 1 } }, people: [a, c] };
    assert.deepEqual(distribution(evening, draft).portions, { regular: 118, v: 2, x: 0, y: 0 });
    assert.equal(distribution(data, { ...draft, ordinary: 'v' }).ready, false);
    assert.equal(distribution({ ...data, sheet: { ...sheet, dishes: [{ ...dishes[1], fixed: 55 }, ...dishes.slice(2)] } }, draft).ready, false);
    assert.deepEqual(propose({ ...data, confirmed: true, ordinary: draft.ordinary,
        assignments: Object.entries(draft.selected).map(([key, dish]) => ({ key, dish })) }), draft);
});

test('Proviand renders an optional complete recipe once per group without changing the portion count', async () => {
    const { ServiceReport } = load('kitchen/menu', {
        './service-plan': await import('../../apps/core/resources/js/composition-pages/kitchen/service-plan.ts'),
        '@kampilo/ui/components/dialog': {}, '@kampilo/ui/components/rich-text-viewer': {},
        './day-navigation': {}, './diet-fields': {}, './kitchen-request': {},
        './shared': load('kitchen/shared', { '@kampilo/ui/components/dialog': {}, './kitchen-request': {} }),
    });
    const dish = {
        id: 'one', name: 'Bonenburger', group: 'needs', portions: 2, baseServings: 4, fixed: null, recipeVersion: 3,
        ingredients: [{ name: 'Sla', baseQuantity: 120, quantity: 60, unit: 'g' }],
        equipment: [{ name: 'Schaal', quantity: 1 }], preparation: 'Was de sla.',
    };
    const member = {
        name: 'Lou', key: 'p', wishes: ['vegetarian'], needs: [{ type: 'intolerance', name: 'Melk', substance: 'milk' }],
        projectInstruction: 'Apart bord', conflicts: { soup: ['Melk'] },
    };
    const sheet = (recipes, members) => renderToStaticMarkup(React.createElement(ServiceReport, {
        title: 'Kamp · 17 juli · Avondmaal',
        report: { count: members.length, total: 3, recipes, groups: [{ dish, members }], other: [{ id: 'soup', name: 'Soep' }] },
    }));
    const personal = sheet(true, [member]);
    for (const expected of ['1 op deze lijst', '2 porties in totaal', '60 g', 'Was de sla.', 'Schaal', 'Apart bord',
        'Soep vermeldt Melk', 'Vegetarisch', 'Intolerantie', '17 juli', 'Avondmaal']) assert.ok(personal.includes(expected), expected);
    assert.doesNotMatch(personal, /Robin/);
    const together = sheet(true, [member, { ...member, key: 'q', name: 'Robin' }]);
    assert.match(together, /Robin/);
    assert.equal(together.split('Was de sla.').length, 2);
    assert.doesNotMatch(sheet(false, [member]), /Was de sla|60 g/);
});

test('Proviand combines only the selected profiles, checks the same substance and protects the whole meal', async () => {
    const { matchesPerson, shareDish, distribution } = await import(
        '../../apps/core/resources/js/composition-pages/kitchen/service-plan.ts'
    );
    const one = { key: 'a', name: 'Fien', wishes: ['vegetarian'], conflicts: {}, needs: [
        { type: 'intolerance', substance: 'milk' }, { type: 'allergy', substance: 'peanuts' },
    ] };
    const two = { key: 'b', name: 'Lou', wishes: [], needs: [{ type: 'allergy', substance: 'soy' }], conflicts: { tofu: ['Soja'] } };
    const three = { key: 'c', name: 'Sam', wishes: ['vegetarian'], needs: [], conflicts: {} };
    const people = [one, two, three];
    assert.equal(matchesPerson(one, 'allergy', '', 'milk'), false);
    assert.equal(matchesPerson(one, 'intolerance', 'FI', 'milk'), true);
    assert.equal(matchesPerson(one, 'wish/vegetarian', '', 'peanuts'), true);
    assert.equal(matchesPerson(one, 'combined', 'Lou', 'peanuts'), false);
    const dishes = ['regular', 'tofu', 'beans'].map((id) => ({ id, group: null, fixed: null, course: 'main' }));
    const draft = { ordinary: 'regular', selected: { a: '', b: '', c: 'tofu' } };
    for (const [visible, keys, id] of [
        [people, ['a', 'b'], 'tofu'], [people, ['a', 'b'], 'unknown'], [people, ['a', 'a'], 'beans'],
        [people, ['a'], 'beans'], [[one, three], ['a', 'b'], 'beans'], [[one, { ...two, changed: true }], ['a', 'b'], 'beans'],
    ]) assert.equal(shareDish(draft, visible, dishes, keys, id), null);
    const next = shareDish(draft, [one, two], dishes, ['a', 'b'], 'beans');
    assert.deepEqual(next, { ordinary: 'regular', selected: { a: 'beans', b: 'beans', c: 'tofu' } });
    assert.deepEqual(draft.selected, { a: '', b: '', c: 'tofu' });
    const data = { people, sheet: { total: 120, groups: { ordinary: 117 }, dishes } };
    assert.deepEqual(distribution(data, next).portions, { regular: 117, tofu: 1, beans: 2 });
});

test('Proviand prints only reauthorised people grouped by dish id and refuses incomplete or superseded reports', async () => {
    const { confirmedGroups } = await import('../../apps/core/resources/js/composition-pages/kitchen/service-plan.ts');
    const people = ['a', 'b', 'c'].map((key) => ({ key, name: key, conflicts: {}, changed: false }));
    const dishes = ['x', 'y'].map((id, i) => ({ id, name: 'Burger', fixed: null, group: null, course: 'main', portions: i ? 57 : 2 }));
    const sheet = { dishes, groups: { ordinary: 56 }, total: 59 };
    const meal = {
        stamp: 'meal', version: 2, confirmed: true, people, sheet, ordinary: 'y',
        assignments: people.map(({ key }) => ({ key, dish: key === 'c' ? 'y' : 'x' })),
    };
    const fresh = structuredClone(meal);
    const subset = confirmedGroups(meal, fresh, ['a']);
    assert.deepEqual([...subset.keys()], ['x']);
    assert.deepEqual(subset.get('x'), [people[0]]);
    assert.equal(subset.get('x')[0], fresh.people[0]);
    assert.equal(fresh.sheet.dishes[0].portions, 2);
    const full = confirmedGroups(meal, fresh, ['a', 'b', 'c']);
    assert.deepEqual([...full.values()].map((members) => members.length), [2, 1]);
    for (const changed of [
        { confirmed: false }, { people: null }, { expired: true }, { stamp: 'new' }, { version: 3 }, { stale: true },
        { assignments: [] }, { assignments: [meal.assignments[0], ...meal.assignments.slice(0, 2)] },
        { people: [{ ...people[0], conflicts: { x: ['Soja'] } }, ...people.slice(1)] },
        { sheet: { ...sheet, dishes: [{ ...dishes[0], portions: 1 }, dishes[1]] } },
    ]) assert.equal(confirmedGroups(meal, { ...fresh, ...changed }, ['a']), null);
    for (const keys of [[], ['a', 'a'], ['a', 'missing']]) assert.equal(confirmedGroups(meal, fresh, keys), null);
});

test('Moduleoverzicht en keuken houden grote groepen compact en tellen de volledige maaltijd', async (t) => {
    const uiRequire = createRequire(new URL('../../packages/ui/package.json', import.meta.url));
    const { JSDOM } = uiRequire('jsdom');
    const dom = new JSDOM('<div id="root"></div>', { url: 'https://kampilo.test/' });
    const restore = new Map();
    for (const [name, value] of Object.entries({
        window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true,
    })) {
        restore.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
        Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    }
    const { act, createElement: h } = React;
    const container = document.getElementById('root');
    const root = require('react-dom/client').createRoot(container);
    t.after(async () => {
        await act(async () => root.unmount());
        dom.window.close();
        for (const [name, descriptor] of restore) {
            if (descriptor) Object.defineProperty(globalThis, name, descriptor);
            else delete globalThis[name];
        }
    });
    const click = async (label) => {
        const node = [...container.querySelectorAll('button')].find((b) =>
            (b.getAttribute('aria-label') ?? b.textContent).trim() === label);
        assert.ok(node && !node.disabled, label);
        await act(async () => node.click());
    };
    const people = Array.from({ length: 72 }, (_, i) => ({
        key: 'id' + i, name: 'Fictief ' + i, wishes: ['vegetarian'], needs: [],
        mealChoice: 'vegi', conflicts: {}, changed: false,
    }));
    await act(async () => root.render(h(overview.ModuleList, {
        label: 'Proef', items: people, size: 4,
        all: { name: 'Alle', icon: icons.Users },
        attention: { name: 'Open', icon: icons.Clock, matches: (p) => p.key === 'id71' },
        ready: { name: 'Klaar', icon: icons.Check, matches: (p) => p.key !== 'id71' },
    }, (rows) => h('ul', {}, rows.map((row) => h('li', { key: row.key }, row.name))))));
    assert.equal(container.querySelectorAll('li').length, 4);
    await click('Volgende · Proef · Alle');
    assert.equal(container.querySelector('li').textContent, 'Fictief 4');
    await click('Open · 1');
    assert.equal(container.querySelector('li').textContent, 'Fictief 71');
    await click('Alle · 72');
    assert.equal(container.querySelector('li').textContent, 'Fictief 0');

    const dish = { name: 'Linzen', id: 'bowl', portions: 72, fixed: null, group: 'vegi', course: 'main',
        baseServings: 4, equipment: [], ingredients: [], preparation: 'Testrecept', recipeVersion: 1 };
    const meal = { sheet: { total: 72, groups: { ordinary: 0, vegi: 72, needs: 0 }, dishes: [dish] },
        people, confirmed: true, canSave: true, stamp: 'meal', version: 1,
        assignments: people.map((p) => ({ key: p.key, dish: dish.id })) };
    const plain = ({ children }) => h('div', {}, children);
    const dialog = { Dialog: plain, DialogContent: plain, DialogTitle: plain, DialogDescription: plain };
    const visits = [];
    const { default: Menu } = load('kitchen/menu', {
        '@inertiajs/react': { ...views['@inertiajs/react'], router: { visit: (url) => visits.push(url), replace: (params) => visits.push(params.url), on: () => () => {} } },
        './service-plan': await import('../../apps/core/resources/js/composition-pages/kitchen/service-plan.ts'),
        '@kampilo/ui/components/dialog': dialog, '@kampilo/ui/components/rich-text-viewer': {},
        './day-navigation': { DayNavigation: () => null }, './diet-fields': {},
        './kitchen-request': { kitchenRequest: async () => meal },
        './shared': {
            ...load('kitchen/shared', { '@kampilo/ui/components/dialog': dialog, './kitchen-request': {} }),
            KitchenScreen: plain,
        },
    });
    const props = { service: true, mode: 'cook', organisation: { id: 'org' },
        project: { id: 'project', name: 'Test' }, date: '2027-07-12', times: { lunch: 'Lunch' }, time: 'lunch' };
    await act(async () => root.render(h(Menu, props)));
    assert.doesNotMatch(container.textContent, /Fictief/);
    await click('Recept en bereiding · Linzen');
    assert.match(container.textContent, /Testrecept/);
    await click('Uitdelen');
    assert.equal(container.querySelectorAll('input[type="checkbox"]').length, 4);
    await act(async () => container.querySelector('input[type="checkbox"]').click());
    await click('Wachtend · 71');
    const names = [...container.querySelectorAll('h4')].map((node) => node.textContent);
    assert.deepEqual(names, ['Fictief 1', 'Fictief 2', 'Fictief 3', 'Fictief 4']);
    await click('Koken');
    assert.match(container.textContent, /72 porties/);
    assert.doesNotMatch(container.textContent, /Fictief|Wis filters/);
    assert.ok(visits.every((url) => !/Fictief|id71/.test(url)));
    assert.match(visits.at(-1), /mode=cook/);
    await click('Voor wie? · 72 aparte porties');
    assert.deepEqual([...container.querySelectorAll('h4')].filter((n) => n.textContent.startsWith('Fictief')).map((n) => n.textContent),
        ['Fictief 0', 'Fictief 1', 'Fictief 2', 'Fictief 3']);
    // Enter the exact meal from either route. Plannen used to drop the task
    // selector and expand every recipe, making it impossible to return directly.
    const plan = { ...props, view: 'meal', today: null, archive: false, print: false,
        days: [], sheet: meal.sheet, choices: [], canPlan: true };
    delete plan.service;
    delete plan.mode;
    const frame = (task, title) => {
        const tabs = container.querySelector('[aria-label="Maaltijd"]');
        assert.deepEqual([...tabs.querySelectorAll('button')].map((b) => b.textContent), ['Plannen', 'Koken', 'Verdelen']);
        assert.equal(tabs.querySelector('[aria-pressed=true]').textContent, task);
        const totals = container.querySelector('[aria-label="Hele maaltijd"]');
        assert.deepEqual([...totals.querySelectorAll('button')].map((b) => b.getAttribute('aria-label')),
            ['Eters · 72', 'Aparte borden · 72', 'Gerechten · 1']);
        const panel = container.querySelector('section[aria-label="' + title + '"]');
        assert.equal(panel.querySelector('header h3').textContent, title);
        assert.equal(container.querySelector('select').value, 'lunch');
        assert.ok(container.querySelector('a[href*="view=full"][href*="focus=2027-07-12-lunch"]'));
        assert.ok(container.querySelector('a[href*="/menu/print?view=meal&date=2027-07-12&time=lunch"]'));
        assert.doesNotMatch(container.textContent, /Testrecept/);
        return [tabs.className, totals.className, panel.className, panel.querySelector('header').className];
    };
    meal.confirmed = false;
    await act(async () => root.render(h(Menu, plan)));
    const expected = frame('Plannen', 'Gerechten plannen');
    assert.match(container.textContent, /\+ Gerecht/);
    assert.doesNotMatch(container.textContent, /Fictief/);
    await click('Koken');
    assert.match(visits.at(-1), /service\?date=2027-07-12&time=lunch&mode=cook$/);
    await click('Verdelen');
    assert.match(visits.at(-1), /service\?date=2027-07-12&time=lunch&mode=serve$/);
    await click('Eetgroepen');
    assert.ok(container.querySelector('button[aria-label="Vegi: 72"]'));
    await act(async () => root.render(h(Menu, props)));
    assert.deepEqual(frame('Koken', 'Gerechten bereiden'), expected);
    await click('Verdelen');
    assert.deepEqual(frame('Verdelen', 'Borden verdelen'), expected);
    assert.equal(container.querySelectorAll('h4').length, 4);
    await click('Controleer verdeling');
    assert.equal([...container.querySelectorAll('button')].find((b) => b.textContent === 'Verdeling bevestigen').disabled, true);
    await click('Plannen');
    assert.match(visits.at(-1), /menu\?view=meal&date=2027-07-12&time=lunch$/);
    meal.sheet.total = 80;
    meal.sheet.groups.ordinary = 8;
    await act(async () => root.render(h(Menu, { ...props, mode: 'serve', date: '2027-07-14' })));
    await click('8 overige eters');
    assert.ok(container.querySelector('select option[value=""]')?.textContent.includes('gewone hoofdgerecht'));
    await click('Terug naar de borden');
    assert.equal(container.querySelectorAll('h4').length, 4);
    await click('Filters');
    await click('Toon 72 van 72');
    assert.ok(container.querySelector('[aria-label="Eters · 80"]'));
    meal.people = null;
    await act(async () => root.render(h(Menu, { ...plan, canPlan: false })));
    assert.doesNotMatch(container.textContent, /Fictief|Uitdelen|Verdelen|Beheren|\+ Gerecht|Aparte borden/);
    assert.equal(container.querySelector('[aria-label="Maaltijd"] [aria-pressed=true]').textContent, 'Plannen');
    await act(async () => root.render(h(Menu, { ...props, date: '2027-07-13' })));
    assert.doesNotMatch(container.textContent, /Fictief|Uitdelen|Voor wie\?/);
    assert.match(container.textContent, /anonieme keukenblad/);

    const { default: Purchases } = load('kitchen/purchases', {
        '@kampilo/ui/components/dialog': dialog,
        './diet-fields': {}, './kitchen-request': {},
        './quantity-input': await import('../../apps/core/resources/js/composition-pages/kitchen/quantity-input.ts'),
        './shared': { kitchen: () => '/kitchen', KitchenScreen: plain, Feedback: () => null },
    });
    const article = { unit: 'g', version: 1, needed: 1000, stock: 0, pack: 1,
        buy: null, bought: 1000, suggested: 1000, uses: [] };
    const menuItems = [
        { ...article, id: 'a', name: 'Rijst', needed: null, suggested: null },
        { ...article, id: 'b', name: 'Pasta', bought: 500, buy: 500 },
        ...Array.from({ length: 7 }, (_, i) => ({ ...article, id: 'test' + i, name: 'Artikel ' + i })),
    ];
    await act(async () => root.render(h(Purchases, {
        ...props, mode: 'list', archived: false, canManage: false, units: ['g'], standards: [],
        items: [{ ...article, id: 'c', name: 'Koffie' }], menuItems,
    })));
    const menuSection = container.querySelector('section[aria-labelledby="purchase-menu"]');
    assert.equal(menuSection.querySelectorAll('button[aria-haspopup="dialog"]').length, 6);
    await click('Open · 2');
    const open = menuSection.querySelectorAll('button[aria-haspopup="dialog"]');
    assert.equal(open.length, 2);
    assert.match(open[0].textContent, /Rijst.*Te controleren/);
    assert.match(open[1].textContent, /Pasta.*Plan nakijken.*tekort na aankoop/);
    await act(async () => open[0].click());
    assert.match(menuSection.querySelector('dl').textContent, /NodigOnbekend/);
    assert.equal(menuSection.querySelectorAll('tbody tr').length, 9);
    assert.equal(menuSection.querySelectorAll('table button').length, 0);
    await click('Projectaankopen · 1');
    assert.ok(menuSection.classList.contains('hidden'));
    assert.equal(container.querySelector('section[aria-labelledby="purchase-project"]').classList.contains('hidden'), false);

    const { default: Report } = load('kitchen/index', {
        '@kampilo/ui/components/dialog': dialog,
        '@kampilo/ui/components/card': { Card: plain, CardContent: plain },
        './diet-fields': {},
        './shared': { kitchen: () => '/kitchen', KitchenScreen: plain },
    });
    const report = { ...props, project: { ...props.project, archived: true },
        counts: { total: 72, ordinary: 65, special: 7, vegi: 4, needs: 2, undecided: 1, expired: false } };
    await act(async () => root.render(h(Report, report)));
    await click('Speciale porties · 7');
    assert.match(container.querySelector('dl').textContent, /Vegi4Allergieën en intoleranties2Keuze nog niet ingevuld1/);
    assert.doesNotMatch(container.textContent, /Fictief/);
    await act(async () => root.render(h(Report, { ...report, counts: {
        total: 72, ordinary: null, special: null, vegi: null, needs: null, undecided: null, expired: true,
    } })));
    assert.match(container.querySelector('dl').textContent, /VegiOnbekend/);
    assert.ok(container.querySelector('[aria-label="Speciale porties · onbekend"]'));
});

test('Kompas keeps page scope, management actions and the selected project separate', () => {
    const shared = load('projects/shared');
    const plain = ({ children }) => React.createElement('div', {}, children);
    const dependencies = {
        './shared': { ...shared, Screen: plain, Apps: () => null },
        '@kampilo/ui': { StatusPill: plain, FieldError: () => null },
        '@kampilo/ui/components/dialog': {
            Dialog: plain, DialogTrigger: plain, DialogContent: () => null,
            DialogTitle: plain, DialogDescription: plain, DialogClose: plain,
        },
        '@inertiajs/react': {
            ...views['@inertiajs/react'], useForm: (data) => ({ data, errors: {} }),
        },
    };
    const project = {
        public_id: 'p1', type_id: 'type1', type_name: 'Kamp', name: 'Boskamp', location: 'Chiny',
        starts_on: '2027-07-12', ends_on: '2027-07-19', status: 'active', app_ids: [], version: 1,
    };
    const props = { organisation: { id: 'group' }, permissions: { manage: false, manage_types: false } };
    const renderPage = (page, data) => renderToStaticMarkup(React.createElement(
        load('projects/' + page, dependencies).default, { ...props, ...data },
    ));
    const list = renderPage('index', { items: [project], page: 2, view: 'current', has_more: true });
    assert.match(list, /Projecten · op deze pagina/);
    assert.match(list, /Actief · 1/);
    assert.match(list, /Gepland · 0/);
    assert.match(list, /projects\?view=current&amp;page=3/);
    assert.match(list, /projects\?view=current&amp;page=1/);
    assert.doesNotMatch(list, /Project aanmaken/);
    const archive = renderPage('index', {
        items: [{ ...project, status: 'finished', archived: true }], page: 1, view: 'archive', has_more: false,
    });
    assert.match(archive, /Afgerond · 1/);
    const details = renderPage('show', { project, tab: 'overview' });
    assert.doesNotMatch(details, /Project bewerken|Team|Project archiveren/);
    const manage = { permissions: { manage: true } };
    const editable = renderPage('show', { ...manage, project, tab: 'overview' });
    assert.match(editable, /Team/);
    assert.match(editable, /projects\/p1\/edit/);
    const locked = renderPage('show', { ...manage, project: { ...project, archived: true }, tab: 'overview' });
    assert.doesNotMatch(locked, /Project bewerken|Project archiveren/);
    assert.match(locked, /Project heractiveren/);
});
