import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { runInNewContext } from "node:vm";
import { crc32 } from "node:zlib";

const app = new URL("../../apps/core/", import.meta.url);
const require = createRequire(new URL("package.json", app));
const uiRequire = createRequire(new URL("../../packages/ui/package.json", import.meta.url));
const { JSDOM } = uiRequire("jsdom");
const ts = require("typescript");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const icons = await import(pathToFileURL(join(dirname(require.resolve("lucide-react/package.json")), "dist/esm/lucide-react.js")));
const overview = {};
const overviewFile = new URL("../../packages/ui/src/components/module-overview.tsx", import.meta.url);
const overviewCode = ts.transpileModule(readFileSync(overviewFile, "utf8"), {
  compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
});
new Function("require", "exports", overviewCode.outputText)((name) => name === "lucide-react" ? icons : require(name), overview);

function load(name, injected = {}, dependencies = {}) {
  const file = new URL("resources/js/composition-pages/projects/" + name, app);
  const js = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: {
      jsx: ts.JsxEmit.ReactJSX,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ESNext,
    },
  }).outputText;
  const exports = {};
  const component =
    (tag) =>
    ({ children, ...props }) =>
      React.createElement(tag, props, children);
  const Button = ({ asChild, variant, size, children, ...props }) =>
    asChild ? React.cloneElement(children, props) : React.createElement("button", props, children);
  runInNewContext(js, {
    exports,
    require(module) {
      if (Object.hasOwn(dependencies, module)) return dependencies[module];
      switch (module) {
        case "@inertiajs/react":
          return { Link: component("a") };
        case "lucide-react":
          return icons;
        case "@kampilo/ui/components/module-overview":
          return overview;
        case "@kampilo/ui/components/button":
          return { Button };
        case "@kampilo/ui/components/dialog":
          return {};
        case "@kampilo/ui/components/input":
          return { Input: component("input") };
        case "./shared":
          return {
            Screen: ({ title, action, children }) =>
              React.createElement(
                "main",
                {},
                React.createElement("h1", {}, title),
                action,
                children,
              ),
          };
        case "./crew-import":
        case "./crew-request":
          return {};
        default:
          return require(module);
      }
    },
    ...injected,
  });

  return exports;
}

test("Crew shows the current project, correct app totals, and the original app return link", () => {
  const Crew = load("crew.tsx").default;
  const props = {
    organisation: { id: "group", name: "Synthetische vereniging" },
    project: { name: "Zomerkamp", archived: false },
    path: "/organisations/group/kitchen/projects/summer/crew",
    returnHref: "/organisations/group/kitchen/projects/summer",
    returnName: "Proviand",
    sourceApp: "kampilo.kitchen",
    activeApp: "kampilo.kitchen",
    total: 97,
    appTotal: 92,
    items: [
      {
        id: "participant",
        contactId: "contact",
        name: "Mila Voorbeeld",
        version: 1,
        apps: ["kampilo.kitchen"],
        archived: false,
        available: true,
      },
    ],
    apps: [{ id: "kampilo.kitchen", name: "Proviand", change: true }],
    filters: {},
    next: null,
    canProject: false,
    canLookup: true,
  };
  const html = renderToStaticMarkup(React.createElement(Crew, props));
  const { document } = new JSDOM(html).window;
  assert.equal(document.querySelector("h2").textContent, "Zomerkamp");
  assert.equal(document.querySelector("a").getAttribute("href"), props.returnHref);
  assert.match(
    document.querySelector('[aria-live="polite"]').textContent,
    /97 in dit project · 92 in Proviand/u,
  );
  assert.ok(document.querySelector('[aria-label="Doet niet mee · 5"]'));
  assert.ok(document.querySelector('[aria-label="Doet mee · 92"]'));
  assert.ok(document.querySelector('[aria-label="In project · 97"]'));
  assert.equal(document.querySelectorAll('select[name="app"] option').length, 1);
  assert.equal(document.querySelectorAll('[role="switch"]').length, 1);
  assert.match(
    document.querySelector("#crew-participation-help").textContent,
    /Dit bepaalt wie deelneemt aan de app/u,
  );
  assert.doesNotMatch(html, /Uit project halen|Kas/u);

  assert.equal(document.querySelectorAll('a').length, 1);
  const contactHref = "/organisations/group/contacts/contact";
  for (const available of [true, false]) {
    const row = { ...props.items[0], contactHref, available };
    const screen = renderToStaticMarkup(React.createElement(Crew, { ...props, items: [row] }));
    const contact = new JSDOM(screen).window.document.querySelector('a[href="' + contactHref + '"]');
    assert.equal(Boolean(contact), available);
    if (available) {
      assert.equal(contact.getAttribute('target'), null);
      assert.match(contact.textContent, /Mila Voorbeeld.*Connect/u);
    }
  }

  const empty = renderToStaticMarkup(
    React.createElement(Crew, { ...props, items: [], total: 0, appTotal: 0 }),
  );
  assert.match(empty, /Er zijn geen deelnemers/u);
  assert.match(empty, /Personen toevoegen/u);
});

test("CSV supports Belgian separators, quoted names and stable contact IDs", async () => {
  const { parseCrewImport } = load("crew-import.ts", { TextDecoder });
  const data =
    '\uFEFFNaam;Contact-ID\r\n"Mila; Voorbeeld";\r\n;"692a61e9-d99b-46c4-b57c-d2f7766ea9a3"';
  const rows = await parseCrewImport(new File([data], "crew.csv"));
  assert.equal(rows[0].name, "Mila; Voorbeeld");
  assert.equal(rows[1].contactId, "692a61e9-d99b-46c4-b57c-d2f7766ea9a3");
  await assert.rejects(
    () => parseCrewImport(new File(["Ongeldige kolom\nMila"], "crew.csv")),
    /Naam of Contact-ID/u,
  );
});

test("XLSX uses the first workbook relation and reads names without evaluating formulas", async () => {
  const { DOMParser } = new JSDOM("").window;
  const { parseCrewImport } = load("crew-import.ts", {
    TextDecoder,
    DOMParser,
    Blob,
    DecompressionStream,
  });
  const archive = zip({
    "xl/workbook.xml":
      '<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet r:id="rId3"/></sheets></workbook>',
    "xl/_rels/workbook.xml.rels":
      '<Relationships><Relationship Id="rId3" Target="worksheets/sheet3.xml"/></Relationships>',
    "xl/sharedStrings.xml": "<sst><si><t>Naam</t></si><si><t>Mila Voorbeeld</t></si></sst>",
    "xl/worksheets/sheet3.xml":
      '<worksheet><sheetData><row><c r="A1" t="s"><v>0</v></c></row><row><c r="A2" t="s"><v>1</v></c></row><row><c r="A3"><f>4+2</f><v>6</v></c></row></sheetData></worksheet>',
  });
  const rows = await parseCrewImport(new File([archive], "crew.xlsx"));
  assert.equal(rows[0].name, "Mila Voorbeeld");
  assert.equal(rows[1].name, undefined);
});

function zip(files) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const [filename, source] of Object.entries(files)) {
    const name = Buffer.from(filename);
    const data = Buffer.from(source);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, data);
    const directory = Buffer.alloc(46);
    directory.writeUInt32LE(0x02014b50);
    directory.writeUInt16LE(20, 4);
    directory.writeUInt16LE(20, 6);
    directory.writeUInt32LE(crc, 16);
    directory.writeUInt32LE(data.length, 20);
    directory.writeUInt32LE(data.length, 24);
    directory.writeUInt16LE(name.length, 28);
    directory.writeUInt32LE(offset, 42);
    central.push(directory, name);
    offset += local.length + name.length + data.length;
  }
  const table = Buffer.concat(central);
  const footer = Buffer.alloc(22);
  const count = Object.keys(files).length;
  footer.writeUInt32LE(0x06054b50);
  footer.writeUInt16LE(count, 8);
  footer.writeUInt16LE(count, 10);
  footer.writeUInt32LE(table.length, 12);
  footer.writeUInt32LE(offset, 16);

  return Buffer.concat([...locals, table, footer]);
}

function workbook(values) {
  const rows = values.map(([line, name, id]) =>
    '<row r="' + line + '">' + [name, id].map((value, i) =>
      '<c r="' + (i ? 'B' : 'A') + line + '" t="inlineStr"><is><t>' + (value ?? '') + '</t></is></c>'
    ).join('') + '</row>').join('');
  return new File([zip({
    "xl/workbook.xml": '<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet r:id="r1"/></sheets></workbook>',
    "xl/_rels/workbook.xml.rels": '<Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml"/></Relationships>',
    "xl/worksheets/sheet1.xml": '<worksheet><sheetData>' + rows + '</sheetData></worksheet>',
  })], "proef.xlsx");
}

function importer() {
  const { DOMParser } = new JSDOM("").window;
  return load("crew-import.ts", { TextDecoder, DOMParser, Blob, DecompressionStream });
}

test("Crew keeps physical CSV and sparse Excel lines across blanks and skips empty rows", async () => {
  const { parseCrewImport } = importer();
  const csv = new File(['Naam;Contact-ID\r\nNoor;A\r\n ; \r\n\r\nFinn;B'], "proef.csv");
  const xlsx = workbook([[1, "Naam", "Contact-ID"], [2, "Noor", "A"], [3, " "], [5, "Finn", "B"]]);
  for (const file of [csv, xlsx]) {
    const rows = await parseCrewImport(file);
    assert.deepEqual(Array.from(rows, r => [r.line, r.name, r.contactId]), [[2, "Noor", "A"], [5, "Finn", "B"]]);
  }
  for (const n of [499, 500, 501]) {
    const file = new File(["Contact-ID\n" + "A\n".repeat(n)], "limiet.csv");
    if (n <= 500) assert.equal((await parseCrewImport(file)).length, n);
    else await assert.rejects(() => parseCrewImport(file), /500/);
  }
});

async function withCrewDialog(run, period = false) {
  const dom = new JSDOM('<div id="root"></div>', { url: "https://example.test/" });
  const { window } = dom;
  const { document } = window;
  const old = [globalThis.window, globalThis.document, globalThis.IS_REACT_ACT_ENVIRONMENT];
  Object.assign(globalThis, { window, document, IS_REACT_ACT_ENVIRONMENT: true });
  const { createRoot } = require("react-dom/client");
  const root = createRoot(document.querySelector("#root"));
  const files = importer();
  const calls = [];
  let delayed;
  const request = async (url, method, data) => {
    calls.push({ url, data });
    if (url.endsWith("/contact-catalog")) return { id: "11b6afc2-9fd9-45cb-8b5a-1b330b60f1ac" };
    if (url.endsWith("/archive") || url.endsWith("/period")) return;
    if (url.endsWith("/participants")) return { added: data.contacts.length };
    if (url.includes("/candidates") && url.includes("page=2")) return { items: [{ id: "N", name: "Noa" }], next: null };
    if (url.includes("/candidates")) return { items: [{ id: "M", name: "Manueel" }], next: null, nextPage: 2 };
    const result = { rows: data.rows.map((r, i) => ({
      row: i + 1, name: r.contactId === "F" ? "Finn" : r.name ?? "Vera Voorbeeld", contactId: r.contactId, matches: [],
      archive: r.contactId === "X" ? { id: "original", version: 3, startsOn: "2027-07-20", endsOn: "2027-07-20" } : undefined,
      status: r.contactId === "X" ? "archived" : r.contactId === "F" && r.name !== "Finn" ? "conflict" : "new", sourceName: r.name,
    })) };
    if (delayed) await delayed;
    return result;
  };
  const page = load("crew.tsx", { window, document, URLSearchParams }, {
    "./crew-import": files,
    "./crew-request": { crewRequest: request, crewError: (e) => e.message },
    "@inertiajs/react": { Link: "a", router: { reload() {} } },
    "@kampilo/ui/components/dialog": {
      Dialog: ({ open, onOpenChange, children }) => open ? React.createElement("section", {
        onKeyDown: (event) => { if (event.key === "Escape") onOpenChange(false); },
      }, children) : null,
      DialogContent: ({ children, onCloseAutoFocus }) => {
        const callback = React.useRef(onCloseAutoFocus);
        React.useEffect(() => () => callback.current?.({ preventDefault() {} }), []);
        return React.createElement("div", {}, children);
      },
      DialogTitle: "h3", DialogHeader: "header", DialogDescription: "p",
    },
  }).default;
  const button = (text) => [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === text);
  const click = async (text) => {
    const control = button(text);
    assert.ok(control && !control.disabled, "Clickable " + text);
    await React.act(async () => { control.click(); });
  };
  const change = async (input, value) => {
    assert.ok(input && !input.disabled);
    if (typeof value === "string") input.value = value;
    else Object.defineProperty(input, "files", { configurable: true, value: [value] });
    await React.act(async () => { input.dispatchEvent(new window.Event("change", { bubbles: true })); });
  };
  const mode = (value) => change(document.querySelector("section select"), value);
  const choose = (file) => change(document.querySelector('input[type="file"]'), file);
  const canConfirm = () => !!button("Toevoegen bevestigen") && !button("Toevoegen bevestigen").disabled;
  const delay = () => {
    let release;
    delayed = new Promise((resolve) => { release = resolve; });
    return async () => { delayed = undefined; await React.act(async () => { release(); }); };
  };
  try {
    await React.act(async () => root.render(React.createElement(page, {
      organisation: { id: "test" }, project: { name: "Proef" }, path: "/crew", filters: {}, items: [], contactUrl: "/organisations/test/contact-catalog",
      apps: [], total: 0, canProject: true, canLookup: true, canAdd: true, returnName: "Kompas", returnHref: "/",
      ...(period ? {
        project: { name: "Proef", startsOn: "2027-07-17", endsOn: "2027-07-30" },
        items: [{ id: "p", name: "Ada", version: 3, apps: [], available: true }], total: 1,
      } : {}),
    })));
    if (period) {
      await click("Periode wijzigen");
      return await run({ document, click, calls });
    }
    await click("Personen toevoegen");
    assert.ok(button("Nieuw contact in Connect"));
    assert.equal(document.querySelector('section a[target="_blank"]'), null);
    await mode("file");
    const escape = () => React.act(async () => {
      document.querySelector("section select").dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    await run({ document, click, mode, choose, canConfirm, delay, calls, escape });
  } finally {
    await React.act(async () => root.unmount());
    [globalThis.window, globalThis.document, globalThis.IS_REACT_ACT_ENVIRONMENT] = old;
    window.close();
  }
}

const valid = () => workbook([[1, "Naam", "Contact-ID"], [2, "Aline", "A"], [3, "Bob", "B"], [4, "Cleo", "C"]]);

test("Crew invalidates preview A on unreadable XLSX, empty CSV and oversize file and submits only C", async () => {
  await withCrewDialog(async ({ document, click, choose, canConfirm, calls }) => {
    for (const file of [new File(["bad"], "B.xlsx"), new File([], "B.csv"), new File([new Uint8Array(2100000)], "B.csv")]) {
      await choose(valid());
      await click("Voorbeeld controleren");
      assert.ok(canConfirm());
      await choose(file);
      assert.ok(document.querySelector('[role="alert"]'));
      assert.equal(canConfirm(), false);
      assert.doesNotMatch(document.body.textContent, /Aline/);
    }
    await choose(new File(["Naam;Contact-ID\nCato;D"], "C.csv"));
    await click("Voorbeeld controleren");
    await click("Toevoegen bevestigen");
    assert.deepEqual(Array.from(calls.at(-1).data.contacts), ["D"]);
    assert.equal(calls.at(-1).data.rows[0].name, "Cato");
  });
});

test("Crew ignores a late preview after the file changes and requires a new check", async () => {
  await withCrewDialog(async ({ document, click, choose, canConfirm, delay }) => {
    await choose(valid());
    const release = delay();
    await click("Voorbeeld controleren");
    await choose(new File(["Naam;Contact-ID\nCato;D"], "C.csv"));
    await release();
    assert.equal(canConfirm(), false);
    assert.doesNotMatch(document.body.textContent, /Aline/);
    await click("Voorbeeld controleren");
    assert.ok(canConfirm());
    assert.match(document.body.textContent, /Cato/);
  });
});

test("Crew shows conflicting names and original line in both formats and requires an explicit choice", async () => {
  for (const file of [workbook([[1, "Naam", "Contact-ID"], [5, "Noor", "F"]]), new File(["Naam;Contact-ID\n\n\n\nNoor;F"], "conflict.csv")]) {
    await withCrewDialog(async ({ document, click, choose, canConfirm, mode }) => {
      await choose(file);
      await click("Voorbeeld controleren");
      assert.equal(canConfirm(), false);
      for (const term of [/Regel 5/, /Noor/, /Finn/]) assert.match(document.body.textContent, term);
      await click("Gebruik Finn");
      assert.equal(canConfirm(), false);
      await click("Voorbeeld controleren");
      assert.ok(canConfirm());
      await mode("people");
      assert.equal(canConfirm(), false);
    });
  }
});

test("Crew asks whether to append or replace manual choices and blocks until a fresh preview", async () => {
  for (const [action, expected] of [["Selectie aanvullen", ["M", "A", "B", "C"]], ["Selectie vervangen", ["A", "B", "C"]]]) {
    await withCrewDialog(async ({ click, mode, choose, canConfirm, calls }) => {
      await mode("people");
      await click("Zoeken");
      await click("Selecteren");
      await click("Voorbeeld controleren");
      assert.ok(canConfirm());
      await mode("file");
      await choose(valid());
      assert.equal(canConfirm(), false);
      await click(action);
      assert.equal(canConfirm(), false);
      await click("Voorbeeld controleren");
      await click("Toevoegen bevestigen");
      assert.deepEqual(Array.from(calls.at(-1).data.contacts), expected);
    });
  }
});

test("Crew skips a conflict without renumbering or submitting the excluded row", async () => {
  await withCrewDialog(async ({ document, click, choose, canConfirm, calls }) => {
    await choose(new File(["Naam;Contact-ID\nNoor;F\n\nCato;D"], "fictief.csv"));
    await click("Voorbeeld controleren");
    assert.equal(canConfirm(), false);
    await click("Regel weglaten");
    assert.equal(canConfirm(), false);
    await click("Voorbeeld controleren");
    assert.match(document.body.textContent, /Regel 4/);
    await click("Toevoegen bevestigen");
    assert.deepEqual(Array.from(calls.at(-1).data.contacts), ["D"]);
    assert.match(document.body.textContent, /1 toegevoegd/);
  });
});

test("Crew reads the same seven nonblank mixed rows from both formats and a hundred unique spreadsheet IDs", async () => {
  const { parseCrewImport } = importer();
  const values = [[1, "Naam", "Contact-ID"], [2, "Aline", "A"], [3, "Bob", "B"], [4, "Cleo", "C"],
    [5, "", "A"], [6, "", "B"], [7, "Onbekend", ""], [8, " ", " "], [9, "", "onjuist"]];
  const csv = new File([values.map(([, ...cells]) => cells.join(";")).join("\n")], "mix.csv");
  const actual = (rows) => Array.from(rows, r => [r.line, r.name, r.contactId]);
  const mixed = await parseCrewImport(workbook(values));
  assert.deepEqual(actual(mixed), actual(await parseCrewImport(csv)));
  assert.deepEqual(Array.from(mixed, r => r.line), [2, 3, 4, 5, 6, 7, 9]);
  const complete = await parseCrewImport(workbook([values[0], ...Array.from({ length: 100 }, (_, i) =>
    [i + 2, "Persoon" + i, "P" + i])]));
  assert.equal(complete.length, 100);
  assert.equal(new Set(complete.map(r => r.contactId)).size, 100);
});

test("Crew creates a person in place, keeps earlier choices and rechecks the ID before confirmation", async () => {
  await withCrewDialog(async ({ document, click, mode, canConfirm, calls }) => {
    await mode("people");
    await click("Zoeken");
    await click("Selecteren");
    await click("Voorbeeld controleren");
    assert.ok(canConfirm());
    const before = calls.length;
    await click("Nieuw contact in Connect");
    await click("Terug naar selectie");
    assert.equal(calls.length, before);
    assert.match(document.body.textContent, /1 geselecteerd/);
    await click("Nieuw contact in Connect");
    document.querySelector('input[name="firstName"]').value = "Vera";
    document.querySelector('input[name="lastName"]').value = "Voorbeeld";
    await click("Opslaan en selecteren");
    assert.equal(calls.at(-2).url, "/organisations/test/contact-catalog");
    assert.equal(calls.at(-2).data.firstName, "Vera");
    assert.equal(calls.at(-2).data.kind, "person");
    assert.ok(calls.at(-2).data.idempotencyKey);
    const id = "11b6afc2-9fd9-45cb-8b5a-1b330b60f1ac";
    assert.equal(canConfirm(), false);
    assert.equal(calls.at(-1).data.rows[0].contactId, id);
    assert.match(document.body.textContent, /Vera Voorbeeld staat in de selectie/);
    assert.equal(document.querySelector('input[name="firstName"]'), null);
    assert.equal(calls.filter(c => c.url.endsWith("/participants")).length, 0);
    await click("Voorbeeld controleren");
    assert.ok(canConfirm());
    assert.deepEqual(Array.from(calls.at(-1).data.rows, row => row.contactId), ["M", id]);
  });
});

test("Crew can deselect on this page and remove a single earlier choice without stale confirmation", async () => {
  await withCrewDialog(async ({ document, click, mode, canConfirm, calls }) => {
    await mode("people");
    await click("Zoeken");
    await click("Selecteren");
    assert.ok(document.querySelector('button[aria-pressed="true"]'));
    await click("Geselecteerd ✓ · Deselecteren");
    assert.match(document.body.textContent, /0 geselecteerd/);
    await click("Selecteren");
    await click("Volgende resultaten");
    await click("Selecteren");
    assert.match(document.body.textContent, /2 geselecteerd · 1 buiten deze pagina/);
    await click("Voorbeeld controleren");
    assert.ok(canConfirm());
    await click("Uit selectie halen");
    assert.equal(canConfirm(), false);
    await click("Voorbeeld controleren");
    assert.deepEqual(Array.from(calls.at(-1).data.rows, row => row.contactId), ["N"]);
  });
});

test("Archive requires a separate restoration, keeping the remaining selection for a new preview", async () => {
  await withCrewDialog(async ({ document, click, choose, canConfirm, calls }) => {
    await choose(new File(["Naam;Contact-ID\nXena;X\nYara;Y"], "archive.csv"));
    await click("Voorbeeld controleren");
    assert.match(document.body.textContent, /Vorige periode · 2027-07-20 t\/m 2027-07-20/);
    assert.equal(canConfirm(), false);
    assert.ok(!calls.some((entry) => entry.url.endsWith("/archive")));
    await click("Herstellen met vorige deelname");
    assert.equal(calls.at(-1).url, "/crew/participants/original/archive");
    assert.equal(calls.at(-1).data.version, 3);
    assert.equal(calls.at(-1).data.archived, false);
    assert.equal(canConfirm(), false);
    await click("Voorbeeld controleren");
    assert.deepEqual(Array.from(calls.at(-1).data.rows, row => row.contactId), ["Y"]);
    assert.ok(canConfirm());
  });
});

test("Period errors focus the relevant field in Dutch and equal dates remain valid", async () => {
  await withCrewDialog(async ({ document, click, calls }) => {
    const start = document.querySelector('[name="startsOn"]');
    const end = document.querySelector('[name="endsOn"]');
    start.value = "2027-07-25";
    end.value = "2027-07-20";
    await click("Bewaren");
    assert.equal(document.activeElement, end);
    assert.equal(end.getAttribute("aria-invalid"), "true");
    assert.match(document.getElementById(end.getAttribute("aria-describedby")).textContent, /op of na de startdatum/);
    assert.equal(start.value, "2027-07-25");
    start.value = "2027-07-16";
    await click("Bewaren");
    assert.equal(document.activeElement, start);
    assert.match(document.getElementById(start.getAttribute("aria-describedby")).textContent, /vóór de start/);
    assert.equal(calls.length, 0);
    start.value = end.value;
    await click("Bewaren");
    assert.equal(calls.at(-1).url, "/crew/participants/p/period");
    assert.equal(calls.at(-1).data.startsOn, calls.at(-1).data.endsOn);
  }, true);
});

test("Escape returns focus, preserves the selection on this screen and forgets the old preview", async () => {
  await withCrewDialog(async ({ document, click, mode, escape, canConfirm }) => {
    await mode("people");
    await click("Zoeken");
    await click("Selecteren");
    await click("Voorbeeld controleren");
    assert.ok(canConfirm());
    await escape();
    assert.equal(document.activeElement.textContent.trim(), "Personen toevoegen");
    assert.match(document.body.textContent, /Selectie bewaard/);
    await click("Personen toevoegen");
    assert.match(document.body.textContent, /1 geselecteerd/);
    assert.equal(canConfirm(), false);
    await click("Selectie wissen");
    await escape();
    await click("Personen toevoegen");
    assert.match(document.body.textContent, /0 geselecteerd/);
  });
});
