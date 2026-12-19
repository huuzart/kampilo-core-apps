import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const app = new URL('../../apps/core/', import.meta.url);
const require = createRequire(new URL('package.json', app));
const ui = new URL('../../packages/ui/', import.meta.url);
const uiRequire = createRequire(new URL('package.json', ui));
const ts = require('typescript');
const React = require('react');
const { JSDOM } = uiRequire('jsdom');

function load(relative, inertia, browser = {}) {
    return loadSource(new URL('resources/js/' + relative, app), require, inertia, browser);
}

function loadSource(file, require, inertia, browser) {
    const source = ts.transpileModule(readFileSync(file, 'utf8'), {
        compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS },
    }).outputText;
    const exports = {};
    runInNewContext(source, {
        exports,
        require(name) {
            if (name === '@inertiajs/react') return inertia;
            if (name === 'lucide-react') {
                return { ChevronDown: (props) => React.createElement('svg', props) };
            }
            if (name === '@kampilo/ui/components/dropdown-menu') {
                return loadSource(new URL('src/components/dropdown-menu.tsx', ui), uiRequire, inertia, browser);
            }
            if (name === '../lib/utils') {
                return loadSource(new URL('src/lib/utils.ts', ui), uiRequire, inertia, browser);
            }
            return require(name);
        },
        ...browser,
    });
    return exports;
}

test('the app toolbar opens anchored menus in a separate layer and keeps the permitted links', async (t) => {
    const dom = new JSDOM('<div id="toolbar"></div><button id="outside">Inhoud</button>', { pretendToBeVisual: true });
    const globals = ['window', 'document', 'getComputedStyle', 'CustomEvent', 'Element', 'HTMLElement', 'Node', 'MutationObserver'];
    const previous = new Map(globals.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
    for (const name of globals) {
        const value = name === 'window' ? dom.window : dom.window[name];
        Object.defineProperty(globalThis, name, { value, configurable: true });
    }
    const { document, KeyboardEvent, MouseEvent, PointerEvent } = dom.window;
    const { act } = React;
    const { createRoot } = require('react-dom/client');
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const toolbar = document.querySelector('#toolbar');
    const root = createRoot(toolbar);
    t.after(async () => {
        await act(async () => root.unmount());
        delete globalThis.IS_REACT_ACT_ENVIRONMENT;
        for (const [name, descriptor] of previous) {
            if (descriptor) Object.defineProperty(globalThis, name, descriptor);
            else delete globalThis[name];
        }
        dom.window.close();
    });

    const visits = [];
    const { AppWorkspaceMenu } = load('components/app-workspace-menu.tsx', {
        Link: ({ href, onClick, ...props }) => React.createElement('a', {
            ...props, href, onClick(event) {
                onClick?.(event);
                event.preventDefault();
                visits.push(href);
            },
        }),
    });
    const service = '/organisations/example/kitchen/projects/summer/service';
    const meal = 'date=2027-07-12&time=dinner';
    const home = service + '?' + meal;
    const cook = service + '?mode=cook&' + meal;
    const serve = service + '?mode=serve&' + meal;
    const fullMenu = '/organisations/example/kitchen/projects/summer/menu/print?view=full';
    const href = '/organisations/example/kitchen/reports/servings/summer';
    const otherApp = '/organisations/example/project-finance/projects/summer';
    const config = '/organisations/example/kitchen/configuration';
    const switchTarget = '/organisations/example/kitchen/projects/day';
    const link = (label, href, current = false) => ({ label, href, current });
    const reportLinks = [
        link('Aantallen per maaltijd', href),
        link('Keukenblad', cook),
        link('Voedingsnoden per persoon', serve, true),
        link('Volledig kampmenu', fullMenu),
    ];
    const menu = {
        name: 'Proviand', links: [link('In de keuken', home)],
        configuration: [link('Rollen & rechten', config)], reports: reportLinks,
        sections: [
            { label: 'Planning', items: [link('Crew', '/crew'), link('Eters', '/day'), link('Menu', '/menu'), link('Recepten', '/recipes?project=summer')] },
            { label: 'Aankopen', items: [link('Aankooplijst', '/purchases'), link('Standaardaankopen', '/purchases/standards')] },
            { label: 'Rapportages', items: reportLinks },
            { label: 'Onbeschikbaar', items: [] },
        ],
        project: { id: 'summer', name: 'Zomerkamp' },
        switches: [link('Kookdag', switchTarget)],
        projectIndex: '/organisations/example/kitchen/projects',
        projectApps: [link('Proviand', home), link('Kas', otherApp)],
    };
    await act(async () => root.render(React.createElement(AppWorkspaceMenu, { menu })));

    const triggers = Array.from(toolbar.querySelectorAll('button'));
    assert.deepEqual(triggers.map((button) => button.textContent), ['Project wisselen', 'Planning', 'Aankopen', 'Rapportages', 'Werkapps', 'Configuratie']);
    const [projects, planning, purchases, reports, apps, configuration] = triggers;
    const openMenu = () => document.querySelector('[role="menu"]');
    const press = async (target, key) => act(async () => {
        target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key }));
    });
    const closeWithEscape = async (trigger) => {
        await press(openMenu(), 'Escape');
        // Radix restores focus on the next timer after unmount. Finish that
        // keyboard interaction before opening another menu in the same toolbar.
        await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
        assert.equal(openMenu(), null);
        assert.equal(trigger.getAttribute('aria-expanded'), 'false');
        assert.ok(document.activeElement === trigger, 'Escape must restore focus to ' + trigger.textContent);
    };
    assert.equal(openMenu(), null);
    assert.equal(reports.getAttribute('aria-expanded'), 'false');
    assert.match(reports.className, /bg-primary-subtle/);
    assert.equal(toolbar.querySelector('strong').textContent, 'Zomerkamp');
    assert.equal(toolbar.querySelector('nav').getAttribute('aria-label'), 'Project wisselen');
    const directLinks = toolbar.querySelectorAll('nav[aria-label="Menu Proviand"] a');
    assert.deepEqual([...directLinks].map((item) => item.textContent), ['In de keuken']);
    assert.equal(directLinks[0].getAttribute('href'), home);
    await press(apps, 'ArrowDown');
    assert.deepEqual([...openMenu().querySelectorAll('a')].map((item) => item.getAttribute('href')), [otherApp]);
    await closeWithEscape(apps);

    await press(planning, 'ArrowDown');
    assert.deepEqual([...openMenu().querySelectorAll('a')].map((item) => item.textContent), ['Crew', 'Eters', 'Menu', 'Recepten']);
    await closeWithEscape(planning);
    await press(purchases, 'ArrowDown');
    assert.deepEqual([...openMenu().querySelectorAll('a')].map((item) => item.textContent), ['Aankooplijst', 'Standaardaankopen']);
    await closeWithEscape(purchases);
    await press(reports, 'ArrowDown');
    assert.equal(reports.getAttribute('aria-expanded'), 'true');
    assert.ok(openMenu());
    assert.equal(toolbar.contains(openMenu()), false);
    assert.deepEqual([...openMenu().querySelectorAll('a')].map((item) => item.getAttribute('href')), [href, cook, serve, fullMenu]);
    assert.equal(openMenu().querySelector('a[aria-current="page"]').getAttribute('href'), serve);
    await closeWithEscape(reports);

    await act(async () => {
        configuration.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 }));
    });
    assert.equal(openMenu().querySelector('[role="menuitem"]').getAttribute('href'), config);
    await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
        document.querySelector('#outside').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    });
    assert.equal(openMenu(), null);

    await press(projects, 'ArrowDown');
    const destination = openMenu().querySelector('a');
    assert.equal(destination.getAttribute('href'), switchTarget);
    assert.equal(openMenu().querySelector('a:last-of-type').getAttribute('href'), menu.projectIndex);
    await act(async () => destination.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })));
    assert.deepEqual(visits, [switchTarget]);
    assert.equal(openMenu(), null);
});

test('history and bfcache revalidate a visited project route without replaying its old rights', () => {
    const workspace = '/organisations/example/kitchen/projects/summer';
    const handlers = {};
    let restored = 0;
    let reloaded = 0;
    let stateReplaced = 0;
    let navigate;
    const location = { href: 'https://kampilo.test' + workspace, pathname: workspace, reload() { reloaded++; } };
    const history = load('lib/app-workspace-history.ts', {
        router: { on(event, handler) { assert.equal(event, 'navigate'); navigate = handler; } },
    }, {
        URL, location,
        history: { replaceState(state) { assert.equal(state, null); stateReplaced++; } },
        performance: { getEntriesByType: () => [{ type: 'back_forward' }] },
        window: { addEventListener(event, handler, options) {
            if (event === 'popstate') assert.equal(options.capture, true);
            handlers[event] = handler;
        } },
    });
    history.revalidateWorkspaceHistory();
    history.rememberWorkspacePage({ url: workspace, props: { appWorkspace: {} } }, true);
    assert.equal(stateReplaced, 1);
    navigate({ detail: { page: { url: '/organisations', props: {} } } });
    handlers.popstate({ stopImmediatePropagation() { restored++; } });
    handlers.pageshow({ persisted: true });
    assert.equal(restored, 1);
    assert.equal(reloaded, 2);
    location.pathname = '/organisations';
    handlers.popstate({ stopImmediatePropagation() { assert.fail(); } });
    handlers.pageshow({ persisted: true });
    assert.equal(reloaded, 2);
});
