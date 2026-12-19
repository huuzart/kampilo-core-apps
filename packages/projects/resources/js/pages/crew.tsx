import { ModulePages, ModulePanel, ModuleTotals } from "@kampilo/ui/components/module-overview";
import { UsersRound, UserRoundMinus, UserRoundCheck } from "lucide-react";
import { Link, router } from "@inertiajs/react";
import { Button } from "@kampilo/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@kampilo/ui/components/dialog";
import { Input } from "@kampilo/ui/components/input";
import { useRef, useState, type FormEvent } from "react";
import { parseCrewImport } from "./crew-import";
import { crewError, crewRequest } from "./crew-request";
import { Screen, projectLayout, type ScreenProps } from "./shared";

type App = { id: string; name: string; change: boolean };
type Participant = {
  id: string;
  contactId: string;
  contactHref?: string;
  name: string;
  version: number;
  apps: string[];
  archived: boolean;
  available: boolean;
  startsOn: string | null;
  endsOn: string | null;
};
type Filters = {
  app?: string;
  search?: string;
  participation?: string;
  date?: string;
  archived?: boolean | string;
  after?: string;
};
type Person = { id: string; name: string };
type SourceRow = { line?: number; contactId?: string; name?: string };
type Preview = {
  row: number;
  line?: number | null;
  sourceName: string;
  name: string;
  contactId: string | null;
  matches: Person[];
  archive?: Pick<Participant, "id" | "version" | "startsOn" | "endsOn">;
  status: "new" | "archived" | "existing" | "duplicate" | "invalid" | "conflict";
};
type Props = {
  organisation: ScreenProps["organisation"];
  project: { id: string; name: string; archived: boolean; startsOn?: string | null; endsOn?: string | null };
  items: Participant[];
  total: number;
  plannedTotal: number | null;
  appTotal: number | null;
  next: string | null;
  apps: App[];
  activeApp: string | null;
  sourceApp: string | null;
  path: string;
  filters: Filters;
  returnHref: string;
  returnName: string;
  canAdd: boolean;
  canLookup: boolean;
  canGroups: boolean;
  canProject: boolean;
  contactUrl: string | null;
};

const previewLabels = {
  new: "Nieuw",
  existing: "Bestaat al",
  archived: "Gearchiveerd",
  duplicate: "Dubbel",
  invalid: "Ongeldig",
  conflict: "Naam en contact-ID verschillen",
};

function outsidePeriod(person: NonNullable<Preview["archive"]>, project: Props["project"]) {
  return [person.startsOn, person.endsOn].some((date) => date &&
    ((project.startsOn && date < project.startsOn) || (project.endsOn && date > project.endsOn)));
}

function CrewPage(props: Props) {
  const {
    organisation,
    project,
    items,
    total,
    appTotal,
    apps,
    activeApp,
    path,
    returnHref,
    returnName,
    filters,
  } = props;
  const [checked, setChecked] = useState<string[]>([]);
  const [notice, setNotice] = useState("");
  const [dialog, setDialog] = useState<"closed" | "open" | "paused">("closed");
  const addTrigger = useRef<HTMLButtonElement>(null);
  const periodTrigger = useRef<HTMLButtonElement | null>(null);
  const [period, setPeriod] = useState<Participant | null>(null);
  const [periodError, setPeriodError] = useState<{ field: "startsOn" | "endsOn"; message: string } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const app = apps.find((entry) => entry.id === activeApp);
  const archived = filters.archived === true || filters.archived === "1";
  const filter = (next: Filters) => {
    setChecked([]);
    setError("");
    router.get(path, { ...filters, after: undefined, ...next }, { preserveScroll: true });
  };
  const showParticipation = (participation: "all" | "out" | "in") =>
    filter({ app: activeApp ?? undefined, participation, search: undefined, date: undefined });
  const selectedParticipation = !filters.search && !filters.date ? filters.participation ?? "all" : null;
  const mutate = async (target: string, input: unknown) => {
    setBusy(true);
    setError("");
    try {
      await crewRequest(path + target, "PATCH", input);
      setChecked([]);
      setPeriod(null);
      router.reload();
    } catch (reason) {
      setError(crewError(reason));
    } finally {
      setBusy(false);
    }
  };
  const update = (rows: Participant[], enabled: boolean) => {
    if (!app || rows.length === 0) return;
    if (
      !enabled &&
      !window.confirm(
        "Uit " +
          app.name +
          " halen? Deelnemers blijven in het project. Eerdere gegevens blijven bewaard.",
      )
    )
      return;
    void mutate("/participation", {
      app: app.id,
      enabled,
      items: rows.map(({ id, version }) => ({ id, version })),
    });
  };
  const outsideProject = (person: Participant) => outsidePeriod(person, project);
  const archive = (person: Participant) => {
    if (
      !person.archived &&
      !window.confirm(
        "Uit project halen? De persoon telt niet meer mee in dit project. Historische gegevens blijven bewaard.",
      )
    )
      return;
    void mutate("/participants/" + person.id + "/archive", {
      version: person.version,
      archived: !person.archived,
    });
  };

  return (
    <Screen
      organisation={organisation}
      title="Crew"
      help="Bekijk wie bij dit project hoort en wie meetelt voor de gekozen app."
      action={
        <Button variant="outline" asChild>
          <Link href={returnHref}>Terug naar {returnName}</Link>
        </Button>
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">{project.name}</h2>
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {filters.date && props.plannedTotal != null && (
              <>{props.plannedTotal} gepland op {new Intl.DateTimeFormat("nl-BE", { day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(filters.date))} · </>
            )}
            {total} in dit project
            {appTotal !== null && app ? " · " + appTotal + " in " + app.name : ""}
          </p>
        </div>
        {props.canLookup && <Button ref={addTrigger} onClick={() => { setNotice(""); setDialog("open"); }}>
          Personen toevoegen
        </Button>}
      </div>
      {app && appTotal != null && !archived && (
        <ModuleTotals label={"Hele project · deelname aan " + app.name} totals={[
          { label: "In project", value: total, icon: UsersRound, tone: "primary",
            selected: selectedParticipation === "all", onSelect: () => showParticipation("all") },
          { label: "Doet niet mee", value: total - appTotal, icon: UserRoundMinus, tone: "attention",
            selected: selectedParticipation === "out", onSelect: () => showParticipation("out") },
          { label: "Doet mee", value: appTotal, icon: UserRoundCheck, tone: "ready",
            selected: selectedParticipation === "in", onSelect: () => showParticipation("in") },
        ]} />
      )}
      {notice && <p role="status">{notice}</p>}
      {project.archived && <p>Dit project is gearchiveerd. Je kunt de deelnemers bekijken.</p>}
      {props.canAdd && !props.canLookup && (
        <p>Personen toevoegen vereist ook het recht om Connect-contacten op te zoeken.</p>
      )}
      <form
        key={JSON.stringify(filters)}
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          filter({
            search: String(data.get("search") || "") || undefined,
            date: String(data.get("date") || "") || undefined,
            app: String(data.get("app") || "") || undefined,
            participation: data.get("app") ? String(data.get("participation") || "all") : "all",
          });
        }}
        className="flex flex-wrap items-end gap-3 rounded-xl border border-border-strong bg-card p-3 [&_label]:min-w-0 [&_label]:max-w-full [&_select]:min-w-0 [&_button]:whitespace-normal"
      >
        <label className="grid gap-1 text-sm">
          Zoeken op naam
          <Input name="search" defaultValue={filters.search} />
        </label>
        {apps.length > 0 && (
          <label className="grid gap-1 text-sm">
            App
            <select
              className="min-h-10 rounded-md border bg-background px-2"
              name="app"
              defaultValue={activeApp ?? ""}
            >
              {!props.sourceApp && <option value="">Alle deelnemers</option>}
              {apps.map((entry) => (
                <option value={entry.id} key={entry.id}>
                  {entry.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {apps.length > 0 && (
          <label className="grid gap-1 text-sm">
            Deelname
            <select
              className="min-h-10 rounded-md border bg-background px-2"
              name="participation"
              defaultValue={filters.participation ?? "all"}
            >
              <option value="all">Iedereen</option>
              <option value="in">Doet mee</option>
              <option value="out">Doet niet mee</option>
            </select>
          </label>
        )}
        <label className="grid gap-1 text-sm">
          Gepland op
          <Input type="date" name="date" defaultValue={filters.date} min={project.startsOn ?? undefined} max={project.endsOn ?? undefined} />
        </label>
        <Button type="submit" variant="outline">
          Filteren
        </Button>
        <Button
          type="button"
          variant="ghost"
          onClick={() => filter({ archived: archived ? undefined : "1" })}
        >
          {archived ? "Actieve deelnemers" : "Gearchiveerde deelnemers"}
        </Button>
      </form>
      {error && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-destructive">
          <p>{error}</p>
          <Button
            variant="outline"
            onClick={() => {
              setError("");
              router.reload();
            }}
          >
            Herladen
          </Button>
        </div>
      )}
      {app?.change && !archived && (
        <>
          <p id="crew-participation-help" className="text-sm text-muted-foreground">
            Dit bepaalt wie deelneemt aan de app. Je geeft hiermee geen toegang.
          </p>
          {checked.length > 0 && (
            <div className="flex flex-wrap gap-2 rounded-lg border bg-primary-subtle p-2">
              <details className="basis-full text-sm">
                <summary className="cursor-pointer font-semibold">{checked.length} gekozen over alle getoonde pagina’s</summary>
                <p className="max-h-28 overflow-auto break-words py-2">{items.filter((p) => checked.includes(p.id)).map((p) => p.name).join(" · ")}</p>
              </details>
              <Button variant="outline" type="button" disabled={busy} onClick={() => setChecked([])}>Selectie wissen</Button>
              <Button
                disabled={busy}
                variant="outline"
                onClick={() =>
                  update(
                    items.filter((person) => checked.includes(person.id)),
                    true,
                  )
                }
              >
                Selectie laten deelnemen
              </Button>
              <Button
                disabled={busy}
                variant="outline"
                onClick={() =>
                  update(
                    items.filter((person) => checked.includes(person.id)),
                    false,
                  )
                }
              >
                Selectie uit {app.name} halen
              </Button>
            </div>
          )}
        </>
      )}
      <ModulePanel title={archived ? "Gearchiveerde deelnemers" : "Deelnemers"}>
      {items.length === 0 ? (
        <p className="p-3">
          {archived
            ? "Er zijn geen gearchiveerde deelnemers die aan deze selectie voldoen."
            : "Er zijn geen deelnemers die aan deze selectie voldoen."}
        </p>
      ) : (
        <ModulePages label="Crew op deze pagina" items={items} size={6} key={JSON.stringify([filters, path, props.next])}>
            {(pageRows) => (
                <ul className="divide-y">
                  {pageRows.map((person) => (
                    <li
                      key={person.id}
                      className="grid min-w-0 grid-cols-1 gap-3 p-3 sm:flex sm:items-center sm:justify-between"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        {app?.change && !archived && (
                          <input
                            type="checkbox"
                            className="size-4 accent-primary"
                            aria-label={"Selecteer " + person.name}
                            checked={checked.includes(person.id)}
                            onChange={(event) =>
                              setChecked((old) =>
                                event.target.checked
                                  ? [...old, person.id]
                                  : old.filter((id) => id !== person.id),
                              )
                            }
                          />
                        )}
                        <div>
                          {person.available && person.contactHref ? (
                            <Link href={person.contactHref} className="font-medium text-primary underline-offset-4 hover:underline focus-visible:underline">
                              {person.name}<span className="sr-only"> in Connect bekijken</span>
                            </Link>
                          ) : <div className="font-medium">{person.name}</div>}
                          {(person.startsOn || person.endsOn) && (
                            <div className="text-sm text-muted-foreground">
                              {person.startsOn ?? "Begin project"} tot {person.endsOn ?? "Einde project"}
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {app && (
                          <label className="flex min-h-10 items-center gap-2 text-sm">
                            <input
                              type="checkbox"
                              role="switch"
                              className="size-4 accent-primary"
                              aria-describedby={
                                app.change && !archived ? "crew-participation-help" : undefined
                              }
                              checked={person.apps.includes(app.id)}
                              disabled={
                                !app.change ||
                                archived ||
                                busy ||
                                (!person.available && !person.apps.includes(app.id))
                              }
                              onChange={(event) => update([person], event.target.checked)}
                            />
                            Doet mee in {app.name}
                          </label>
                        )}
                        {props.canProject && !person.archived && (
                          <Button variant="ghost" size="sm" onClick={(event) => { periodTrigger.current = event.currentTarget; setPeriodError(null); setError(""); setPeriod(person); }}>
                            Periode wijzigen
                          </Button>
                        )}
                        {props.canProject && person.archived && outsideProject(person) && (
                          <div className="max-w-sm text-sm">
                            <p>Herstel van {person.name} valt buiten de projectperiode. Laat de deelname in het archief of wijzig eerst de projectdatums.</p>
                            <Link className="underline" href={"/organisations/" + organisation.id + "/projects/" + project.id + "/edit"}>
                              Projectperiode bekijken
                            </Link>
                          </div>
                        )}
                        {props.canProject && (
                          <Button
                            disabled={busy || (person.archived && (!person.available || outsideProject(person)))}
                            variant="outline"
                            size="sm"
                            onClick={() => archive(person)}
                          >
                            {person.archived ? "Herstellen" : "Uit project halen"}
                          </Button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
            )}
        </ModulePages>
      )}
      {props.next && (
        <div>
          <Button variant="outline" onClick={() => filter({ after: props.next ?? undefined })}>
            Volgende reeks deelnemers
          </Button>
        </div>
      )}
      </ModulePanel>
      {dialog !== "closed" && props.canLookup && <AddPeople key={path} props={props} open={dialog === "open"}
        restoreFocus={() => addTrigger.current?.focus()}
        pause={() => {
          setDialog("paused");
          setNotice("Selectie bewaard op dit scherm. Open Personen toevoegen om verder te gaan.");
        }}
        close={(added, skipped) => {
        setDialog("closed");
        if (added !== undefined) setNotice(added + " toegevoegd · " + skipped + " overgeslagen");
      }} />}
      {period && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setPeriod(null);
          }}
        >
          <DialogContent onCloseAutoFocus={(event) => {
            event.preventDefault();
            periodTrigger.current?.focus();
          }}>
            <DialogHeader>
              <DialogTitle>Periode wijzigen</DialogTitle>
              <DialogDescription>{period.name}</DialogDescription>
            </DialogHeader>
            {error && <p role="alert">{error}</p>}
            <form
              className="grid gap-3"
              noValidate
              onInput={() => { setPeriodError(null); setError(""); }}
              onSubmit={(event) => {
                event.preventDefault();
                const fields = event.currentTarget.elements;
                const start = fields.namedItem("startsOn") as HTMLInputElement;
                const end = fields.namedItem("endsOn") as HTMLInputElement;
                for (const input of [start, end]) {
                  const label = input === start ? "begindatum" : "einddatum";
                  let message = "";
                  if (input.validity.badInput) message = "Vul een geldige " + label + " in.";
                  else if (input.validity.rangeUnderflow) message = "De " + label + " mag niet vóór de start van het project liggen.";
                  else if (input.validity.rangeOverflow) message = "De " + label + " mag niet na het einde van het project liggen.";
                  else if (input === end && start.value && end.value && end.value < start.value) {
                    message = "De einddatum moet op of na de startdatum liggen.";
                  }
                  if (message) {
                    setPeriodError({ field: input === start ? "startsOn" : "endsOn", message });
                    input.focus();
                    return;
                  }
                }
                setPeriodError(null);
                void mutate("/participants/" + period.id + "/period", {
                  version: period.version,
                  startsOn: start.value || null,
                  endsOn: end.value || null,
                });
              }}
            >
              {(["startsOn", "endsOn"] as const).map((field) => (
                <div key={field} className="grid gap-1">
                  <label htmlFor={"crew-" + field}>{field === "startsOn" ? "Vanaf" : "Tot en met"}</label>
                  <Input id={"crew-" + field} type="date" name={field}
                    min={project.startsOn ?? undefined} max={project.endsOn ?? undefined}
                    defaultValue={period[field] ?? ""}
                    aria-invalid={periodError?.field === field}
                    aria-describedby={periodError?.field === field ? "crew-period-error" : undefined}
                  />
                  {periodError?.field === field && (
                    <p id="crew-period-error" className="text-sm text-destructive" role="alert">{periodError.message}</p>
                  )}
                </div>
              ))}
              <Button disabled={busy} type="submit">
                Bewaren
              </Button>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </Screen>
  );
}

function AddPeople({ props, open, close, pause, restoreFocus }: {
  props: Props;
  open: boolean;
  close: (added?: number, skipped?: number) => void;
  pause: () => void;
  restoreFocus: () => void;
}) {
  const [mode, setMode] = useState("people");
  const [search, setSearch] = useState("");
  const [results, setResults] = useState<Person[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [selected, setSelected] = useState<SourceRow[]>([]);
  const [apps, setApps] = useState<string[]>(props.sourceApp ? [props.sourceApp] : []);
  const [preview, setPreview] = useState<Preview[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [lookedUp, setLookedUp] = useState(false);
  const [previousId, setPreviousId] = useState<string | null>(null);
  const [nextPage, setNextPage] = useState<number | null>(null);

  const [pendingFile, setPendingFile] = useState<SourceRow[] | null>(null);
  const [fileError, setFileError] = useState(false);
  const [saving, setSaving] = useState(false);
  const revision = useRef(0);
  const submitting = useRef(false);

  // Every asynchronous reader owns one revision. Only the current one may publish results or reset busy.
  const invalidate = () => {
    revision.current++;
    setReturned("");
    setPreview(null);
    setError("");
    setBusy(false);
  };
  const run = async <T,>(read: () => Promise<T>, apply: (result: T) => void, file = false) => {
    const current = ++revision.current;
    setBusy(true);
    setError("");
    try {
      const result = await read();
      if (current === revision.current) apply(result);
    } catch (reason) {
      if (current !== revision.current) return;
      if (file) setFileError(true);
      setError(crewError(reason));
    } finally {
      if (current === revision.current) setBusy(false);
    }
  };
  const [returned, setReturned] = useState("");
  const [creating, setCreating] = useState<string | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);
  const leaveContact = () => {
    setCreating(null);
    setSavedId(null);
    setError("");
  };
  const createPerson = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting.current || !creating || !props.contactUrl || selected.length >= 500) return;
    const data = new window.FormData(event.currentTarget);
    submitting.current = true;
    setSaving(true);
    invalidate();
    let id = savedId;
    try {
      if (!id) {
        const created = await crewRequest<{ id: string }>(props.contactUrl, "POST", {
          kind: "person", idempotencyKey: creating,
          firstName: data.get("firstName"), lastName: data.get("lastName"),
          email: data.get("email"), phone: data.get("phone"), locale: data.get("locale"),
        });
        if (!created.id) throw new Error("Controleer of de persoon in Connect is opgeslagen.");
        id = created.id;
        setSavedId(id);
      }
      // Only a project-scoped preview may resolve the new contact for this selection.
      const { rows } = await crewRequest<{ rows: Preview[] }>(props.path + "/preview", "POST", {
        rows: [{ contactId: id }], apps,
      });
      const person = rows[0];
      if (person?.contactId !== id || !person.name || !["new", "existing"].includes(person.status)) {
        throw new Error("Controleer of deze persoon voor dit project beschikbaar is.");
      }
      const choice = { contactId: id, name: person.name };
      setSelected((old) => old.some((row) => row.contactId === choice.contactId) ? old : [...old, choice]);
      setReturned(person.name + " staat in de selectie. Controleer het voorbeeld om verder te gaan.");
      leaveContact();
    } catch (reason) {
      setError((id ? "Opgeslagen in Connect. Toevoegen aan de selectie is nog niet gelukt. " : "") + crewError(reason));
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  };

  const chooseFile = (file: File) => {
    invalidate();
    setPendingFile(null);
    setFileError(false);
    // Retain manual choices separately. A failed replacement can never resubmit a previous file.
    const manual = selected.filter((item) => item.line === undefined);
    setSelected(manual);
    void run(
      () => parseCrewImport(file),
      (rows) => {
        if (manual.length > 0) setPendingFile(rows);
        else setSelected(rows);
      },
      true,
    );
  };
  const lookup = (after?: string, pageNumber?: number, from = previousId) => {
    const query = new URLSearchParams(
      mode === "previous"
        ? from
          ? { previous: from }
          : { kind: "projects" }
        : { kind: mode, search },
    );
    if (after) query.set("after", after);
    if (pageNumber) query.set("page", String(pageNumber));
    return run(
      () => crewRequest<{ items: Person[]; next: string | null; nextPage?: number }>(
        props.path + "/candidates?" + query,
      ),
      (page) => {
        setResults(page.items);
        setNext(page.next);
        setNextPage(page.nextPage ?? null);
        setLookedUp(true);
      },
    );
  };
  const add = (people: Person[]) => {
    invalidate();
    setSelected((old) => [
      ...old,
      ...people
        .filter((person) => !old.some((row) => row.contactId === person.id))
        .map((person) => ({ contactId: person.id, name: person.name })),
    ]);
  };
  const remove = (index: number) => {
    invalidate();
    setSelected((old) => old.filter((_, position) => position !== index));
  };
  const peopleShown = mode === "people" || (mode === "previous" && !!previousId);
  const visibleIds = new Set(peopleShown ? results.map((person) => person.id) : []);
  const outside = selected.filter((item) => !item.contactId || !visibleIds.has(item.contactId)).length;
  const blocked = busy || saving || !!pendingFile || fileError || selected.length < 1 || selected.length > 500;
  const check = (event: FormEvent) => {
    event.preventDefault();
    if (blocked) return;
    invalidate();
    void run(
      () => crewRequest<{ rows: Preview[] }>(props.path + "/preview", "POST", { rows: selected, apps }),
      (result) => setPreview(result.rows),
    );
  };
  const canSubmit = !blocked && preview !== null && preview.length === selected.length &&
    preview.some((row) => row.status === "new") &&
    preview.every((row) => row.contactId && ["new", "existing", "duplicate"].includes(row.status));
  const confirm = async () => {
    if (!canSubmit || !preview || submitting.current) return;
    submitting.current = true;
    setSaving(true);
    setError("");
    try {
      const result = await crewRequest<{ added: number }>(props.path + "/participants", "POST", {
        contacts: preview.map((row) => row.contactId),
        rows: selected,
        apps,
      });
      close(result.added, selected.length - result.added);
      router.reload();
    } catch (reason) {
      setPreview(null);
      setError(crewError(reason) + " Controleer de selectie opnieuw.");
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  };
  const restore = async (row: Preview) => {
    const participant = row.archive;
    if (!participant || !props.canProject || submitting.current || busy || outsidePeriod(participant, props.project)) return;
    submitting.current = true;
    setSaving(true);
    invalidate();
    try {
      await crewRequest(props.path + "/participants/" + participant.id + "/archive", "PATCH", {
        version: participant.version, archived: false,
      });
      setSelected((old) => old.filter((_, index) => preview?.[index]?.contactId !== row.contactId));
      setReturned(row.name + " is hersteld met de vorige deelname.");
      router.reload();
    } catch (reason) {
      setError(crewError(reason) + " Controleer het voorbeeld opnieuw.");
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  };
  const resolve = (row: Preview, person: Person) => {
    invalidate();
    setSelected((old) => old.map((entry, index) =>
      index === row.row - 1 ? { ...entry, contactId: person.id, name: person.name } : entry,
    ));
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next || submitting.current) return;
        if (creating) return leaveContact();
        revision.current++;
        setBusy(false);
        setPreview(null);
        if (selected.length || pendingFile) pause();
        else close();
      }}
    >
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-2xl"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          restoreFocus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{creating ? "Nieuw contact in Connect" : "Personen toevoegen"}</DialogTitle>
          <DialogDescription>{props.project.name}</DialogDescription>
        </DialogHeader>
        {error && (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        )}
        {creating && (
          <form onSubmit={createPerson} className="grid gap-4">
            <p className="text-sm">Je maakt een persoon in Connect. Je bevestigt de deelname daarna apart in Crew.</p>
            <fieldset disabled={saving || !!savedId} className="grid gap-3 sm:grid-cols-2">
              <label className="grid gap-1 text-sm">Voornaam *<Input autoFocus required name="firstName" maxLength={100} /></label>
              <label className="grid gap-1 text-sm">Achternaam *<Input required name="lastName" maxLength={100} /></label>
              <label className="grid gap-1 text-sm">E-mailadres<Input type="email" name="email" maxLength={254} /></label>
              <label className="grid gap-1 text-sm">Telefoonnummer<Input type="tel" name="phone" maxLength={40} /></label>
              <label className="grid gap-1 text-sm">Taal
                <select name="locale" defaultValue="nl" className="min-h-10 rounded-md border bg-background px-2">
                  <option value="nl">Nederlands</option>
                  <option value="fr">Frans</option>
                  <option value="en">Engels</option>
                </select>
              </label>
            </fieldset>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={saving}>{savedId ? "Selectie opnieuw controleren" : "Opslaan en selecteren"}</Button>
              <Button type="button" disabled={saving} variant="outline" onClick={leaveContact}>Terug naar selectie</Button>
            </div>
          </form>
        )}
        <fieldset disabled={saving || !!creating} className={creating ? "hidden" : "grid min-w-0 gap-4"}>
          <label className="grid gap-1 text-sm">
            Bron
            <select
              className="min-h-10 rounded-md border bg-background px-2"
              value={mode}
              onChange={(event) => {
                invalidate();
                setPendingFile(null);
                setFileError(false);
                setMode(event.target.value);
                setResults([]);
                setNext(null);
                setNextPage(null);
                setSearch("");
                setPreviousId(null);
                setLookedUp(false);
              }}
            >
              <option value="people">Connect-contacten</option>
              {props.canGroups && <option value="groups">Connect-groep</option>}
              <option value="previous">Vorig project</option>
              <option value="file">CSV of XLSX</option>
            </select>
          </label>
          {mode === "file" ? (
            <label className="grid gap-1 text-sm">
              Bestand met Naam of Contact-ID
              <Input
                type="file"
                accept=".csv,.xlsx"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) chooseFile(file);
                  else invalidate();
                }}
              />
              {selected.some((row) => row.line !== undefined) && (
                <span>Een ander bestand vervangt de huidige bestandsregels.</span>
              )}
            </label>
          ) : mode === "previous" ? (
            <div>
              <Button
                disabled={busy}
                variant="outline"
                onClick={() => {
                  setPreviousId(null);
                  void lookup(undefined, undefined, null);
                }}
              >
                Kies een eerder project
              </Button>
            </div>
          ) : (
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                void lookup();
              }}
            >
              <label className="grid flex-1 gap-1 text-sm">
                Zoeken op naam
                <Input value={search} onChange={(event) => setSearch(event.target.value)} />
              </label>
              <Button disabled={busy} type="submit">
                Zoeken
              </Button>
            </form>
          )}
          {lookedUp && results.length === 0 && <p className="text-sm">Geen resultaten.</p>}
          {results.length > 0 && (
            <ul className="max-h-44 divide-y overflow-y-auto rounded-md border">
              {results.map((person) => {
                const index = peopleShown ? selected.findIndex((entry) => entry.contactId === person.id) : -1;
                return (
                <li key={person.id} className={"flex items-center justify-between gap-2 p-2 text-sm" + (index >= 0 ? " bg-muted" : "")}>
                  <span className="min-w-0 break-words">
                    {person.name}
                    {mode !== "groups" && (
                      <small className="block text-muted-foreground">{person.id}</small>
                    )}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy || saving}
                    aria-pressed={peopleShown ? index >= 0 : undefined}
                    aria-label={peopleShown ? (index >= 0 ? "Deselecteren " : "Selecteren ") + person.name : undefined}
                    onClick={() => {
                      if (index >= 0) remove(index);
                      else if (mode === "groups")
                        void run(
                          () => crewRequest<{ items: Person[] }>(
                            props.path + "/candidates?group=" + encodeURIComponent(person.id),
                          ),
                          (group) => add(group.items),
                        );
                      else if (mode === "previous" && !previousId) {
                        setPreviousId(person.id);
                        void lookup(undefined, undefined, person.id);
                      } else add([person]);
                    }}
                  >
                    {index >= 0 ? "Geselecteerd ✓ · Deselecteren" : mode === "groups" ? "Groep selecteren" : "Selecteren"}
                  </Button>
                </li>
                );
              })}
            </ul>
          )}
          {(next || nextPage) && (
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => void lookup(next ?? undefined, nextPage ?? undefined)}
            >
              Volgende resultaten
            </Button>
          )}
          {props.contactUrl && (
            <Button type="button" variant="outline" disabled={busy || !!pendingFile || fileError || selected.length >= 500}
              onClick={() => { invalidate(); setCreating(window.crypto.randomUUID()); }}>
              Nieuw contact in Connect
            </Button>
          )}
          {returned && <p role="status">{returned}</p>}
          {pendingFile && (
            <div className="grid gap-2 rounded-md border p-3">
              <p>{pendingFile.length} bestandsregels en {selected.length} eerder gekozen personen. Wat wil je behouden?</p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" disabled={selected.length + pendingFile.length > 500} onClick={() => {
                  invalidate();
                  setSelected([...selected, ...pendingFile]);
                  setPendingFile(null);
                }}>Selectie aanvullen</Button>
                <Button type="button" variant="outline" onClick={() => {
                  invalidate();
                  setSelected(pendingFile);
                  setPendingFile(null);
                }}>Selectie vervangen</Button>
              </div>
              {selected.length + pendingFile.length > 500 && <p>Maximaal 500 regels per controle.</p>}
            </div>
          )}
          <form className="grid gap-3" onSubmit={check}>
            {props.apps.some((app) => app.change) && (
              <fieldset className="grid gap-1">
                <legend className="font-medium">Deelname aan apps</legend>
                {props.apps
                  .filter((app) => app.change)
                  .map((app) => (
                    <label key={app.id} className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={apps.includes(app.id)}
                        disabled={busy || app.id === props.sourceApp}
                        onChange={(event) => {
                          setApps((old) =>
                            event.target.checked
                              ? [...old, app.id]
                              : old.filter((id) => id !== app.id),
                          );
                          invalidate();
                        }}
                      />
                      {app.name}
                    </label>
                  ))}
              </fieldset>
            )}
            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={blocked}>
                Voorbeeld controleren
              </Button>
              <Button
                variant="ghost"
                type="button"
                onClick={() => {
                  invalidate();
                  setSelected([]);
                  setPendingFile(null);
                  setFileError(false);
                }}
                disabled={busy || selected.length === 0}
              >
                Selectie wissen
              </Button>
              <span className="self-center text-sm" role="status">
                {selected.length} geselecteerd{peopleShown && lookedUp && outside > 0 ? " · " + outside + " buiten deze pagina" : ""}
              </span>
            </div>
            {selected.length > 0 && (
              <details className="text-sm">
                <summary className="cursor-pointer">Selectie bekijken en aanpassen</summary>
                <ol className="max-h-44 divide-y overflow-y-auto">
                  {selected.map((entry, index) => (
                    <li key={entry.line === undefined ? entry.contactId : "line-" + entry.line}
                      className="flex items-center justify-between gap-2 p-2">
                      <span className="min-w-0 break-words">
                        {entry.line !== undefined && "Regel " + entry.line + " · "}
                        {entry.name || entry.contactId}
                      </span>
                      <Button type="button" size="sm" variant="outline" disabled={busy || saving}
                        aria-label={"Uit selectie halen " + (entry.name || entry.contactId)}
                        onClick={() => remove(index)}>
                        Uit selectie halen
                      </Button>
                    </li>
                  ))}
                </ol>
              </details>
            )}
          </form>
          {preview && (
            <section className="grid gap-2" aria-label="Voorbeeldcontrole">
              <p className="text-sm">
                Appdeelname voor nieuwe deelnemers:{" "}
                {props.apps
                  .filter((app) => apps.includes(app.id))
                  .map((app) => app.name)
                  .join(", ") || "geen"}
                .
              </p>
              <p role="status">
                {Object.entries(previewLabels).map(([key, label]) => {
                  const count = preview.filter((row) => row.status === key).length;
                  return count ? count + " " + label.toLocaleLowerCase("nl-BE") : "";
                }).filter(Boolean).join(" · ")}
              </p>
              <ol className="max-h-64 divide-y overflow-y-auto rounded-md border">
                {preview.map((row) => (
                  <li key={row.row} className="grid gap-2 p-2 text-sm">
                    <div>
                      <strong>Regel {row.line ?? selected[row.row - 1]?.line ?? row.row}</strong>
                      {" · "}{previewLabels[row.status]}
                      {row.status !== "conflict" && <> · {row.name || "Onbekend contact"}</>}
                    </div>
                    {row.status === "conflict" && row.contactId && (
                      <>
                        <dl className="grid grid-cols-2 gap-3 break-words">
                          <div><dt>In het bestand</dt><dd className="font-semibold">{row.sourceName}</dd></div>
                          <div><dt>In Connect bij deze ID</dt><dd className="font-semibold">{row.name}</dd></div>
                        </dl>
                        <Button type="button" variant="outline" className="h-auto whitespace-normal"
                          onClick={() => resolve(row, { id: row.contactId!, name: row.name })}>
                          Gebruik {row.name}
                        </Button>
                      </>
                    )}
                    {row.status === "archived" && (
                      row.archive && props.canProject ? (
                        <>
                          <p>Vorige periode · {row.archive.startsOn ?? "Begin project"} t/m {row.archive.endsOn ?? "Einde project"}</p>
                          {outsidePeriod(row.archive, props.project) ? (
                            <p>De vorige periode valt buiten dit project. Controleer eerst de projectdatums.</p>
                          ) : (
                            <>
                              <p>Herstellen behoudt de eerdere appdeelname. De keuzes hierboven gelden alleen voor nieuwe deelnemers.</p>
                              <Button type="button" disabled={busy || saving} onClick={() => void restore(row)}>
                                Herstellen met vorige deelname
                              </Button>
                            </>
                          )}
                        </>
                      ) : <p>Vraag een projectbeheerder om deze deelname te herstellen.</p>
                    )}
                    {(row.status === "archived" || row.status === "invalid" || row.status === "conflict") && (
                      <Button type="button" size="sm" variant="ghost" onClick={() => remove(row.row - 1)}>Regel weglaten</Button>
                    )}
                    {row.matches.length > 0 && (
                      <label className="grid gap-1">
                        Kies het juiste contact
                        <select className="rounded border bg-background p-2" defaultValue="" onChange={(event) => {
                          const option = row.matches.find((person) => person.id === event.target.value);
                          if (option) resolve(row, option);
                        }}>
                          <option value="" disabled>Kies een persoon</option>
                          {row.matches.map((person) => (
                            <option key={person.id} value={person.id}>{person.name} ({person.id})</option>
                          ))}
                        </select>
                      </label>
                    )}
                  </li>
                ))}
              </ol>
              <Button disabled={!canSubmit} onClick={confirm}>Toevoegen bevestigen</Button>
            </section>
          )}
        </fieldset>
      </DialogContent>
    </Dialog>
  );
}

CrewPage.layout = projectLayout;
export default CrewPage;
