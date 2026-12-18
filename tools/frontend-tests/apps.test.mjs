import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const require = createRequire(new URL('../../apps/core/package.json', import.meta.url));
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const tag = name => ({ asChild, variant, preserveScroll, ...props }) => React.createElement(name, props);
const views = {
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
        make('Vast', null, 0), make('Paars', 'needs'), make('Groen B', 'vegi'),
        make('Blauw', null), make('Amber', 'ordinary'), make('Groen A', 'vegi'),
    ]);
    const moment = { time: 'lunch', total: 14, groups: { needs: null, vegi: 4, ordinary: 10 }, dishes, advice: [] };
    const screen = (view, print) => {
        const html = renderToStaticMarkup(React.createElement(Menu, {
            organisation: { id: 'group' }, project: { id: 'summer', startsOn: date, endsOn: date, name: 'Test' },
            view, date, print, time: 'lunch', times: { lunch: 'Lunch' }, days: [{ date, moments: [moment] }],
            sheet: moment, choices: [], canPlan: false,
        }));
        return new JSDOM(html).window.document;
    };
    const names = ['Amber', 'Groen B', 'Groen A', 'Paars', 'Blauw', 'Vast'];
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
                assert.equal(palette.length, 2);
                for (const colour of palette) assert.ok(cards[i].classList.contains(colour), names[i] + ' ' + colour);
            }
            assert.deepEqual(cards.map((el) => el.textContent), names);
            if (!print) {
                assert.match(cards[1].querySelector('button').getAttribute('aria-label'), /Groen B.*Vegi/);
                assert.match(cards[5].querySelector('button').getAttribute('aria-label'), /Vaste porties/);
            }
            assert.ok(!cards[5].classList.contains('bg-sky-100'));
        }
    }
    const colours = ['amber', 'emerald', 'violet', 'sky'];
    const assertCounts = (root, legend) => {
        const row = root.querySelector('[aria-label^="Eetgroepen"]');
        assert.ok(row);
        const cells = [...row.children];
        assert.deepEqual(cells.map((cell) => cell.querySelector('strong').textContent), ['10', '4', '—', '14']);
        const labels = legend ? [...legend.children] : cells;
        for (const [i, colour] of colours.entries()) {
            assert.ok(labels[i].classList.contains('bg-' + colour + '-100'));
            assert.ok(labels[i].classList.contains('dark:bg-' + colour + '-950'));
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
        const sheet = screen('meal', print);
        assertCounts(sheet);
        const headers = [...sheet.querySelectorAll('article header')];
        for (const [i, column] of [0, 1, 1, 2, 3].entries()) {
            assert.ok(headers[i].classList.contains('bg-' + colours[column] + '-100'));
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
