import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";

const root = path.resolve(import.meta.dirname, "../..");
const uiRequire = createRequire(path.join(root, "packages/ui/package.json"));
const appRequire = createRequire(path.join(root, "apps/core/package.json"));
const ts = uiRequire("typescript");
const React = uiRequire("react");
const { JSDOM } = uiRequire("jsdom");
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://kampilo.test/",
});
for (const key of [
  "window",
  "document",
  "navigator",
  "HTMLElement",
  "HTMLButtonElement",
  "HTMLFormElement",
  "HTMLInputElement",
  "HTMLSelectElement",
  "HTMLOptionElement",
  "Element",
  "DocumentFragment",
  "CustomEvent",
  "PointerEvent",
  "Node",
  "NodeFilter",
  "MutationObserver",
  "DOMParser",
  "getComputedStyle",
  "Event",
  "SubmitEvent",
  "KeyboardEvent",
  "MouseEvent",
  "Range",
])
  Object.defineProperty(globalThis, key, { value: dom.window[key], configurable: true });
globalThis.requestAnimationFrame = dom.window.requestAnimationFrame.bind(dom.window);
globalThis.cancelAnimationFrame = dom.window.cancelAnimationFrame.bind(dom.window);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
dom.window.Range.prototype.getClientRects = () => [new dom.window.DOMRect(0, 0, 1, 1)];
dom.window.Range.prototype.getBoundingClientRect = () => new dom.window.DOMRect(0, 0, 1, 1);
dom.window.scrollBy = () => {};
const { createRoot } = appRequire("react-dom/client");
const lucide = await import(
  pathToFileURL(
    path.join(
      path.dirname(uiRequire.resolve("lucide-react/package.json")),
      "dist/esm/lucide-react.js",
    ),
  ).href
);
// Render the real page and editor, with only navigation and transport stubbed.
const inertia = { Head: () => null, router: { on: () => () => {} } };
const modules = new Map();
function loadSource(filename) {
  filename = path.resolve(filename);
  if (modules.has(filename)) return modules.get(filename);
  const module = { exports: {} };
  modules.set(filename, module.exports);
  const compiled = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: {
      jsx: ts.JsxEmit.ReactJSX,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  }).outputText;
  const localRequire = (name) => {
    if (name === "@inertiajs/react") return inertia;
    if (name === "lucide-react") return lucide;
    if (name === "@kampilo/ui") return loadSource(path.join(root, "packages/ui/src/index.tsx"));
    if (name.startsWith("@kampilo/ui/components/"))
      return loadSource(
        path.join(
          root,
          "packages/ui/src/components",
          name.slice("@kampilo/ui/components/".length) + ".tsx",
        ),
      );
    if (name.startsWith(".")) {
      if (name.endsWith(".svg")) return name;
      const base = path.resolve(path.dirname(filename), name);
      const file = [".ts", ".tsx"]
        .map((extension) => base + extension)
        .find((candidate) => fs.existsSync(candidate));
      if (file) return loadSource(file);
    }
    return uiRequire(name);
  };
  new Function("require", "module", "exports", compiled)(localRequire, module, module.exports);
  modules.set(filename, module.exports);
  return module.exports;
}
const { plainTextToRichText, richTextToPlainText, canonicalizeEditorDocument } = loadSource(
  path.join(root, "packages/ui/src/lib/rich-text.ts"),
);
const Knowledge = loadSource(path.join(root, "packages/notes/resources/js/pages/index.tsx")).default;
const organisation = { id: "org-a", name: "Testorganisatie A" };
const base = "/organisations/org-a/notes";
const home = base + "/knowledge";
const endpoint = base + "/pages";
const page = {
  id: "page-a", title: "Afwas", parent: null, level: 2, version: 3, live: true,
  archived: false, draft: false, star: false, position: 0, author: 1,
  article: plainTextToRichText("De vaatwasser"), date: "2026-10-12T10:00:00Z",
};

function state(selected = null, level = selected?.level ?? 2) {
  return Response.json({
    page: selected, items: selected ? [selected] : [], hits: [],
    actor: { level, archive: level === 3, create: level >= 2, publish: level === 3, options: {} },
  });
}

async function mount(t, url, respond) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "location");
  const originalUrl = dom.window.location.href;
  Object.defineProperty(globalThis, "location", { value: dom.window.location, configurable: true });
  const requests = [];
  t.mock.method(globalThis, "fetch", async (target, options) => {
    const request = {
      url: new URL(target, dom.window.location.href),
      method: options.method,
      headers: options.headers,
      data: options.body ? JSON.parse(options.body) : null,
    };
    requests.push(request);
    if (request.data?.action === "seen") return Response.json({});
    return respond(request);
  });
  const container = document.createElement("div");
  document.body.append(container);
  const reactRoot = createRoot(container);
  t.after(async () => {
    await React.act(async () => reactRoot.unmount());
    container.remove();
    dom.window.history.replaceState(null, "", originalUrl);
    if (descriptor) Object.defineProperty(globalThis, "location", descriptor);
    else delete globalThis.location;
  });
  async function render(pathname, current) {
    dom.window.history.replaceState(null, "", pathname);
    await React.act(async () => {
      reactRoot.render(React.createElement(Knowledge, { organisation: current }));
    });
  }
  await render(url, organisation);
  const button = (label) => [...container.querySelectorAll("button")]
    .find((element) => element.textContent.trim() === label);
  return {
    container, requests, render, button,
    editor: () => container.querySelector(".tiptap")?.editor,
    async click(label) {
      const element = button(label);
      assert.ok(element, label);
      await React.act(async () => element.click());
    },
    async type(selector, value) {
      const input = container.querySelector(selector);
      await React.act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    },
  };
}

function pageContent(view) {
  // Contextual help also explains actions that this reader cannot perform.
  const content = view.container.querySelector('section[aria-label="Inhoud van de kennisbank"]');
  assert.ok(content);
  return content.textContent;
}

function assertKnowledgeWidth(view) {
  assert.ok(view.container.firstElementChild.matches(".w-full.min-w-0.max-w-none"));
}

for (const url of [base + "?status=active", home + "?source=legacy-id&sourceVersion=7"]) {
  test("Memo opens only the knowledge base from " + url, async (t) => {
    const view = await mount(t, url, () => state());
    assert.equal(location.pathname + location.search, home);
    assert.equal(view.button("Start").getAttribute("aria-pressed"), "true");
    assert.equal(view.container.querySelector('a[href*="?status="], a[href*="?source="]'), null);
    assert.doesNotMatch(view.container.textContent, /Notities|Interne tekst overnemen|Bewust als concept kopiëren/i);
    assert.deepEqual(view.requests.map(({ method, url }) => [method, url.pathname, url.search]), [
      ["GET", endpoint, ""],
    ]);
    await view.click("Eerste pagina maken");
    assert.equal(view.container.querySelector("fieldset input").value, "");
    assert.equal(view.editor().getText(), "");
    assert.equal(view.requests.length, 1);
  });
}

test("Memo keeps its width across empty tasks and search, and hides restricted actions after reload", async (t) => {
  let level = 3;
  const view = await mount(t, base, () => state(null, level));
  assertKnowledgeWidth(view);
  for (const label of ["Kennisbank", "Favorieten", "Recent bekeken", "Archief"]) {
    await view.click(label);
    assert.equal(view.button(label).getAttribute("aria-pressed"), "true");
    assert.match(view.container.textContent, /Hier staan nog geen pagina’s/);
    assertKnowledgeWidth(view);
  }
  assert.equal(view.button("Recent bekeken").getAttribute("aria-pressed"), "false");
  assert.equal(view.button("Eerste pagina maken"), undefined);
  assert.ok(view.button("Zoeken").matches(".shrink-0.whitespace-nowrap"));
  await view.type('form[role="search"] input[aria-label="Zoek in kennisbank"]', "  Bos & veld  ");
  level = 1;
  await view.click("Zoeken");
  const { method, url } = view.requests.at(-1);
  assert.deepEqual([method, url.pathname, url.searchParams.get("q")], ["GET", endpoint, "Bos & veld"]);
  assert.match(view.container.textContent, /Geen gepubliceerde pagina/);
  assert.equal(view.button("Archief"), undefined);
  assert.equal(view.button("Eerste pagina maken"), undefined);
  assertKnowledgeWidth(view);
});

test("Memo renders safe formatted text for readers without editing or management controls", async (t) => {
  const article = plainTextToRichText("Veilig <script>tekst</script>");
  article.content.content[0].content[0].marks = [{ type: "bold" }];
  const view = await mount(t, home + "/page-a", () => state({ ...page, level: 1, article }));
  assertKnowledgeWidth(view);
  assert.equal(view.container.querySelector("[data-slot=rich-text-viewer] strong").textContent,
    "Veilig <script>tekst</script>");
  assert.equal(view.container.querySelector("script, .tiptap"), null);
  assert.doesNotMatch(pageContent(view), /Bewerken|Subpagina maken|Publiceren|Wie heeft toegang|Archiveren/);
  await view.click("Favoriet");
  assert.equal(view.button("Favoriet").getAttribute("aria-pressed"), "true");
  assert.deepEqual(view.requests.at(-1).data, { id: page.id, version: 3, action: "star", star: true });
});

test("Memo offers restore on an archived page to managers without allowing edits or publication", async (t) => {
  const view = await mount(t, home + "/page-a", () =>
    state({ ...page, level: 3, archived: true, draft: true }),
  );
  assert.ok(view.button("Herstellen"));
  assert.match(pageContent(view), /Wie heeft toegang/);
  assert.doesNotMatch(pageContent(view), /Bewerken|Subpagina maken|Publiceren|Archiveren/);
  assert.equal(view.editor(), undefined);
});

test("Memo creates a page using the shared compact editor, keyboard formatting and canonical rich JSON", async (t) => {
  let saved = null;
  const view = await mount(t, home + "?source=legacy-id", ({ data }) => {
    if (!data) return state(saved);
    saved = { ...page, id: data.id, title: data.title, article: data.article };
    return Response.json({ id: data.id });
  });
  await view.click("Eerste pagina maken");
  assert.ok(view.container.querySelector("[data-profile=standard]"));
  assert.ok(view.container.querySelector('[data-slot="compact-editor-toolbar"]'));
  assert.equal(view.container.querySelector('[aria-label="Editorlint"]'), null);
  assert.equal(view.button("Concept opslaan").disabled, true);
  await view.type("fieldset input", "Keuken");
  const editor = view.editor();
  await React.act(async () => {
    editor.commands.setContent("<p>Welkom é</p><p>二</p>");
    editor.view.dom.focus();
    editor.commands.setTextSelection({ from: 1, to: 7 });
    editor.view.dom.dispatchEvent(new KeyboardEvent("keydown", {
      key: "b", code: "KeyB", keyCode: 66, ctrlKey: true, bubbles: true, cancelable: true,
    }));
  });
  const article = canonicalizeEditorDocument(editor.getJSON());
  await view.click("Voorbeeld bekijken");
  assert.equal(view.container.querySelector("article strong").textContent, "Welkom");
  assertKnowledgeWidth(view);
  await view.click("Verder bewerken");
  await view.click("Concept opslaan");
  const writes = view.requests.filter(({ method, data }) => method === "POST" && data.action !== "seen");
  assert.equal(writes.length, 1);
  const { url, data } = writes[0];
  assert.equal(url.pathname, endpoint);
  assert.equal(data.action, "create");
  assert.match(data.id, /^[0-9a-f-]{36}$/);
  assert.equal(data.parent, null);
  assert.equal(data.title, "Keuken");
  assert.deepEqual(data.article, article);
  assert.equal(richTextToPlainText(data.article), "Welkom é\n二");
  assert.equal(data.source, undefined);
  assert.equal(data.sourceVersion, undefined);
  assert.equal(location.pathname, home + "/" + data.id);
  assert.equal(view.container.querySelector("article strong").textContent, "Welkom");
});

test("Memo blocks invalid rich text and retains corrected input on validation or cancelled navigation", async (t) => {
  t.mock.method(dom.window, "confirm", () => false);
  const view = await mount(t, home, ({ data }) => data ? Response.json({}, { status: 422 }) : state());
  await view.click("Eerste pagina maken");
  await view.type("fieldset input", "Validatietest");
  await React.act(async () =>
    view.editor().commands.setContent(plainTextToRichText("a".repeat(50001)).content),
  );
  assert.equal(view.button("Concept opslaan").disabled, true);
  await view.click("Concept opslaan");
  assert.equal(view.requests.length, 1);
  await React.act(async () => view.editor().commands.setContent("<p>Hersteld é</p>"));
  await view.click("Concept opslaan");
  assert.match(view.container.querySelector('[role="alert"]').textContent, /Controleer de invoer/);
  await view.click("Favorieten");
  assert.equal(view.requests.length, 2);
  assert.equal(view.container.querySelector("fieldset input").value, "Validatietest");
  assert.equal(view.editor().getText(), "Hersteld é");
  const event = new Event("beforeunload", { cancelable: true });
  dom.window.dispatchEvent(event);
  assert.equal(event.defaultPrevented, true);
});

test("Memo preserves a conflicting draft and clears the editor and page when access is revoked", async (t) => {
  let status = 412;
  const view = await mount(t, home + "/page-a", ({ data }) =>
    data ? Response.json({}, { status }) : state({ ...page, draft: true }),
  );
  assert.equal(view.requests[0].url.search, "?id=page-a");
  assert.match(view.container.textContent, /De vaatwasser/);
  assert.doesNotMatch(pageContent(view), /Publiceren|Wie heeft toegang|Archiveren/);
  await view.click("Bewerken");
  assertKnowledgeWidth(view);
  await React.act(async () => view.editor().commands.setContent("<h2>Werkwijze</h2><p>Nieuwe instructie</p>"));
  await view.click("Concept opslaan");
  const { headers, data } = view.requests.at(-1);
  assert.equal(headers["If-Match"], '"3"');
  assert.equal(data.action, "save");
  assert.equal(data.id, page.id);
  assert.equal(richTextToPlainText(data.article), "Werkwijze\nNieuwe instructie");
  assert.match(view.container.textContent, /versie is gewijzigd/);
  assert.match(view.editor().getText(), /Nieuwe instructie/);
  status = 403;
  await view.click("Concept opslaan");
  assert.doesNotMatch(view.container.textContent, /Nieuwe instructie|Afwas|De vaatwasser/);
  assert.match(view.container.textContent, /niet meer beschikbaar/);
  assert.equal(view.editor(), undefined);
  const event = new Event("beforeunload", { cancelable: true });
  dom.window.dispatchEvent(event);
  assert.equal(event.defaultPrevented, false);
});

test("Memo drops a dirty draft on organisation change and saves only to the new tenant and version", async (t) => {
  const otherBase = "/organisations/org-b/notes";
  const otherPage = { ...page, id: "page-b", title: "Materiaal", version: 9, article: plainTextToRichText("Tenten") };
  const view = await mount(t, home + "/page-a", ({ url, data }) => {
    if (data) return Response.json({}, { status: 412 });
    return state(url.pathname === endpoint ? page : otherPage);
  });
  await view.click("Bewerken");
  await React.act(async () => view.editor().commands.setContent("<p>Privé A</p>"));
  await view.render(otherBase + "/knowledge/page-b", { id: "org-b", name: "Testorganisatie B" });
  assert.doesNotMatch(view.container.textContent, /Privé A|Afwas|De vaatwasser/);
  assert.equal(view.editor(), undefined);
  await view.click("Bewerken");
  assert.equal(view.editor().getText(), "Tenten");
  await view.click("Concept opslaan");
  const writes = view.requests.filter(({ data }) => data?.action === "save");
  assert.equal(writes.length, 1);
  const { url, data, headers } = writes[0];
  assert.equal(url.pathname, otherBase + "/pages");
  assert.equal(data.id, otherPage.id);
  assert.equal(headers["If-Match"], '"9"');
  assert.doesNotMatch(JSON.stringify(data), /Privé A|Afwas|De vaatwasser/);
});
