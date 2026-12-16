import { Link, router } from "@inertiajs/react";
import { Button } from "@kampilo/ui/components/button";
import { Input } from "@kampilo/ui/components/input";
import { useState, type FormEvent } from "react";
import { kitchenRequest } from "./kitchen-request";
import { KitchenScreen } from "./shared";

const modes = {
  manual: "Alleen aantallen",
  crew: "Alleen Crew",
  "crew-extra": "Crew + extra eters",
};
type Mode = keyof typeof modes;
type Person = {
  id: string;
  name: string;
  startsOn: string | null;
  endsOn: string | null;
  eater: string | null;
  linked: boolean;
};
type Comparison = {
  preview: string;
  unlinked: number;
  changed: { meal: string; before: number | null; after: number | null; conflict: boolean }[];
};
type Props = {
  organisation: { id: string; name: string };
  project: { id: string; name: string; startsOn: string; endsOn: string };
  mode: Mode;
  version: number;
  people: Person[];
  times: Record<string, string>;
  extras: Record<string, number>;
  choices: Record<string, Record<string, boolean>>;
  path: string;
  unmatched: string[];
  canLink: boolean;
};

export default function CrewMeals({
  organisation,
  project,
  mode,
  version,
  people,
  times,
  extras,
  choices,
  path,
  unmatched,
  canLink,
}: Props) {
  const [selectedMode, setMode] = useState(mode);
  const [checked, setChecked] = useState<string[]>([]);
  const [comparison, setComparison] = useState<Comparison | null>(null);
  const [acknowledgeUnlinked, setAcknowledge] = useState(false);
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const [person, setPerson] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const slot = date ? (time ? date + ":" + time : date) : "default";
  const currentChoice = person && person in choices ? choices[person][slot] : undefined;
  const run = async (operation: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await operation();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "De actie kon niet worden uitgevoerd.");
    } finally {
      setBusy(false);
    }
  };
  const modeInput = {
    mode: selectedMode,
    version,
    links: people.flatMap((entry) =>
      checked.includes(entry.id) && entry.eater
        ? [{ participant: entry.id, eater: entry.eater }]
        : [],
    ),
  };
  const check = () =>
    void run(async () => {
      setAcknowledge(false);
      setComparison(await kitchenRequest<Comparison>(path + "/preview", "POST", modeInput));
    });
  const commit = () =>
    void run(async () => {
      if (!comparison) return;
      await kitchenRequest(path + "/mode", "PUT", {
        ...modeInput,
        preview: comparison.preview,
        acknowledgeUnlinked,
      });
      setChecked([]);
      setComparison(null);
      router.reload();
    });
  const saveSlot = (event: FormEvent<HTMLFormElement>, kind: "extras" | "attendance") => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const value = data.get(kind === "extras" ? "amount" : "present");
    const change =
      kind === "extras"
        ? { amount: value === "" ? null : Number(value) }
        : { participant: person, present: value === "" ? null : value === "yes" };
    void run(async () => {
      await kitchenRequest(path + "/" + kind, "PUT", {
        ...change,
        version,
        date: date || null,
        time: time || null,
      });
      setComparison(null);
      router.reload();
    });
  };
  const label = (meal: string) => {
    if (meal === "default") return "Standaard";
    const [day, moment] = meal.split(":");
    return (
      new Intl.DateTimeFormat("nl-BE", { dateStyle: "medium", timeZone: "UTC" }).format(
        new Date(day + "T00:00:00Z"),
      ) +
      " · " +
      (times[moment] ?? moment)
    );
  };

  return (
    <KitchenScreen
      organisation={organisation}
      title="Eters tellen"
      description="Kies per project hoe Proviand het aantal eters voor een eetmoment berekent."
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-semibold">{project.name}</h2>
          <p className="text-sm text-muted-foreground">Actief: {modes[mode]}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" asChild>
            <Link
              href={
                "/organisations/" + organisation.id + "/kitchen/projects/" + project.id + "/crew"
              }
            >
              Crew bekijken
            </Link>
          </Button>
          <Button variant="outline" asChild>
            <Link
              href={
                "/organisations/" + organisation.id + "/kitchen/projects/" + project.id + "/day"
              }
            >
              Terug naar Eters
            </Link>
          </Button>
        </div>
      </div>
      {error && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-destructive">
          <p>{error}</p>
          <Button
            variant="outline"
            onClick={() => {
              setError("");
              setComparison(null);
              router.reload();
            }}
          >
            Herladen
          </Button>
        </div>
      )}
      <section className="grid gap-3 rounded-lg border p-4" aria-label="Telwijze">
        <label className="grid gap-1 font-medium">
          Telwijze
          <select
            className="min-h-10 rounded-md border bg-background px-2 font-normal"
            value={selectedMode}
            onChange={(event) => {
              setMode(event.target.value as Mode);
              setComparison(null);
            }}
          >
            {Object.entries(modes).map(([id, name]) => (
              <option value={id} key={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
        {canLink &&
          selectedMode !== "manual" &&
          (people.some((entry) => entry.eater) || unmatched.length > 0) && (
            <>
              <fieldset className="grid gap-2">
                <legend className="font-medium">Bestaande keukenregistraties koppelen</legend>
                <p className="text-sm text-muted-foreground">
                  Koppel alleen registraties waarvan de Connect-persoon klopt. Eerdere gegevens
                  blijven op hun oorspronkelijke fiche.
                </p>
                {people
                  .filter((entry) => entry.eater)
                  .map((entry) => (
                    <label key={entry.id} className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={entry.linked || checked.includes(entry.id)}
                        disabled={entry.linked}
                        onChange={(event) => {
                          setChecked((ids) =>
                            event.target.checked
                              ? [...ids, entry.id]
                              : ids.filter((id) => id !== entry.id),
                          );
                          setComparison(null);
                        }}
                      />
                      {entry.name}
                      {entry.linked ? " (gekoppeld)" : ""}
                    </label>
                  ))}
              </fieldset>
              {unmatched.length > 0 && (
                <p className="text-sm">
                  Zonder Crew-match: {unmatched.join(", ")}. Voeg indien nodig de juiste
                  Connect-persoon toe aan Crew.
                </p>
              )}
            </>
          )}
        <div>
          <Button disabled={busy} onClick={check}>
            Vergelijk de aantallen
          </Button>
        </div>
        {comparison && (
          <div className="grid gap-3">
            {comparison.changed.length === 0 ? (
              <p>De aantallen blijven gelijk.</p>
            ) : (
              <div className="max-h-72 overflow-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr>
                      <th>Eetmoment</th>
                      <th>Nu</th>
                      <th>Nieuw</th>
                      <th>Controle</th>
                    </tr>
                  </thead>
                  <tbody>
                    {comparison.changed.map((row) => (
                      <tr key={row.meal} className="border-t">
                        <td className="py-2">{label(row.meal)}</td>
                        <td>{row.before ?? "—"}</td>
                        <td>{row.after ?? "—"}</td>
                        <td>{row.conflict ? "Meer benoemde eters dan handmatig ingegeven" : ""}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {comparison.unlinked > 0 && (
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={acknowledgeUnlinked}
                  onChange={(event) => setAcknowledge(event.target.checked)}
                />
                Ik heb {comparison.unlinked} niet-gekoppelde keukenregistraties gecontroleerd. Ze
                blijven beschikbaar bij de oorspronkelijke telwijze.
              </label>
            )}
            <div>
              <Button
                disabled={busy || (comparison.unlinked > 0 && !acknowledgeUnlinked)}
                onClick={commit}
              >
                Telwijze bevestigen
              </Button>
            </div>
          </div>
        )}
      </section>
      <section
        className="grid gap-4 rounded-lg border p-4"
        aria-label="Aanwezigheid en extra eters"
      >
        <div className="flex flex-wrap items-end gap-3">
          <label className="grid gap-1 text-sm">
            Datum
            <Input
              type="date"
              min={project.startsOn}
              max={project.endsOn}
              value={date}
              onChange={(event) => {
                setDate(event.target.value);
                setTime("");
              }}
            />
          </label>
          <label className="grid gap-1 text-sm">
            Eetmoment
            <select
              disabled={!date}
              className="min-h-10 rounded-md border bg-background px-2"
              value={time}
              onChange={(event) => setTime(event.target.value)}
            >
              <option value="">{date ? "Hele dag" : "Standaard"}</option>
              {Object.entries(times).map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <form
          key={"extras-" + slot + "-" + version}
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => saveSlot(event, "extras")}
        >
          <label className="grid gap-1 text-sm">
            Naamloze extra eters
            <Input
              type="number"
              name="amount"
              min={0}
              max={100000}
              defaultValue={extras[slot] ?? ""}
            />
          </label>
          <Button variant="outline" disabled={busy} type="submit">
            Extra eters bewaren
          </Button>
          <p className="w-full text-sm text-muted-foreground">
            Een leeg veld gebruikt de ruimere instelling. Een ingevulde 0 blijft 0.
          </p>
        </form>
        {people.length > 0 && (
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(event) => saveSlot(event, "attendance")}
          >
            <label className="grid gap-1 text-sm">
              Crew-deelnemer
              <select
                className="min-h-10 rounded-md border bg-background px-2"
                value={person}
                onChange={(event) => setPerson(event.target.value)}
              >
                <option value="">Kies een persoon</option>
                {people.map((entry) => (
                  <option value={entry.id} key={entry.id}>
                    {entry.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1 text-sm">
              Aanwezigheid
              <select
                key={person + "-" + slot + "-" + version}
                className="min-h-10 rounded-md border bg-background px-2"
                name="present"
                defaultValue={currentChoice === undefined ? "" : currentChoice ? "yes" : "no"}
              >
                <option value="">Ruimere instelling gebruiken</option>
                <option value="yes">Eet mee</option>
                <option value="no">Eet niet mee</option>
              </select>
            </label>
            <Button variant="outline" disabled={busy || !person} type="submit">
              Aanwezigheid bewaren
            </Button>
          </form>
        )}
      </section>
    </KitchenScreen>
  );
}
