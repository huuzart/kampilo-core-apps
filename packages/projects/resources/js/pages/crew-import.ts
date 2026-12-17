export type ImportRow = { line: number; contactId?: string; name?: string };

const maxBytes = 2 * 1024 * 1024;
const invalid = () =>
  new Error("Gebruik een geldig CSV- of XLSX-bestand met de kolom Naam of Contact-ID.");
const decoder = new TextDecoder("utf-8", { fatal: true });

type SourceLine = { line: number; cells: string[] };

function csv(text: string): SourceLine[] {
  const delimiter = text.split(/\r?\n/, 1)[0].includes(";") ? ";" : ",";
  const rows: SourceLine[] = [];
  let line = 1;
  let start = 1;
  let row: string[] = [];
  let value = "";
  let quoted = false;
  for (let index = 0; index <= text.length; index++) {
    const char = text[index];
    if (char === '"') {
      if (quoted && text[index + 1] === '"') {
        value += '"';
        index++;
      } else {
        quoted = !quoted;
      }
    } else if (char === undefined || (!quoted && ["\r", "\n", delimiter].includes(char))) {
      row.push(value.trim());
      value = "";
      if (char !== delimiter) {
        if (row.some((cell) => cell.trim())) rows.push({ line: start, cells: row });
        start = ++line;
        row = [];
        if (char === "\r" && text[index + 1] === "\n") index++;
      }
    } else {
      if (char === "\n" || (char === "\r" && text[index + 1] !== "\n")) line++;
      value += char;
    }
  }
  if (quoted) throw invalid();

  return rows;
}

function xml(data: Uint8Array): Document {
  const source = decoder.decode(data);
  if (/<!DOCTYPE/i.test(source)) throw invalid();
  const document = new DOMParser().parseFromString(source, "application/xml");
  if (document.querySelector("parsererror")) throw invalid();

  return document;
}

function elements(root: Document | Element, tag: string) {
  return Array.from(root.getElementsByTagNameNS("*", tag));
}

async function xlsx(data: ArrayBuffer): Promise<SourceLine[]> {
  const view = new DataView(data);
  const bytes = new Uint8Array(data);
  const u16 = (offset: number) => view.getUint16(offset, true);
  const u32 = (offset: number) => view.getUint32(offset, true);
  let footer = bytes.length - 22;
  while (footer >= Math.max(0, bytes.length - 65557) && u32(footer) !== 0x06054b50) footer--;
  if (footer < 0 || u32(footer) !== 0x06054b50 || u16(footer + 10) > 250) throw invalid();
  const count = u16(footer + 10);
  const files = new Map<string, { bytes: Uint8Array<ArrayBuffer>; method: number; size: number }>();
  let cursor = u32(footer + 16);
  for (let entry = 0; entry < count; entry++) {
    if (u32(cursor) !== 0x02014b50) throw invalid();
    const length = u16(cursor + 28);
    const name = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + length));
    const method = u16(cursor + 10);
    const compressed = u32(cursor + 20);
    const size = u32(cursor + 24);
    const local = u32(cursor + 42);
    cursor += 46 + length + u16(cursor + 30) + u16(cursor + 32);
    if (
      !/^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[a-zA-Z0-9_-]+\.xml)$/.test(
        name,
      )
    ) {
      continue;
    }
    if (u32(local) !== 0x04034b50 || size > maxBytes || files.has(name)) throw invalid();
    const start = local + 30 + u16(local + 26) + u16(local + 28);
    if (start + compressed > footer) throw invalid();
    files.set(name, { bytes: bytes.slice(start, start + compressed), method, size });
  }

  async function read(name: string) {
    const file = files.get(name);
    if (!file) throw invalid();
    if (file.method === 0 && file.bytes.byteLength === file.size) return xml(file.bytes);
    if (file.method !== 8) throw invalid();
    const reader = new Blob([file.bytes])
      .stream()
      .pipeThrough(new DecompressionStream("deflate-raw"))
      .getReader();
    const output = new Uint8Array(file.size);
    let offset = 0;
    try {
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        if (offset + part.value.byteLength > output.byteLength) throw invalid();
        output.set(part.value, offset);
        offset += part.value.byteLength;
      }
    } finally {
      await reader.cancel();
    }
    if (offset !== file.size) throw invalid();

    return xml(output);
  }

  const workbook = await read("xl/workbook.xml");
  const sheet = elements(workbook, "sheet")[0];
  const relationship = sheet?.getAttributeNS(
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
    "id",
  );
  const relationships = await read("xl/_rels/workbook.xml.rels");
  const target = elements(relationships, "Relationship")
    .find((item) => item.getAttribute("Id") === relationship)
    ?.getAttribute("Target");
  if (!target) throw invalid();
  const worksheet = await read(target.startsWith("/") ? target.slice(1) : "xl/" + target);
  const shared = files.has("xl/sharedStrings.xml")
    ? elements(await read("xl/sharedStrings.xml"), "si").map((item) =>
        elements(item, "t")
          .map((part) => part.textContent ?? "")
          .join(""),
      )
    : [];
  const rows = elements(worksheet, "row");
  let previous = 0;
  return rows.flatMap((row): SourceLine[] => {
    const line = Number(row.getAttribute("r") ?? previous + 1);
    if (!Number.isSafeInteger(line) || line <= previous || line > 1048576) throw invalid();
    previous = line;
    let formula = false;
    const result: string[] = [];
    for (const cell of elements(row, "c")) {
      const column = cell.getAttribute("r")?.match(/^[A-Z]+/)?.[0];
      if (!column || column.length > 2) continue;
      const index =
        [...column].reduce((value, char) => value * 26 + char.charCodeAt(0) - 64, 0) - 1;
      const value = elements(cell, "v")[0]?.textContent ?? "";
      const type = cell.getAttribute("t");
      if (elements(cell, "f").length > 0) {
        formula = true;
        continue;
      }
      result[index] = type === "s"
        ? (shared[Number(value)] ?? "")
        : type === "inlineStr"
          ? elements(cell, "t")
              .map((part) => part.textContent ?? "")
              .join("")
          : value;
    }

    // Ignore truly empty worksheet rows. Never turn a formula into an identity.
    if (formula) return [{ line, cells: [] }];
    return result.some((cell) => cell.trim()) ? [{ line, cells: result }] : [];
  });
}

export async function parseCrewImport(file: File): Promise<ImportRow[]> {
  if (file.size > maxBytes) throw new Error("Kies een bestand van maximaal 2 MB.");
  const data = await file.arrayBuffer();
  let rows: SourceLine[];
  if (/\.xlsx$/i.test(file.name)) {
    rows = await xlsx(data).catch((error: unknown) => {
      throw error instanceof RangeError ? invalid() : error;
    });
  } else if (/\.csv$/i.test(file.name)) {
    rows = csv(decoder.decode(data).replace(/^\uFEFF/, ""));
  } else {
    throw invalid();
  }
  const header = (rows.shift()?.cells ?? []).map((name) =>
    name
      .trim()
      .toLowerCase()
      .replace(/[\s_-]/g, ""),
  );
  const id = header.findIndex((column) => ["contactid", "persoonsid"].includes(column));
  const name = header.findIndex((column) => ["naam", "volledigenaam"].includes(column));
  const first = header.indexOf("voornaam");
  const last = header.indexOf("achternaam");
  if (id < 0 && name < 0 && (first < 0 || last < 0)) throw invalid();
  if (rows.length < 1 || rows.length > 500)
    throw new Error("Importeer 1 tot 500 personen per bestand.");

  return rows.map(({ line, cells: row }) => ({
    line,
    contactId: row[id]?.trim() || undefined,
    name:
      row[name]?.trim() || [row[first], row[last]].filter(Boolean).join(" ").trim() || undefined,
  }));
}
