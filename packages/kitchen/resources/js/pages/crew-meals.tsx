import { Link, router } from "@inertiajs/react";
import { Button } from "@kampilo/ui/components/button";
import { Input } from "@kampilo/ui/components/input";
import { useState, type FormEvent } from "react";
import { kitchenRequest } from "./kitchen-request";
import { KitchenScreen } from "./shared";

type Category = "vegi" | "needs";
type Person = {
  id: string;
  name: string;
  selection: Category | null;
  category: Category | null;
  version: number;
  hasIntolerances: boolean;
};
type Props = {
  organisation: { id: string; name: string };
  project: { id: string; name: string; startsOn: string; endsOn: string };
  people: Person[];
  canEdit: boolean;
  canAttend: boolean;
  attendanceVersion: number;
  choices: Record<string, Record<string, boolean>>;
  times: Record<string, string>;
  path: string;
};

const selectClass = "min-h-10 rounded-md border bg-background px-2";

export default function CrewMeals({
  organisation,
  project,
  people,
  canEdit,
  canAttend,
  attendanceVersion,
  choices,
  times,
  path,
}: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [participant, setParticipant] = useState("");
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const slot = date ? (time ? date + ":" + time : date) : "default";
  const presence = choices[participant]?.[slot];
  const projectPath = "/organisations/" + organisation.id + "/kitchen/projects/" + project.id;

  async function save(suffix: string, values: Record<string, unknown>) {
    setBusy(true);
    setError("");
    try {
      await kitchenRequest(path + suffix, "PUT", values);
      router.reload({ onFinish: () => setBusy(false) });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "De wijziging kon niet worden bewaard.");
      setBusy(false);
    }
  }

  function saveAttendance(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = new FormData(event.currentTarget).get("present");
    void save("/attendance", {
      participant,
      date: date || null,
      time: time || null,
      present: value === "" ? null : value === "yes",
      version: attendanceVersion,
    });
  }

  return (
    <KitchenScreen
      organisation={organisation}
      title="Crew-eters"
      description="Duid vegi’s en intoleranties aan. Gewone porties vul je in bij Eters."
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-semibold">{project.name}</h2>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" asChild><Link href={projectPath + "/crew"}>Crew bekijken</Link></Button>
          <Button variant="outline" asChild><Link href={projectPath + "/day"}>Terug naar Eters</Link></Button>
        </div>
      </div>
      {error && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-destructive">
          <p>{error}</p>
          <Button variant="outline" onClick={() => { setError(""); router.reload(); }}>Herladen</Button>
        </div>
      )}
      {people.length === 0 ? (
        <p>Er nemen nog geen Crew-deelnemers deel aan Proviand.</p>
      ) : (
        <ul className="divide-y rounded-lg border" aria-label="Crew-deelnemers in Proviand">
          {people.map((person) => (
            <li className="flex flex-wrap items-center justify-between gap-3 p-3" key={person.id}>
              <div>
                <p className="font-medium">{person.name}</p>
                {person.category === "needs" && (
                  <p className="text-sm text-muted-foreground">
                    {person.hasIntolerances ? "Intoleranties uit Connect" : "Controleer de intoleranties in Connect"}
                  </p>
                )}
              </div>
              <select
                aria-label={"Maaltijdtype voor " + person.name}
                className={selectClass}
                value={person.selection ?? ""}
                disabled={!canEdit || busy}
                onChange={(event) => {
                  const value = event.target.value;
                  void save("/people/" + person.id, { category: value || null, version: person.version });
                }}
              >
                <option value="">Aanwezig</option>
                <option value="vegi">Vegi</option>
                <option value="needs">Intoleranties</option>
              </select>
            </li>
          ))}
        </ul>
      )}
      {canAttend && people.length > 0 && (
        <details className="rounded-lg border p-4">
          <summary className="cursor-pointer font-medium">Aanwezigheid per eetmoment</summary>
          <form onSubmit={saveAttendance} className="mt-4 flex flex-wrap items-end gap-3">
            <label className="grid gap-1">
              Deelnemer
              <select className={selectClass} value={participant} onChange={(event) => setParticipant(event.target.value)} required>
                <option value="">Kies een deelnemer</option>
                {people.map((person) => <option value={person.id} key={person.id}>{person.name}</option>)}
              </select>
            </label>
            <label className="grid gap-1">
              Datum
              <Input type="date" min={project.startsOn} max={project.endsOn} value={date} onChange={(event) => {
                setDate(event.target.value);
                if (!event.target.value) setTime("");
              }} />
            </label>
            <label className="grid gap-1">
              Eetmoment
              <select className={selectClass} value={time} onChange={(event) => setTime(event.target.value)} disabled={!date}>
                <option value="">Alle eetmomenten</option>
                {Object.entries(times).map(([id, label]) => <option value={id} key={id}>{label}</option>)}
              </select>
            </label>
            <label className="grid gap-1">
              Aanwezigheid
              <select className={selectClass} key={participant + "-" + slot + "-" + attendanceVersion}
                name="present" defaultValue={presence === undefined ? "" : presence ? "yes" : "no"}>
                <option value="">Standaard volgen</option>
                <option value="yes">Aanwezig</option>
                <option value="no">Afwezig</option>
              </select>
            </label>
            <Button type="submit" disabled={!participant || busy}>Aanwezigheid bewaren</Button>
          </form>
        </details>
      )}
    </KitchenScreen>
  );
}
