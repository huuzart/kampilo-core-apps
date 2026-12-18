import { ModuleList } from '@kampilo/ui/components/module-overview';
import { UsersRound as ListIcon, CalendarMinus as AttentionIcon, CalendarCheck as ReadyIcon } from 'lucide-react';
import { Link, router } from "@inertiajs/react";
import { Button } from "@kampilo/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@kampilo/ui/components/dialog";
import { Input } from "@kampilo/ui/components/input";
import { useState, type FormEvent } from "react";
import { kitchenRequest } from "./kitchen-request";
import { KitchenScreen } from "./shared";

type Person = {
  id: string;
  name: string;
  startsOn: string | null;
  endsOn: string | null;
};
type Props = {
  organisation: { id: string; name: string };
  project: { id: string; name: string; startsOn: string; endsOn: string };
  people: Person[];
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
  const [saved, setSaved] = useState(false);
  const selected = people.find((person) => person.id === participant);
  const slot = time ? date + ":" + time : date;
  const presence = choices[participant]?.[slot];
  const dayAbsent = Boolean(date && time && choices[participant]?.[date] === false);
  const projectPath = "/organisations/" + organisation.id + "/kitchen/projects/" + project.id;

  async function saveAttendanceChoice(values: Record<string, unknown>) {
    setBusy(true);
    setError("");
    try {
      await kitchenRequest(path + "/attendance", "PUT", values);
      router.reload({ onSuccess: () => setSaved(true), onFinish: () => setBusy(false) });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "De wijziging kon niet worden bewaard.");
      setBusy(false);
    }
  }

  function saveAttendance(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = new FormData(event.currentTarget).get("present");
    setSaved(false);
    void saveAttendanceChoice({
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
      title="Afwezigheden"
      description="Regel afwezigheid van Crew-deelnemers per dag of eetmoment. Eetwensen staan op de contactfiche in Connect."
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-semibold">{project.name}</h2>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" asChild><Link href={projectPath + "/crew"}>Crew bekijken</Link></Button>
          <Button variant="outline" asChild><Link href={projectPath + "/day"}>Terug naar Eters</Link></Button>
        </div>
      </div>
      {error && !selected && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-destructive">
          <p>{error}</p>
          <Button variant="outline" onClick={() => { setError(""); router.reload(); }}>Herladen</Button>
        </div>
      )}
      {people.length === 0 ? (
        <p>Er nemen nog geen Crew-deelnemers deel aan Proviand.</p>
      ) : (
        <ModuleList key={JSON.stringify([project.id])} items={people}
            label="Afwezigheden"
            search={{ placeholder: 'Zoek een deelnemer', text: (r) => r.name }}
            all={{ name: 'Deelnemers', icon: ListIcon }}
            attention={{ name: 'Met afwezigheid', icon: AttentionIcon, matches: (r) => Object.values(choices[r.id] ?? {}).includes(false) }}
            ready={{ name: 'Zonder afwezigheid', icon: ReadyIcon, matches: (r) => !Object.values(choices[r.id] ?? {}).includes(false) }}>
            {(pageRows) => (
                <ul className="divide-y rounded-lg border" aria-label="Crew-deelnemers in Proviand">
                  {pageRows.map((person) => (
                    <li className="flex flex-wrap items-center justify-between gap-3 p-3" key={person.id}>
                      <div>
                        <p className="font-medium">{person.name}</p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {canAttend && (
                          <Button
                            type="button"
                            variant="outline"
                            aria-label={"Afwezigheid voor " + person.name}
                            onClick={() => {
                              setParticipant(person.id);
                              setDate("");
                              setTime("");
                              setError("");
                              setSaved(false);
                            }}
                          >
                            Afwezigheid
                          </Button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
            )}
        </ModuleList>
      )}
      <Dialog open={selected !== undefined} onOpenChange={(open) => {
        if (!open) setParticipant("");
      }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Afwezigheid · {selected?.name}</DialogTitle>
            <DialogDescription>Kies een kampdag en indien nodig één eetmoment.</DialogDescription>
          </DialogHeader>
          <form onSubmit={saveAttendance} className="grid gap-3">
            <label className="grid gap-1">
              Datum
              <Input type="date" min={selected?.startsOn ?? project.startsOn}
                max={selected?.endsOn ?? project.endsOn} value={date} required onChange={(event) => {
                  setDate(event.target.value);
                  setTime("");
                  setSaved(false);
                }} />
            </label>
            <label className="grid gap-1">
              Eetmoment
              <select className={selectClass} value={time} onChange={(event) => {
                setTime(event.target.value);
                setSaved(false);
              }} disabled={!date}>
                <option value="">Hele dag</option>
                {Object.entries(times).map(([id, label]) => <option value={id} key={id}>{label}</option>)}
              </select>
            </label>
            {dayAbsent ? (
              <p>Deze dag staat op afwezig. Open eerst Hele dag om dat aan te passen.</p>
            ) : (
              <label className="grid gap-1">
                Aanwezigheid
                <select className={selectClass} key={participant + "-" + slot + "-" + attendanceVersion}
                  name="present" defaultValue={presence === undefined ? "" : presence ? "yes" : "no"} onChange={() => setSaved(false)}>
                  <option value="">Standaard volgen</option>
                  <option value="yes">Aanwezig</option>
                  <option value="no">Afwezig</option>
                </select>
              </label>
            )}
            {error && <p role="alert" className="text-destructive">{error}</p>}
            {saved && <p role="status">Aanwezigheid bewaard.</p>}
            <Button type="submit" disabled={!date || dayAbsent || busy}>Aanwezigheid bewaren</Button>
          </form>
        </DialogContent>
      </Dialog>
    </KitchenScreen>
  );
}
