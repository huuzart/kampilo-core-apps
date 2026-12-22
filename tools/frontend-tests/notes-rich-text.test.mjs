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

function state(selected = null, level = selected?.level ?? 2, extra = {}) {
  return Response.json({
    page: selected, items: selected ? [selected] : [], hits: [],
    actor: { level, archive: level === 3, create: level >= 2, publish: level === 3, options: {} },
    ...extra,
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
  assert.equal(Object.hasOwn(data, "projectId"), false);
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
  assert.equal(Object.hasOwn(data, "projectId"), false);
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

const summer = { id: "10000000-0000-4000-8000-000000000001", name: "Zomerkamp", active: true, archived: false };
const winter = { id: "10000000-0000-4000-8000-000000000002", name: "Winterkamp", active: false, archived: false };
const past = { id: "10000000-0000-4000-8000-000000000003", name: "Vorig kamp", active: false, archived: true };
const projects = [summer, winter, past];

async function closeDetails(view) {
  const dialog = document.querySelector('[role="dialog"]');
  assert.ok(dialog);
  await React.act(async () => {
    dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  });
  await React.act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
  assert.equal(document.querySelector('[role="dialog"]'), null);
  assert.equal(document.activeElement, view.button("Gegevens"));
}

async function changeSelect(selector, value) {
  const select = document.querySelector(selector);
  await React.act(async () => {
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  assert.equal(select.value, value);
}

async function chooseProject(view, value) {
  await changeSelect("#memo-project", value);
  await closeDetails(view);
}

test("Memo filters the tree and each task across all active projects, keeping children of excluded parents", async (t) => {
  const camp = { ...summer, id: "10000000-0000-4000-8000-000000000004", name: "Weekend" };
  const items = [
    { ...page, title: "Andere ouder", projectId: winter.id, star: true, seen: page.date },
    { ...page, id: "child", title: "Los kind", projectId: summer.id, parent: page.id, star: true },
    { ...page, id: "second", title: "Tweede kamp", projectId: camp.id, seen: page.date },
    { ...page, id: "loose", title: "Zonder koppeling" },
    { ...page, id: "old", title: "Eerder plan", archived: true, projectId: summer.id },
    { ...page, id: "other", title: "Oude brief", archived: true, projectId: past.id },
  ];
  const view = await mount(t, home, () => state(null, 3, { items, projects: [...projects, camp] }));
  assert.equal(view.button("Toon alles").getAttribute("aria-pressed"), "true");
  assert.match(pageContent(view), /Zonder koppeling/);
  const projectFilter = view.container.querySelector("#memo-project-filter");
  assert.deepEqual([...projectFilter.options].map((o) => o.value), ["", summer.id, camp.id]);
  for (const [project, visible, hidden] of [[summer, /Los kind/, /Tweede kamp/], [camp, /Tweede kamp/, /Los kind/]]) {
    await React.act(async () => {
      projectFilter.value = project.id;
      projectFilter.dispatchEvent(new Event("change", { bubbles: true }));
    });
    assert.equal(location.search, "?project=" + project.id);
    assert.equal(projectFilter.selectedOptions[0].textContent, project.name);
    assert.match(pageContent(view), visible);
    assert.doesNotMatch(view.container.querySelector("nav").textContent, hidden);
    assert.match(view.container.textContent, /1 van 4 pagina’s in de kennisbank/);
  }
  await view.click("Actieve projecten");
  assert.equal(location.search, "?projects=active");
  assert.equal(view.button("Actieve projecten").getAttribute("aria-pressed"), "true");
  assert.equal(view.requests.length, 1);
  assert.match(view.container.textContent, /2 van 4 pagina’s in de kennisbank/);
  assert.match(view.container.querySelector("nav").textContent, /Los kind/);
  assert.match(pageContent(view), /Los kind/);
  assert.match(pageContent(view), /Tweede kamp/);
  assert.doesNotMatch(view.container.textContent, /Andere ouder|Zonder koppeling|Oude brief/);
  await view.click("Favorieten");
  assert.match(view.container.textContent, /1 van 2 favoriete pagina’s/);
  assert.match(pageContent(view), /Los kind/);
  assert.doesNotMatch(pageContent(view), /Tweede kamp/);
  await view.click("Recent bekeken");
  assert.match(view.container.textContent, /1 van 2 recent bekeken pagina’s/);
  assert.match(pageContent(view), /Tweede kamp/);
  await view.click("Archief");
  assert.match(view.container.textContent, /1 van 2 pagina’s in het archief/);
  assert.match(pageContent(view), /Eerder plan/);
  assert.doesNotMatch(view.container.textContent, /Oude brief|Los kind/);
  await view.click("Toon alles");
  assert.match(pageContent(view), /Oude brief/);
  assertKnowledgeWidth(view);
});

test("A Kompas link keeps an inactive project and search context across published revisions, reload and return", async (t) => {
  const draft = { ...page, title: "Zomerconcept", projectId: summer.id, draft: true };
  const published = { ...page, title: "Wintermenu", projectId: winter.id, published: "published" };
  const hits = [
    { ...published, snippet: "Warme soep", revision: "published" },
    { ...page, id: "other", snippet: "Andere soep", revision: null, projectId: summer.id },
  ];
  const view = await mount(t, home + "?project=" + winter.id, ({ url }) =>
    state(url.searchParams.has("id") ? published : null, 2, { projects, items: [draft], hits }),
  );
  assert.equal(view.container.querySelector("#memo-project-filter").value, winter.id);
  assert.doesNotMatch(view.container.textContent, /Zomerconcept/);
  await view.type('input[type="search"]', "soep");
  await view.click("Zoeken");
  assert.match(view.container.textContent, /1 van 2 zoekresultaten/);
  assert.match(pageContent(view), /Warme soep/);
  assert.doesNotMatch(view.container.textContent, /Andere soep|Zomerconcept/);
  await React.act(async () => view.container.querySelector("section button strong").click());
  const detail = home + "/page-a?project=" + winter.id + "&q=soep&revision=published";
  assert.equal(location.pathname + location.search, detail);
  assert.equal(view.container.querySelector("article a").getAttribute("href"), "/organisations/org-a/projects/" + winter.id);
  await view.render(detail, { ...organisation, id: "org-b" });
  await view.render(detail, organisation);
  assert.equal(location.pathname + location.search, detail);
  assert.equal(view.requests.filter(({ method }) => method === "GET").at(-1).url.searchParams.get("revision"), "published");
  await view.click("Terug naar zoekresultaten");
  assert.equal(location.search, "?project=" + winter.id + "&q=soep");
  assert.equal(view.container.querySelector('input[type="search"]').value, "soep");
  await view.click("Toon alles");
  assert.equal(location.search, "?q=soep");
  assert.match(pageContent(view), /Andere soep/);
});

test("Unknown project links never fall back to another page or mark it as seen", async (t) => {
  const view = await mount(t, home + "/page-a?project=unknown", () =>
    state({ ...page, projectId: summer.id }, 2, { projects }),
  );
  assert.match(view.container.textContent, /Dit project is niet beschikbaar/);
  assert.doesNotMatch(view.container.textContent, /Afwas|De vaatwasser/);
  assert.equal(view.container.querySelector("article"), null);
  assert.equal(view.requests.length, 1);
  await view.click("Toon alles");
  assert.equal(location.search, "");
  assert.match(pageContent(view), /Afwas/);
});

test("Memo only attaches a project chosen in Gegevens and protects unsaved content while filtering", async (t) => {
  const view = await mount(t, home, ({ data }) =>
    data ? Response.json({}, { status: 422 }) : state(null, 2, { projects }),
  );
  await view.click("Eerste pagina maken");
  await view.type("fieldset input", "Keukenplan");
  await view.click("Gegevens");
  assert.deepEqual([...document.querySelectorAll("#memo-project option")].map((o) => o.value), ["", summer.id, winter.id]);
  await chooseProject(view, winter.id);
  assert.equal(view.button("Actieve projecten").disabled, true);
  await view.click("Actieve projecten");
  assert.equal(view.requests.length, 1);
  await view.click("Voorbeeld bekijken");
  assert.match(pageContent(view), /Project · Winterkamp/);
  await view.click("Verder bewerken");
  await view.click("Concept opslaan");
  assert.equal(view.requests.at(-1).data.action, "create");
  assert.equal(view.requests.at(-1).data.projectId, winter.id);
  await view.click("Gegevens");
  assert.equal(document.querySelector("#memo-project").value, winter.id);
  await closeDetails(view);
});

test("Memo omits an unchanged archived link and sends explicit null only on removal", async (t) => {
  const view = await mount(t, home + "/page-a", ({ data }) =>
    data ? Response.json({}, { status: 412 }) : state({ ...page, projectId: past.id }, 2, { projects }),
  );
  await view.click("Bewerken");
  await view.click("Concept opslaan");
  assert.equal(Object.hasOwn(view.requests.at(-1).data, "projectId"), false);
  await view.click("Gegevens");
  assert.equal(document.querySelector("#memo-project").value, past.id);
  assert.match(document.querySelector("#memo-project").selectedOptions[0].textContent, /gearchiveerd/);
  await chooseProject(view, "");
  await view.click("Concept opslaan");
  assert.equal(view.requests.at(-1).data.action, "save");
  assert.equal(view.requests.at(-1).data.projectId, null);
});

test("Without Kompas access Memo neither displays nor overwrites a project", async (t) => {
  const view = await mount(t, home + "/page-a", ({ data }) =>
    data ? Response.json({}, { status: 412 }) : state(page),
  );
  assert.equal(view.button("Actieve projecten"), undefined);
  assert.equal(view.container.querySelector("article a"), null);
  await view.click("Bewerken");
  await view.click("Gegevens");
  assert.equal(document.querySelector("#memo-project"), null);
  await closeDetails(view);
  await view.click("Concept opslaan");
  assert.equal(Object.hasOwn(view.requests.at(-1).data, "projectId"), false);
});

const parentPage = { ...page, projectId: summer.id };
const childPage = { ...parentPage, id: "child", title: "Keukenplan", parent: page.id, projectInherited: true };

test("A new subpage follows the selected parent immediately without storing its effective project", async (t) => {
  const other = { ...page, id: "other", title: "Winter", projectId: winter.id };
  const items = [parentPage, childPage, other];
  const view = await mount(t, home + "/child", ({ data }) =>
    data ? Response.json({}, { status: 422 }) : state(childPage, 2, { projects, items }),
  );
  await view.click("Subpagina maken");
  await view.type("fieldset input", "Keukenrooster");
  await view.click("Gegevens");
  const project = document.querySelector("#memo-project");
  const label = project.closest("label");
  assert.equal(document.querySelector("#memo-parent").value, childPage.id);
  assert.equal(project.value, "");
  assert.equal(project.selectedOptions[0].textContent, "Project van bovenliggende pagina volgen");
  assert.match(label.querySelector('[role="status"]').textContent, /Zomerkamp/);
  await changeSelect("#memo-parent", "");
  assert.equal(project.selectedOptions[0].textContent, "Geen project");
  assert.equal(label.querySelector('[role="status"]'), null);
  await changeSelect("#memo-parent", other.id);
  assert.equal(project.value, "");
  assert.match(label.querySelector('[role="status"]').textContent, /Winterkamp/);
  await closeDetails(view);
  await view.click("Voorbeeld bekijken");
  assert.match(pageContent(view), /Project · Winterkamp/);
  assert.match(pageContent(view), /Volgt de bovenliggende pagina/);
  await view.click("Concept opslaan");
  const { data } = view.requests.at(-1);
  assert.equal(data.action, "create");
  assert.equal(data.parent, other.id);
  assert.equal(Object.hasOwn(data, "projectId"), false);
  assert.equal(Object.hasOwn(data, "projectInherited"), false);
});

test("An inherited project matches the filter but becomes an explicit link only when chosen", async (t) => {
  const view = await mount(t, home + "?project=" + summer.id, ({ data, url }) => {
    if (data) return Response.json({}, { status: 412 });
    const items = [parentPage, childPage, { ...childPage, id: "except", title: "Andere taak", projectId: winter.id, projectInherited: undefined }];
    return state(url.searchParams.get("id") === childPage.id ? childPage : null, 2, { projects, items });
  });
  assert.match(view.container.textContent, /2 van 3 pagina’s in de kennisbank/);
  assert.doesNotMatch(pageContent(view), /Andere taak/);
  await React.act(async () => [...view.container.querySelectorAll("section button")]
    .find((button) => button.textContent.includes(childPage.title)).click());
  assert.match(pageContent(view), /Volgt de bovenliggende pagina/);
  assert.equal(view.container.querySelector("article a").getAttribute("href"), "/organisations/org-a/projects/" + summer.id);
  await view.click("Bewerken");
  await view.click("Gegevens");
  assert.equal(document.querySelector("#memo-project").value, "");
  await closeDetails(view);
  await view.type("fieldset input", "Alleen de titel");
  await view.click("Concept opslaan");
  assert.equal(view.requests.at(-1).data.action, "save");
  assert.equal(Object.hasOwn(view.requests.at(-1).data, "projectId"), false);
  await view.click("Gegevens");
  await chooseProject(view, summer.id);
  await view.click("Voorbeeld bekijken");
  assert.doesNotMatch(pageContent(view), /Volgt de bovenliggende pagina/);
  await view.click("Concept opslaan");
  assert.equal(view.requests.at(-1).data.projectId, summer.id);
});

test("Resetting a subpage exception sends null and previews the parent project", async (t) => {
  const own = { ...page, id: "own", parent: parentPage.id, projectId: winter.id };
  const view = await mount(t, home + "/own", ({ data }) =>
    data ? Response.json({}, { status: 412 }) : state(own, 2, { projects, items: [parentPage, own] }),
  );
  assert.doesNotMatch(pageContent(view), /Volgt de bovenliggende pagina/);
  await view.click("Bewerken");
  await view.click("Gegevens");
  assert.equal(document.querySelector("#memo-project").value, winter.id);
  await chooseProject(view, "");
  await view.click("Voorbeeld bekijken");
  assert.match(pageContent(view), /Project · Zomerkamp/);
  assert.match(pageContent(view), /Volgt de bovenliggende pagina/);
  await view.click("Concept opslaan");
  assert.equal(view.requests.at(-1).data.projectId, null);
});

test("A search hit follows the published parent even when only the parent has a different draft project", async (t) => {
  const draft = { ...parentPage, title: "Zomerconcept", draft: true };
  const published = { ...childPage, projectId: winter.id, published: "published" };
  const hits = [{ ...published, snippet: "Keukenrooster", revision: "published" }];
  const search = "?project=" + winter.id + "&q=keuken";
  const view = await mount(t, home + search, ({ url }) => {
    const detail = url.searchParams.get("revision") === "published" ? published : childPage;
    return state(url.searchParams.has("id") ? detail : null, 2, { projects, items: [draft, childPage], hits });
  });
  assert.match(view.container.textContent, /1 van 1 zoekresultaten/);
  await React.act(async () => view.container.querySelector("section button strong").click());
  assert.equal(location.pathname + location.search, home + "/child" + search + "&revision=published");
  assert.match(pageContent(view), /Volgt de bovenliggende pagina/);
  assert.doesNotMatch(pageContent(view), /Zomerconcept|Zomerkamp/);
  assert.equal(view.container.querySelector("article a").getAttribute("href"), "/organisations/org-a/projects/" + winter.id);
  await view.click("Terug naar zoekresultaten");
  assert.equal(location.search, search);
  assert.match(pageContent(view), /Keukenrooster/);
});
