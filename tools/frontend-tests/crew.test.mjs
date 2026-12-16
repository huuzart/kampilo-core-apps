import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { crc32 } from "node:zlib";

const app = new URL("../../apps/core/", import.meta.url);
const require = createRequire(new URL("package.json", app));
const uiRequire = createRequire(new URL("../../packages/ui/package.json", import.meta.url));
const { JSDOM } = uiRequire("jsdom");
const ts = require("typescript");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

function load(name, injected = {}) {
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
      switch (module) {
        case "@inertiajs/react":
          return { Link: component("a") };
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
  assert.equal(document.querySelectorAll('select[name="app"] option').length, 1);
  assert.equal(document.querySelectorAll('[role="switch"]').length, 1);
  assert.match(
    document.querySelector("#crew-participation-help").textContent,
    /Dit bepaalt wie deelneemt aan de app/u,
  );
  assert.doesNotMatch(html, /Uit project halen|Kas/u);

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
