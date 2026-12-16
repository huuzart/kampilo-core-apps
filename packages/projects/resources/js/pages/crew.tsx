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
import { useState, type FormEvent } from "react";
import { parseCrewImport } from "./crew-import";
import { crewError, crewRequest } from "./crew-request";
import { Screen, projectLayout, type ScreenProps } from "./shared";

type App = { id: string; name: string; change: boolean };
type Participant = {
  id: string;
  contactId: string;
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
type SourceRow = { contactId?: string; name?: string };
type Preview = {
  row: number;
  name: string;
  contactId: string | null;
  matches: Person[];
  status: "new" | "existing" | "duplicate" | "invalid";
};
type Props = {
  organisation: ScreenProps["organisation"];
  project: { name: string; archived: boolean; startsOn?: string | null; endsOn?: string | null };
  items: Participant[];
  total: number;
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
  duplicate: "Dubbel",
  invalid: "Ongeldig",
};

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
  const [dialog, setDialog] = useState(false);
  const [period, setPeriod] = useState<Participant | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const app = apps.find((entry) => entry.id === activeApp);
  const archived = filters.archived === true || filters.archived === "1";
  const filter = (next: Filters) => {
    setChecked([]);
    setError("");
    router.get(path, { ...filters, after: undefined, ...next }, { preserveScroll: true });
  };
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
            {total} in dit project
            {appTotal !== null && app ? " · " + appTotal + " in " + app.name : ""}
          </p>
        </div>
        {props.canLookup && <Button onClick={() => setDialog(true)}>Personen toevoegen</Button>}
      </div>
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
        className="flex flex-wrap items-end gap-3"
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
          Aanwezig op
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
            <div className="flex flex-wrap gap-2">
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
      {items.length === 0 ? (
        <p>
          {archived
            ? "Er zijn geen gearchiveerde deelnemers die aan deze selectie voldoen."
            : "Er zijn geen deelnemers die aan deze selectie voldoen."}
        </p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {items.map((person) => (
            <li
              key={person.id}
              className="grid gap-3 p-3 sm:flex sm:items-center sm:justify-between"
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
                  <div className="font-medium">{person.name}</div>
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
                  <Button variant="ghost" size="sm" onClick={() => setPeriod(person)}>
                    Periode wijzigen
                  </Button>
                )}
                {props.canProject && (
                  <Button
                    disabled={busy || (person.archived && !person.available)}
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
      {props.next && (
        <div>
          <Button variant="outline" onClick={() => filter({ after: props.next ?? undefined })}>
            Volgende pagina
          </Button>
        </div>
      )}
      {dialog && <AddPeople props={props} close={() => setDialog(false)} />}
      {period && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setPeriod(null);
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Periode wijzigen</DialogTitle>
              <DialogDescription>{period.name}</DialogDescription>
            </DialogHeader>
            {error && <p role="alert">{error}</p>}
            <form
              className="grid gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                const data = new FormData(event.currentTarget);
                void mutate("/participants/" + period.id + "/period", {
                  version: period.version,
                  startsOn: data.get("startsOn") || null,
                  endsOn: data.get("endsOn") || null,
                });
              }}
            >
              <label className="grid gap-1">
                Vanaf
                <Input type="date" name="startsOn" defaultValue={period.startsOn ?? ""} />
              </label>
              <label className="grid gap-1">
                Tot en met
                <Input type="date" name="endsOn" defaultValue={period.endsOn ?? ""} />
              </label>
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

function AddPeople({ props, close }: { props: Props; close: () => void }) {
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

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (reason) {
      setError(crewError(reason));
    } finally {
      setBusy(false);
    }
  };
  const lookup = (after?: string, pageNumber?: number, from = previousId) =>
    run(async () => {
      const query = new URLSearchParams(
        mode === "previous"
          ? from
            ? { previous: from }
            : { kind: "projects" }
          : { kind: mode, search },
      );
      if (after) query.set("after", after);
      if (pageNumber) query.set("page", String(pageNumber));
      const page = await crewRequest<{ items: Person[]; next: string | null; nextPage?: number }>(
        props.path + "/candidates?" + query,
      );
      setResults(page.items);
      setNext(page.next);
      setNextPage(page.nextPage ?? null);
      setLookedUp(true);
    });
  const add = (people: Person[]) => {
    setPreview(null);
    setSelected((old) => [
      ...old,
      ...people
        .filter((person) => !old.some((row) => row.contactId === person.id))
        .map((person) => ({ contactId: person.id, name: person.name })),
    ]);
  };
  const check = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      const result = await crewRequest<{ rows: Preview[] }>(props.path + "/preview", "POST", {
        rows: selected,
        apps,
      });
      setPreview(result.rows);
    });
  };
  const confirm = () =>
    void run(async () => {
      const ids = (preview ?? []).flatMap((row) =>
        row.status === "new" && row.contactId ? [row.contactId] : [],
      );
      if (ids.length === 0) return;
      await crewRequest(props.path + "/participants", "POST", { contacts: ids, apps });
      close();
      router.reload();
    });

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Personen toevoegen</DialogTitle>
          <DialogDescription>{props.project.name}</DialogDescription>
        </DialogHeader>
        {error && (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        )}
        <label className="grid gap-1 text-sm">
          Bron
          <select
            className="min-h-10 rounded-md border bg-background px-2"
            value={mode}
            onChange={(event) => {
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
              disabled={busy}
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file)
                  void run(async () => {
                    setSelected(await parseCrewImport(file));
                    setPreview(null);
                  });
              }}
            />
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
            {results.map((person) => (
              <li key={person.id} className="flex items-center justify-between gap-2 p-2 text-sm">
                <span className="min-w-0 break-words">
                  {person.name}
                  {mode !== "groups" && (
                    <small className="block text-muted-foreground">{person.id}</small>
                  )}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => {
                    if (mode === "groups")
                      void run(async () => {
                        const group = await crewRequest<{ items: Person[] }>(
                          props.path + "/candidates?group=" + encodeURIComponent(person.id),
                        );
                        add(group.items);
                      });
                    else if (mode === "previous" && !previousId) {
                      setPreviousId(person.id);
                      void lookup(undefined, undefined, person.id);
                    } else add([person]);
                  }}
                >
                  {mode === "groups" ? "Groep selecteren" : "Selecteren"}
                </Button>
              </li>
            ))}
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
          <a className="text-sm underline" href={props.contactUrl} target="_blank" rel="noreferrer">
            Nieuw contact in Connect
          </a>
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
                      disabled={app.id === props.sourceApp}
                      onChange={(event) => {
                        setApps((old) =>
                          event.target.checked
                            ? [...old, app.id]
                            : old.filter((id) => id !== app.id),
                        );
                        setPreview(null);
                      }}
                    />
                    {app.name}
                  </label>
                ))}
            </fieldset>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy || selected.length < 1 || selected.length > 500}>
              Voorbeeld controleren
            </Button>
            <Button
              variant="ghost"
              type="button"
              onClick={() => {
                setSelected([]);
                setPreview(null);
              }}
              disabled={busy || selected.length === 0}
            >
              Selectie wissen
            </Button>
            <span className="self-center text-sm">{selected.length} geselecteerd</span>
          </div>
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
            <ol className="max-h-44 list-decimal divide-y overflow-y-auto rounded-md border pl-7">
              {preview.map((row) => (
                <li key={row.row} className="p-2 text-sm">
                  {row.name || "Onbekend contact"} · {previewLabels[row.status]}
                  {row.status === "invalid" && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setSelected((old) => old.filter((_, index) => index !== row.row - 1));
                        setPreview(null);
                      }}
                    >
                      Regel weglaten
                    </Button>
                  )}
                  {row.matches.length > 0 && (
                    <label className="grid gap-1">
                      Kies het juiste contact
                      <select
                        className="rounded border bg-background p-2"
                        defaultValue=""
                        onChange={(event) => {
                          const option = row.matches.find(
                            (person) => person.id === event.target.value,
                          );
                          if (!option) return;
                          setSelected((old) =>
                            old.map((entry, index) =>
                              index === row.row - 1
                                ? { contactId: option.id, name: option.name }
                                : entry,
                            ),
                          );
                          setPreview(null);
                        }}
                      >
                        <option value="" disabled>
                          Kies een persoon
                        </option>
                        {row.matches.map((person) => (
                          <option key={person.id} value={person.id}>
                            {person.name} ({person.id})
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                </li>
              ))}
            </ol>
            <Button
              disabled={
                busy ||
                preview.some((row) => row.status === "invalid") ||
                !preview.some((row) => row.status === "new")
              }
              onClick={confirm}
            >
              Toevoegen bevestigen
            </Button>
          </section>
        )}
      </DialogContent>
    </Dialog>
  );
}

CrewPage.layout = projectLayout;
export default CrewPage;
