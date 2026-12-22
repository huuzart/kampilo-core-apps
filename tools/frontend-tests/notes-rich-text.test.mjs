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
const Harness = React.createContext(null);
// The actual page and editor run with React/DOM. Only transport and page navigation
// are adapters: these fixtures cannot claim API authorization or hosting evidence.
function useForm(initial) {
  const environment = React.useContext(Harness);
  const [data, setData] = React.useState(() => structuredClone(initial));
  const [errors, setErrors] = React.useState({});
  const initialValue = React.useRef(structuredClone(initial));
  const transform = React.useRef((value) => value);
  const form = {
    data,
    errors,
    processing: false,
    isDirty: JSON.stringify(data) !== JSON.stringify(initialValue.current),
    setData(key, value) {
      setData((previous) =>
        typeof key === "string" ? { ...previous, [key]: value } : structuredClone(key),
      );
    },
    transform(callback) {
      transform.current = callback;
      return form;
    },
  };
  for (const method of ["get", "post", "patch", "delete"])
    form[method] = (url, options = {}) => {
      environment.requests.push({ method, url, data: structuredClone(transform.current(data)) });
      const error = environment.outcomes.shift();
      if (error) setErrors(error);
      options.onFinish?.();
    };
  environment.form = form;
  return form;
}
const inertia = {
  useForm,
  Head: () => null,
  Link: ({ children, href, ...props }) => React.createElement("a", { ...props, href }, children),
  router: { on: () => () => {} },
};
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
const NotesIndex = loadSource(path.join(root, "packages/notes/resources/js/pages/index.tsx")).default;
const NotesForm = loadSource(path.join(root, "packages/notes/resources/js/pages/form.tsx")).default;
const NotesShow = loadSource(path.join(root, "packages/notes/resources/js/pages/show.tsx")).default;
const organisation = { id: "org-a", name: "Testorganisatie A" };
const all = { create: true, update: true, archive: false, note_read: true, note_write: true };
const record = {
  public_id: "record-a",
  organisation_id: "org-a",
  title: "Een notitie",
  status: "active",
  version: 7,
  created_at: "2026-10-12T10:00:00Z",
  updated_at: "2026-10-12T10:00:00Z",
  internal_note: "Bestaand é\n\n二",
};
async function mount(component, props) {
  const environment = { requests: [], outcomes: [] };
  const container = document.createElement("div");
  document.body.append(container);
  const reactRoot = createRoot(container);
  const render = async (next = props) => {
    await React.act(async () => {
      reactRoot.render(
        React.createElement(
          Harness.Provider,
          { value: environment },
          React.createElement(component, next),
        ),
      );
      await new Promise((resolve) => setTimeout(resolve, 25));
    });
  };
  await render();
  return {
    container,
    environment,
    render,
    editor: () => container.querySelector(".tiptap")?.editor,
    async type(id, value) {
      const input = container.querySelector(`#${id}`);
      const setter = Object.getOwnPropertyDescriptor(
        dom.window.HTMLInputElement.prototype,
        "value",
      ).set;
      await React.act(async () => {
        setter.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    },
    async submit() {
      await React.act(async () =>
        container
          .querySelector("form")
          .dispatchEvent(new SubmitEvent("submit", { bubbles: true, cancelable: true })),
      );
    },
    async dispose() {
      await React.act(async () => reactRoot.unmount());
      container.remove();
    },
  };
}

test("Notes create mounts the real shared STANDARD editor and submits only canonical rich JSON", async () => {
  const view = await mount(NotesForm, {
    organisation,
    mode: "create",
    record: null,
    permissions: all,
  });
  try {
    assert.equal(view.container.querySelector("[data-profile=standard]") !== null, true);
    assert.match(view.container.textContent, /Interne notitie \(optioneel\)/);
    assert.match(view.container.textContent, /Maximaal 4000 tekens/);
    await view.type("notes-title", "Test gedeelde editor");
    const editor = view.editor();
    await React.act(async () =>
      editor.commands.setContent("<h2>Welkom é</h2><p><strong>二</strong></p>"),
    );
    await view.submit();
    const request = view.environment.requests[0];
    assert.equal(request.method, "post");
    assert.equal(request.data.title, "Test gedeelde editor");
    assert.equal(request.url, "/organisations/org-a/notes");
    assert.equal(request.data.internal_note_rich_text.schemaVersion, 1);
    assert.equal(request.data.internal_note, undefined);
    assert.equal(request.data.version, undefined);
    assert.match(request.data.idempotency_key, /^[0-9a-f-]{36}$/);
    assert.equal(richTextToPlainText(request.data.internal_note_rich_text), "Welkom é\n二");
  } finally {
    await view.dispose();
  }
});

test("Notes legacy edit previews plain text locally, preserves title-only storage and sends rich only after a note change", async () => {
  const view = await mount(NotesForm, { organisation, mode: "edit", record, permissions: all });
  try {
    assert.equal(
      richTextToPlainText(canonicalizeEditorDocument(view.editor().getJSON())),
      "Bestaand é\n\n二",
    );
    await view.type("notes-title", "Alleen de titel gewijzigd");
    await view.submit();
    assert.equal(view.environment.requests[0].data.internal_note_rich_text, undefined);
    assert.equal(view.environment.requests[0].data.title, "Alleen de titel gewijzigd");
    await React.act(async () => {
      view.editor().commands.setTextSelection(3);
      view.editor().commands.toggleBold();
      view.editor().commands.insertContent("nieuw");
    });
    const before = view.editor().state.selection.from;
    await view.render({
      organisation,
      mode: "edit",
      record: { ...record, internal_note: "oude late serverkopie" },
      permissions: all,
    });
    assert.equal(view.editor().state.selection.from, before);
    assert.match(view.editor().getText(), /nieuw/);
    await view.submit();
    const request = view.environment.requests[1];
    assert.equal(request.method, "patch");
    assert.equal(request.url, "/organisations/org-a/notes/record-a");
    assert.equal(request.data.version, 7);
    assert.equal(request.data.internal_note, undefined);
    assert.equal(request.data.internal_note_rich_text.schemaVersion, 1);
  } finally {
    await view.dispose();
  }
});

test("Notes write-only actors never see or resubmit unread content and untouched title updates preserve it", async () => {
  const privateRecord = {
    ...record,
    internal_note: "PRIVATE_UNREAD_PLAIN",
    internal_note_rich_text: plainTextToRichText("PRIVATE_UNREAD_RICH"),
  };
  const permissions = { ...all, note_read: false };
  const view = await mount(NotesForm, {
    organisation,
    mode: "edit",
    record: privateRecord,
    permissions,
  });
  try {
    assert.equal(view.editor().getText(), "");
    assert.doesNotMatch(
      view.container.textContent + JSON.stringify(view.environment.form.data),
      /PRIVATE_UNREAD/,
    );
    await view.type("notes-title", "Titel zonder leesrecht gewijzigd");
    await view.submit();
    assert.equal(view.environment.requests[0].data.internal_note_rich_text, undefined);
    assert.equal(view.environment.requests[0].data.title, "Titel zonder leesrecht gewijzigd");
    await React.act(async () => view.editor().commands.insertContent("Nieuwe inhoud"));
    await view.submit();
    assert.equal(
      richTextToPlainText(view.environment.requests[1].data.internal_note_rich_text),
      "Nieuwe inhoud",
    );
    assert.doesNotMatch(JSON.stringify(view.environment.requests), /PRIVATE_UNREAD/);
  } finally {
    await view.dispose();
  }
});

test("Notes current read-grant revocation removes previously readable editor content and keeps title-only updates untouched", async () => {
  const privateRecord = { ...record, internal_note: "PRIVATE_PREVIOUSLY_READ" };
  const view = await mount(NotesForm, {
    organisation,
    mode: "edit",
    record: privateRecord,
    permissions: all,
  });
  try {
    assert.equal(view.editor().getText(), "PRIVATE_PREVIOUSLY_READ");
    await view.render({
      organisation,
      mode: "edit",
      record: privateRecord,
      permissions: { ...all, note_read: false },
    });
    assert.equal(view.editor().getText(), "");
    assert.doesNotMatch(
      view.container.textContent + JSON.stringify(view.environment.form.data),
      /PRIVATE_PREVIOUSLY_READ/,
    );
    await view.submit();
    assert.equal(view.environment.requests[0].data.internal_note_rich_text, undefined);
  } finally {
    await view.dispose();
  }
});

test("Notes detail/read-only forms use the real safe viewer, legacy fallback and current field-read permissions", async () => {
  const rich = plainTextToRichText("Veilig <script>tekst</script>");
  rich.content.content[0].content[0].marks = [{ type: "bold" }];
  for (const component of [NotesShow, NotesForm]) {
    const view = await mount(component, {
      organisation,
      mode: "edit",
      record: { ...record, internal_note_rich_text: rich },
      permissions: { ...all, note_write: false },
    });
    try {
      assert.ok(view.container.querySelector("[data-slot=rich-text-viewer] strong"));
      assert.equal(view.container.querySelector("script"), null);
      assert.equal(view.container.querySelector(".tiptap"), null);
      await view.render({
        organisation,
        mode: "edit",
        record,
        permissions: { ...all, note_write: false },
      });
      assert.match(view.container.textContent, /Bestaand é\n\n二/);
      await view.render({
        organisation,
        mode: "edit",
        record: {
          ...record,
          internal_note: "PRIVATE_UNREAD_PLAIN",
          internal_note_rich_text: plainTextToRichText("PRIVATE_UNREAD_RICH"),
        },
        permissions: { ...all, note_read: false, note_write: false },
      });
      assert.doesNotMatch(view.container.textContent, /PRIVATE_UNREAD/);
      assert.equal(view.container.querySelector("[data-slot=rich-text-viewer]"), null);
    } finally {
      await view.dispose();
    }
  }
});

test("Notes 4000-character projection and editor validity block submission while server errors preserve input", async () => {
  const view = await mount(NotesForm, {
    organisation,
    mode: "create",
    record: null,
    permissions: all,
  });
  try {
    await view.type("notes-title", "Validatietest");
    await React.act(async () =>
      view.editor().commands.setContent(plainTextToRichText("a".repeat(4001)).content),
    );
    assert.match(view.container.textContent, /maximaal 4000 tekens/);
    assert.equal(view.container.querySelector("button[type=submit]").disabled, true);
    await view.submit();
    assert.equal(view.environment.requests.length, 0);
    await React.act(async () =>
      view.editor().commands.setContent(plainTextToRichText("a".repeat(50001)).content),
    );
    await view.submit();
    assert.equal(view.environment.requests.length, 0);
    await React.act(async () =>
      view.editor().commands.setContent(plainTextToRichText("Hersteld é").content),
    );
    view.environment.outcomes.push({ internal_note_rich_text: "Synthetische API-validatiefout" });
    await view.submit();
    assert.equal(view.environment.requests.length, 1);
    assert.match(view.container.textContent, /Synthetische API-validatiefout/);
    assert.equal(view.editor().getText(), "Hersteld é");
  } finally {
    await view.dispose();
  }
});

test("Notes remounts for the current organisation/record and never submits another tenant target", async () => {
  const view = await mount(NotesForm, { organisation, mode: "edit", record, permissions: all });
  try {
    const previous = view.editor();
    await React.act(async () => previous.commands.insertContent("Organisatie A wijziging"));
    const nextOrganisation = { id: "org-b", name: "Testorganisatie B" };
    const nextRecord = {
      ...record,
      organisation_id: "org-b",
      public_id: "record-b",
      internal_note: "B inhoud",
      version: 9,
    };
    await view.render({
      organisation: nextOrganisation,
      mode: "edit",
      record: nextRecord,
      permissions: all,
    });
    assert.notEqual(view.editor(), previous);
    assert.equal(view.editor().getText(), "B inhoud");
    await view.submit();
    assert.equal(view.environment.requests[0].url, "/organisations/org-b/notes/record-b");
    assert.equal(view.environment.requests[0].data.version, 9);
    assert.equal(view.environment.requests[0].data.internal_note_rich_text, undefined);
  } finally {
    await view.dispose();
  }
});

const click = async (target) => {
  assert.ok(target);
  await React.act(async () => target.click());
};

test("Memo keeps title search server-wide, totals page-local and the archive separate", async () => {
  const data = Array.from({ length: 8 }, (_, i) => ({
    ...record, public_id: "note-" + i, title: "Kamp " + i,
    version: i === 0 ? 1 : 3, internal_note: "NOT_FOR_LIST",
  }));
  const records = { data, links: { next: "a+b=/", previous: null } };
  const props = { organisation, records, permissions: all, filters: { search: "Kamp", status: "active" } };
  const view = await mount(NotesIndex, props);
  const el = (selector) => view.container.querySelector(selector);
  try {
    assert.equal(el('[aria-label="Notities · 8"]').getAttribute("aria-pressed"), "true");
    assert.ok(el('a[href="/organisations/org-a/notes/create"]'));
    assert.equal(view.container.querySelectorAll("section[aria-label=Notities] li").length, 6);
    assert.doesNotMatch(view.container.textContent, /NOT_FOR_LIST/);
    await click(el('[aria-label^="Volgende ·"]'));
    assert.equal(view.container.querySelectorAll("section[aria-label=Notities] li").length, 2);
    await click(el('[aria-label="Eerste versie · 1"]'));
    assert.equal(el("section[aria-label=Notities] li a").getAttribute("href"), "/organisations/org-a/notes/note-0");
    assert.equal(view.container.querySelectorAll("section[aria-label=Notities] li").length, 1);
    await click(el('[aria-label="Herwerkt · 7"]'));
    assert.equal(view.container.querySelectorAll("section[aria-label=Notities] li").length, 6);
    assert.equal(el("section[aria-label=Notities] li h3").textContent, "Kamp 1");
    await view.type("notes-search", "Kamp & bos");
    await view.submit();
    assert.deepEqual(view.environment.requests[0], {
      method: "get", url: "/organisations/org-a/notes", data: { search: "Kamp & bos", status: "active" },
    });
    const next = new URL(el('nav[aria-label="Notitiepagina’s"] a').href);
    assert.equal(next.searchParams.get("search"), "Kamp");
    assert.equal(next.searchParams.get("cursor"), "a+b=/");
    await view.render({ ...props, filters: { search: "", status: "archived" },
      records: { data: [{ ...record, status: "archived" }], links: {} } });
    assert.equal(el('input[type="search"]').value, "");
    assert.equal(el('[aria-label="Notities · 1"]').getAttribute("aria-pressed"), "true");
    assert.ok(el('section[aria-label="Archief"]'));
    assert.equal(el('a[href$="/create"]'), null);
    await view.render({ ...props, permissions: { ...all, create: false }, records: { data: [], links: {} } });
    assert.match(view.container.textContent, /Geen notities gevonden/);
    assert.equal(el('a[href$="/create"]'), null);
  } finally {
    await view.dispose();
  }
});

test("Memo filters by inclusive local date, sorts the page and resets without editing the source", async () => {
  const day = (n) => new Date(2026, 9, n, 23, 45).toISOString();
  const data = ["Zaal", "Bos", "Afwas"].map((title, i) => ({
    ...record, title, public_id: "p" + i, updated_at: day(i === 2 ? 11 : 12),
  }));
  const view = await mount(NotesIndex, { organisation, permissions: all, records: { data, links: {} } });
  const button = (label) => [...document.querySelectorAll("button")].find(b => b.textContent === label);
  const titles = () => [...view.container.querySelectorAll("section[aria-label=Notities] li h3")].map(e => e.textContent);
  try {
    await click(button("Filters"));
    const dialog = document.querySelector('[role="dialog"]');
    assert.ok(dialog);
    for (const input of dialog.querySelectorAll('input[type="date"]')) {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      await React.act(async () => {
        set.call(input, "2026-10-12");
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    }
    await React.act(async () => {
      const select = dialog.querySelector("select");
      select.value = "title";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await click(button("Toepassen"));
    assert.deepEqual(titles(), ["Bos", "Zaal"]);
    assert.match(view.container.textContent, /2 van 3 gevonden/);
    assert.ok(view.container.querySelector('[aria-label="Herwerkt · 2"]'));
    await click(button("Toon alles"));
    assert.deepEqual(titles(), ["Zaal", "Bos", "Afwas"]);
    assert.deepEqual(view.environment.requests, []);
  } finally {
    await view.dispose();
  }
});

test("Memo puts metadata behind a dialog and protects archived and restricted notes", async () => {
  const permissions = { ...all, archive: true };
  const view = await mount(NotesShow, { organisation, record, permissions });
  const button = (label) => [...document.querySelectorAll("button")].find(b => b.textContent === label);
  try {
    assert.doesNotMatch(view.container.textContent, /Notitie-ID/);
    await click(button("Gegevens"));
    const dialog = document.querySelector('[role="dialog"]');
    assert.match(dialog.textContent, /Notitie-IDrecord-a/);
    await click(dialog.querySelector("button"));
    assert.ok(view.container.querySelector('a[href$="/edit"]'));
    await click(button("Archiveren"));
    assert.ok(button("Ja, archiveren"));
    await click(button("Annuleren"));
    assert.deepEqual(view.environment.requests, []);
    await view.render({ organisation, permissions: { ...permissions, note_read: false },
      record: { ...record, status: "archived", internal_note: "NOT_FOR_DISPLAY" } });
    assert.equal(view.container.querySelector('a[href$="/edit"]'), null);
    assert.ok(view.container.querySelector('a[href$="?status=archived"]'));
    assert.doesNotMatch(view.container.textContent, /NOT_FOR_DISPLAY/);
    assert.equal(button("Archiveren"), undefined);
    await view.render({ organisation, permissions: all, record });
    assert.equal(button("Archiveren"), undefined);
    await view.render({ organisation, permissions, record });
    await click(button("Archiveren"));
    await click(button("Ja, archiveren"));
    assert.deepEqual(view.environment.requests, [
      { method: "delete", url: "/organisations/org-a/notes/record-a", data: { version: 7 } },
    ]);
  } finally {
    await view.dispose();
  }
});

const Knowledge = loadSource(path.join(root, "packages/notes/resources/js/pages/knowledge.tsx")).default;

function assertKnowledgeWidth(view) {
  assert.ok(view.container.firstElementChild.matches(".w-full.min-w-0.max-w-none"));
}

test("Memo knowledge keeps its width across empty tasks and search, and hides the archive when access changes", async (t) => {
  const base = "/organisations/org-a/notes";
  const locationDescriptor = Object.getOwnPropertyDescriptor(globalThis, "location");
  const originalUrl = dom.window.location.href;
  dom.window.history.replaceState(null, "", base);
  Object.defineProperty(globalThis, "location", { value: dom.window.location, configurable: true });
  t.after(() => {
    if (locationDescriptor) Object.defineProperty(globalThis, "location", locationDescriptor);
    else delete globalThis.location;
    dom.window.history.replaceState(null, "", originalUrl);
  });
  let level = 3;
  const requests = [];
  t.mock.method(globalThis, "fetch", async (target, options) => {
    const url = new URL(target, dom.window.location.href);
    requests.push([options.method, url.pathname, url.searchParams.get("q")]);
    return Response.json({ page: null, items: [], hits: [],
      actor: { level, archive: level === 3, create: false, publish: false, options: {} } });
  });
  const view = await mount(Knowledge, { organisation });
  const task = (label) => [...view.container.querySelectorAll('nav[aria-label="Kennisbank"] button')]
    .find(button => button.textContent.trim() === label);
  try {
    assertKnowledgeWidth(view);
    assert.ok(task("Archief"));
    assert.equal(view.container.querySelector('a[href="' + base + '?status=active"]').textContent.trim(), "Notities");
    for (const label of ["Favorieten", "Recent bekeken"]) {
      await click(task(label));
      assert.equal(task(label).getAttribute("aria-pressed"), "true");
      assertKnowledgeWidth(view);
    }
    assert.equal(task("Favorieten").getAttribute("aria-pressed"), "false");
    const form = view.container.querySelector('form[role="search"]');
    const input = form.querySelector('input[aria-label="Zoek in kennisbank"]');
    const submit = form.querySelector("button");
    assert.equal(submit.textContent.trim(), "Zoeken");
    assert.ok(submit.matches(".shrink-0.whitespace-nowrap"));
    await React.act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "Bos & veld");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    level = 1;
    await click(submit);
    assert.deepEqual(requests.at(-1), ["GET", base + "/pages", "Bos & veld"]);
    assert.match(view.container.textContent, /Geen gepubliceerde pagina/);
    assert.equal(task("Archief"), undefined);
    assertKnowledgeWidth(view);
  } finally {
    await view.dispose();
  }
});

test("Memo knowledge edits the actual article, keeps unsaved content on conflict and clears revoked pages", async () => {
  const previous = globalThis.fetch;
  const locationDescriptor = Object.getOwnPropertyDescriptor(globalThis, "location");
  const url = "/organisations/org-a/notes/knowledge/page-a";
  dom.window.history.replaceState(null, "", url);
  Object.defineProperty(globalThis, "location", {value: dom.window.location, configurable: true});
  const requests = [];
  const page = {
    id: "page-a", title: "Afwas", parent: null, level: 2, version: 3, live: true,
    article: plainTextToRichText("De vaatwasser"), author: 1, date: record.updated_at,
  };
  let status = 412;
  globalThis.fetch = async (target, options) => {
    if (options.method === "GET") {
      assert.equal(target, "/organisations/org-a/notes/pages?id=page-a");
      return Response.json({page, items:[page], actor:{level:2, create:true, publish:false, options:{}}, hits:[]});
    }
    const data = JSON.parse(options.body);
    if (data.action === "seen") return Response.json({});
    requests.push({target, data, headers:options.headers});
    return Response.json({}, {status});
  };
  const view = await mount(Knowledge, {organisation});
  async function click(label) {
    const button = [...view.container.querySelectorAll("button")].find(b => b.textContent.trim() === label);
    assert.ok(button, label);
    await React.act(async () => button.click());
  }
  try {
    assert.match(view.container.textContent, /De vaatwasser/);
    assert.doesNotMatch(view.container.textContent, /Publiceren|Wie heeft toegang/);
    await click("Bewerken");
    assertKnowledgeWidth(view);
    assert.ok(view.container.querySelector('[data-slot="compact-editor-toolbar"]'));
    assert.equal(view.container.querySelector('[aria-label="Editorlint"]'), null);
    await React.act(async () => view.editor().commands.setContent("<h2>Werkwijze</h2><p>Nieuwe instructie</p>"));
    await click("Voorbeeld bekijken");
    assert.match(view.container.textContent, /Nieuwe instructie/);
    await click("Verder bewerken");
    await click("Concept opslaan");
    assert.equal(requests[0].headers["If-Match"], '"3"');
    assert.equal(requests[0].data.action, "save");
    assert.equal(richTextToPlainText(requests[0].data.article), "Werkwijze\nNieuwe instructie");
    assert.match(view.container.textContent, /versie is gewijzigd/);
    assert.match(view.editor().getText(), /Nieuwe instructie/);
    status = 403;
    await click("Concept opslaan");
    assert.doesNotMatch(view.container.textContent, /Nieuwe instructie|Afwas|De vaatwasser/);
    assert.match(view.container.textContent, /niet meer beschikbaar/);
  } finally {
    await view.dispose();
    globalThis.fetch = previous;
    if (locationDescriptor) Object.defineProperty(globalThis, "location", locationDescriptor);
    else delete globalThis.location;
    dom.window.history.replaceState(null, "", "/");
  }
});
