import { Head, router } from '@inertiajs/react';
import { ContextHelp, RichTextViewer, SectionHeading, emptyRichText, type RichTextValue } from '@kampilo/ui';
import { Button } from '@kampilo/ui/components/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@kampilo/ui/components/dialog';
import { MultilineField } from '@kampilo/ui/components/multiline-field';
import { ChevronDown, ChevronRight, Search, Star } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { notesHelp } from './help';
import { recordDate, type Organisation } from './types';

type Rules = Record<string, number>;
type Project = { id: string; name: string; active: boolean; archived: boolean };
type ProjectLink = { projectId?: string; projectInherited?: true };
type ProjectFilter = 'active' | { id: string } | null;
type Browse = { mode: string; q: string; filter: ProjectFilter };
type Item = ProjectLink & { id: string; title: string; parent: string | null; icon?: string; level: number;
    archived: boolean; draft: boolean; live: boolean; star: boolean; seen?: string; date: string };
type Article = { title: string; article: RichTextValue; labels?: string; owner?: string; icon?: string };
type Page = Item & Article & { version: number; author: number; published?: string; position: number;
    history?: { id: string; actor: number; version: number; title: string; created_at: string }[];
    inherited?: Rules[]; rules?: Rules[] };
type State = { items: Item[]; page: Page | null; projects?: Project[];
    hits: (ProjectLink & {id:string; revision:string|null; title:string; snippet:string; date:string})[];
    actor: {level:number; options:Record<string,string>; create:boolean; publish:boolean; archive:boolean} };
type Payload = Record<string, unknown>;
type Preview = { count:number; before:Rules[]; after:Rules[]; action:string; position:number; parent:string|null };
const input = 'min-h-11 w-full min-w-0 max-w-full rounded-lg border border-input bg-card px-3 text-base focus-visible:outline-2 focus-visible:outline-ring';
const button = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border px-3 text-sm font-medium hover:bg-muted disabled:opacity-50';
const primary = 'inline-flex min-h-11 items-center justify-center rounded-lg bg-primary px-4 font-medium text-primary-foreground disabled:opacity-50';
const levels = ['Geen toegang', 'Lezen', 'Bewerken', 'Beheren'];
const modes = ['Start','Kennisbank','Favorieten','Recent bekeken','Archief'];
const actions:Record<string,string> = {move:'Verplaatsen',access:'Toegang wijzigen',archive:'Archiveren',restore:'Herstellen'};

function projectMatcher(filter: ProjectFilter, projects: Project[] = []) {
    const ids = new Set(projects.filter(p => filter === 'active' ? p.active && !p.archived : p.id === filter?.id).map(p => p.id));
    return (entry: { projectId?: string }) => !filter || (!!entry.projectId && ids.has(entry.projectId));
}

function knowledgeUrl(home: string, browse: Browse, id = '', revision = '') {
    const params = new URLSearchParams();
    if (browse.filter === 'active') params.set('projects', 'active');
    else if (browse.filter) params.set('project', browse.filter.id);
    if (browse.q) params.set('q', browse.q);
    else if (browse.mode !== 'Start') params.set('task', browse.mode);
    if (id && revision) params.set('revision', revision);
    return home + (id ? '/' + id : '') + (params.size ? '?' + params : '');
}

async function request(url:string, body?:Payload) {
    const headers:Record<string,string> = { Accept:'application/json','X-Requested-With':'XMLHttpRequest' };
    if (body) {
        headers['Content-Type']='application/json';
        headers['X-XSRF-TOKEN']=decodeURIComponent(document.cookie.split('; ').find(x=>x.startsWith('XSRF-TOKEN='))?.slice(11) ?? '');
        if (body.version) headers['If-Match']='"'+body.version+'"';
    }
    const response=await fetch(url,{headers, method:body?'POST':'GET', body:body?JSON.stringify(body):undefined, cache:'no-store'});
    if (!response.ok || response.redirected) throw new Error(String(response.status));
    return response.json();
}

export default function Knowledge({organisation}:{organisation:Organisation}) {
    return <Workspace key={organisation.id} organisation={organisation}/>;
}

function Workspace({organisation}:{organisation:Organisation}) {
    const base='/organisations/'+organisation.id+'/notes';
    const endpoint=base+'/pages';
    const home=base+'/knowledge';
    const [state,setState]=useState<State>();
    const [browse,setBrowse]=useState<Browse>({ mode:'Start', q:'', filter:null });
    const {mode,filter}=browse;
    const [outsideFilter,setOutsideFilter]=useState(false);
    const [projectChoice,setProjectChoice]=useState<string>();
    const [query,setQuery]=useState('');
    const [open,setOpen]=useState<string[]>([]);
    const [editor,setEditor]=useState<Article>();
    const [valid,setValid]=useState(true);
    const [preview,setPreview]=useState(false);
    const [creating,setCreating]=useState(false);
    const [error,setError]=useState('');
    const [busy,setBusy]=useState(false);
    const [panel,setPanel]=useState('');
    const [historic,setHistoric]=useState('');
    const [parent,setParent]=useState('');
    const [position,setPosition]=useState(0);
    const [adopt,setAdopt]=useState(false);
    const [rules,setRules]=useState<Rules>({});
    const [check,setCheck]=useState<{data:Payload; preview:Preview}>();
    const [restricted,setRestricted]=useState('');
    const sequence=useRef(0);
    const page=state?.page;
    const items=state?.items ?? [];
    const projects=state?.projects ?? [];
    const matches=projectMatcher(filter,projects);
    const selectedProject=filter && filter!=='active' ? projects.find(p=>p.id===filter.id) : undefined;
    const unavailable=!!filter && (filter==='active' ? !state?.projects : !selectedProject);
    const actor=state?.actor;
    const item=(id:string)=>items.find(i=>i.id===id);
    const project=(id?:string)=>projects.find(p=>p.id===id);
    // The selected revision can inherit a different project than the current tree.
    const pageProject=project(page?.projectId);
    const originalProject=(creating && editor) || page?.projectInherited ? undefined : pageProject;
    const ownProjectId=projectChoice ?? originalProject?.id ?? '';
    const parentProject=parent && page?.projectInherited && parent===page.parent && !(creating && editor)
        ? pageProject : project(item(parent)?.projectId);
    const linkedProject=editor ? (ownProjectId ? project(ownProjectId) : parentProject) : pageProject;
    const following=editor ? !!parent && !ownProjectId : page?.projectInherited;
    const projectChange=ownProjectId===(originalProject?.id ?? '') ? {} : {projectId:ownProjectId || null};
    const path=(id:string|null)=>{const a:Item[]=[]; while(id){const p=item(id); if(!p) break; a.unshift(p); id=p.parent;} return a;};
    const describe=(layers:Rules[])=>layers.length?layers.map(r=>Object.entries(r).map(([id,v])=>
        (actor?.options[id] ?? 'Inactieve groep')+' · '+levels[v]).join(', ')).join(' ∩ '):'Iedereen met de benodigde Memo-rechten';
    const discard=()=>!editor || window.confirm('Niet-opgeslagen wijzigingen verlaten?');
    function fail(e:unknown) {
        const code=e instanceof Error?e.message:'';
        if (['401','403','404','419'].includes(code)) {
            setState(undefined);setEditor(undefined);setCheck(undefined);
            setError('Deze informatie is niet meer beschikbaar. Open Memo opnieuw.');
        } else setError(code==='412'?'De versie is gewijzigd. Je invoer blijft hier staan. Vergelijk met de actuele pagina in een nieuw tabblad.':
            code==='422'?'Controleer de invoer, opmaak en toegangsregels. Je moet zelf beheer behouden.':
            code==='409'?'Deze handeling is nu niet mogelijk. Controleer de bovenliggende pagina en de actuele versie.':'Laden of opslaan mislukt. Probeer opnieuw.');
    }
    async function load(id='',revision='',next=browse) {
        const key=++sequence.current;
        setBusy(true);setError('');setCheck(undefined);
        const params=new URLSearchParams();
        if(id) params.set('id',id);
        if(next.q) params.set('q',next.q);
        if(revision) params.set('revision',revision);
        try {
            const data:State=await request(endpoint+'?'+params);
            if(key!==sequence.current)return;
            const outside=!!data.page && !projectMatcher(next.filter,data.projects)(data.page);
            const p=outside ? null : data.page;
            const current=next.mode==='Archief' && data.actor.level!==3 ? {...next,mode:'Start'} : next;
            setState({...data,page:p});setHistoric(p ? revision : '');setEditor(undefined);
            setBrowse(current);setOutsideFilter(outside);setPanel('');setQuery(current.q);
            setParent(p?.parent ?? '');setPosition(p?.position ?? 0);setAdopt(false);
            setRules(p?.rules?.at(-1) ?? {});
            if(p) {
                const ancestors:string[]=[];
                let cursor:Item|undefined=p;
                while(cursor){ancestors.push(cursor.id);const parentId:string|null=cursor.parent;cursor=data.items.find(i=>i.id===parentId);}
                setOpen(old=>Array.from(new Set([...old,...ancestors])));
                if(!revision || revision===p.published) void request(endpoint,{action:'seen',id}).catch(()=>{});
            }
            window.history.replaceState(window.history.state,'',knowledgeUrl(home,current,p?.id,revision));
        } catch(e){if(key===sequence.current)fail(e);}
        finally{if(key===sequence.current)setBusy(false);}
    }
    useEffect(()=>{
        const url=new URL(location.href);
        const id=url.pathname.startsWith(home+'/')?url.pathname.slice(home.length+1):'';
        const params=url.searchParams;
        const project=params.getAll('project');
        const filter:ProjectFilter=project.length ? {id:project.length===1 ? project[0] : ''} :
            params.get('projects')==='active' ? 'active' : null;
        const q=(params.get('q') ?? '').trim().slice(0,120);
        const task=params.get('task') ?? '';
        const mode=q ? 'Zoeken' : modes.includes(task) ? task : 'Start';
        void load(id,id ? params.get('revision') ?? '' : '',{mode,q,filter});
        return ()=>{sequence.current++;};
    },[base]);
    useEffect(()=>{
        if(!editor)return;
        const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue='';};
        window.addEventListener('beforeunload',warn);
        const off=router.on('before',()=>discard());
        return ()=>{off();window.removeEventListener('beforeunload',warn);};
    },[editor]);
    async function write(action:string, extra:Payload={}) {
        if(busy)return;
        setError('');setBusy(true);
        const data:Payload={id:page?.id,version:page?.version,action,...extra};
        try {
            const result=await request(endpoint,data);
            if(result.preview){setCheck({data:{...data,confirm:result.confirm},preview:result.preview});return;}
            if(action==='star' && page) {
                setState(old=>old && old.page?{...old,page:{...old.page,star:!!extra.star},
                    items:old.items.map(i=>i.id===page.id?{...i,star:!!extra.star}:i)}:old);
                return;
            }
            await load(result.id,'',action==='archive' ? {mode:'Archief',q:'',filter} :
                action==='restore' ? {mode:'Kennisbank',q:'',filter} : browse);
        } catch(e){fail(e);} finally{setBusy(false);}
    }
    function edit(isNew:boolean) {
        setProjectChoice(undefined);
        setRestricted('');setCreating(isNew);setPreview(false);setValid(true);setPanel('');setCheck(undefined);
        setParent(isNew?page?.id ?? '':page?.parent ?? '');
        setEditor(isNew || !page?{title:'',article:emptyRichText()}:
            {title:page.title,article:page.article,icon:page.icon,labels:page.labels,owner:page.owner});
    }
    function select(id:string,revision='') { if(!busy && discard()) void load(id,revision); }
    function changeFilter(filter: ProjectFilter) {
        if (busy || editor) return;
        const next={...browse,filter};
        if (page) return void load('','',next);
        setBrowse(next);
        setOutsideFilter(false);
        window.history.replaceState(window.history.state,'',knowledgeUrl(home,next));
    }
    const available=items.filter(i=>mode==='Archief'?i.archived:!i.archived);
    const listed=available.filter(matches);
    const children=new Map<string|null,Item[]>();
    const visibleIds=new Set(listed.map(i=>i.id));
    for(const i of listed){
        const key=i.parent && visibleIds.has(i.parent)?i.parent:null;
        const siblings=children.get(key)??[];
        siblings.push(i);
        children.set(key,siblings);
    }
    const tree=(parentId:string|null):ReactNode=>(children.get(parentId)??[]).map(i=>{
        const expanded=open.includes(i.id);
        return <div key={i.id} className={parentId?'ml-3 border-l pl-1':''}>
            <div className={'flex items-center rounded-lg '+(page?.id===i.id?'bg-secondary':'hover:bg-muted')}>
                {children.has(i.id) && <button className="p-2" aria-label={'Subpagina’s van '+i.title} aria-expanded={expanded}
                    onClick={()=>setOpen(expanded?open.filter(k=>k!==i.id):[...open,i.id])}>{expanded?<ChevronDown size={16}/>:<ChevronRight size={16}/>}</button>}
                <button className="min-h-11 min-w-0 flex-1 p-2 text-left" aria-current={page?.id===i.id?'page':undefined} onClick={()=>select(i.id)}>{i.icon} {i.title} {i.draft && <small>· concept</small>}</button>
            </div>{expanded && tree(i.id)}
        </div>;
    });
    const picker=(min:number)=><label className="min-w-0">Onder {<select id="memo-parent" className={input} value={parent} onChange={e=>{setParent(e.target.value);setRestricted('');}}>
        <option value="">Hoofdniveau</option>{items.filter(i=>!i.archived && i.level>=min && (min!==3 || !path(i.id).some(x=>x.id===page?.id)))
            .map(i=><option key={i.id} value={i.id}>{path(i.id).map(a=>a.title).join(' / ')}</option>)}</select>}</label>;
    const visibility=actor?.level===3 && (!parent||item(parent)?.level===3) && <label>Toegang vanaf de eerste versie
        <select className={input} value={restricted} onChange={e=>setRestricted(e.target.value)}>
            <option value="">Bovenliggende toegang overnemen</option>
            {Object.entries(actor.options).map(([id,label])=><option key={id} value={id}>Alleen {label}</option>)}
        </select><small>Kies voor vertrouwelijke inhoud een groep waar je zelf beheer behoudt.</small>
    </label>;
    const firstRules=restricted?{rules:{[restricted]:3}}:{};
    const taskItems=mode==='Favorieten'?available.filter(i=>i.star):mode==='Recent bekeken'?
        available.filter(i=>i.seen).sort((a,b)=>(b.seen??'').localeCompare(a.seen??'')):available;
    const results=taskItems.filter(matches);
    const list=filter || mode==='Favorieten' || mode==='Recent bekeken' ? results : children.get(null) ?? [];
    const hits=state?.hits.filter(matches) ?? [];
    const total=mode==='Zoeken' ? state?.hits.length ?? 0 : taskItems.length;
    const shown=mode==='Zoeken' ? hits.length : results.length;
    const scope=mode==='Zoeken' ? 'zoekresultaten' : mode==='Archief' ? 'pagina’s in het archief' :
        mode==='Favorieten' ? 'favoriete pagina’s' : mode==='Recent bekeken' ? 'recent bekeken pagina’s' : 'pagina’s in de kennisbank';
    const show=editor ?? page;
    return <div className="mx-auto grid w-full min-w-0 max-w-none grid-cols-1 content-start gap-3 p-3 sm:gap-4 sm:p-5 [overflow-wrap:anywhere] [html:has(&)]:[scrollbar-gutter:stable]">
        <Head title="Memo · Kennisbank"/>
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 lg:grid-cols-[13rem_minmax(0,1fr)_auto] lg:gap-4">
            <SectionHeading eyebrow={organisation.name} title="Memo" />
            <div className="justify-self-end lg:col-start-3 lg:row-start-1">
                <ContextHelp compact topic={notesHelp.knowledge} />
            </div>
            <form role="search" className="col-span-full flex w-full min-w-0 gap-2 lg:col-span-1 lg:col-start-2 lg:row-start-1"
                onSubmit={e=>{e.preventDefault();if(!busy && discard()){void load('','',{q:query.trim(),mode:query.trim()?'Zoeken':'Start',filter});}}}>
                <input id="memo-knowledge-search" className={input+' flex-1'} type="search" maxLength={120} aria-label="Zoek in kennisbank" placeholder="Zoek in titel en tekst" value={query} onChange={e=>setQuery(e.target.value)}/>
                <Button type="submit" variant="outline" className="min-h-11 shrink-0 whitespace-nowrap px-3" disabled={busy}>
                    <Search aria-hidden="true" className="hidden sm:block" />Zoeken
                </Button>
            </form>
        </div>
        {state && (state.projects || filter) && <div role="group" aria-label="Projectfilter" className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
            {state.projects && <Button variant={filter==='active'?'default':'outline'} className="min-h-11" aria-pressed={filter==='active'}
                disabled={busy || !!editor} onClick={()=>changeFilter('active')}>Actieve projecten</Button>}
            <Button variant={!filter?'default':'outline'} className="min-h-11" aria-pressed={!filter}
                disabled={busy || !!editor} onClick={()=>changeFilter(null)}>Toon alles</Button>
            {state.projects && <label className="flex w-full min-w-0 items-center gap-2 sm:w-auto">
                Project
                <select id="memo-project-filter" className={input+' flex-1 sm:w-56 sm:flex-none'} value={selectedProject?.id ?? ''}
                    disabled={busy || !!editor} onChange={e=>changeFilter(e.target.value ? {id:e.target.value} : null)}>
                    <option value="">{filter==='active' ? 'Alle actieve projecten' : unavailable ? 'Niet beschikbaar' : 'Toon alles'}</option>
                    {projects.filter(p=>(p.active && !p.archived) || p.id===selectedProject?.id).map(p=>
                        <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
            </label>}
            {unavailable ? <p role="status">Dit project is niet beschikbaar. Kies Toon alles om het projectfilter te wissen.</p> :
                !page && !editor && <span role="status" className="text-muted-foreground">{shown} van {total} {scope}</span>}
        </div>}
        {outsideFilter && !unavailable && <p role="status">Deze pagina valt buiten het projectfilter. Kies Toon alles om ze te zien.</p>}
        {error && <div role="alert" className="rounded-lg border p-3 text-destructive">{error} <a className="underline" target="_blank" rel="noreferrer" href={knowledgeUrl(home,browse,page?.id)}>Actuele versie openen</a></div>}
        {busy && <p role="status" className={state?'sr-only':undefined}>Even geduld…</p>}
        {state && actor && <div className="grid min-w-0 grid-cols-1 items-start gap-3 lg:grid-cols-[13rem_minmax(0,1fr)] lg:gap-4">
            <nav aria-label="Kennisbank" className="min-w-0 space-y-1 rounded-xl border border-border-strong bg-card p-1 shadow-xs">
                <div className="flex flex-wrap gap-1 lg:grid lg:grid-cols-1">{modes.filter(m=>m!=='Archief'||actor.level===3).map(m=>
                    <button type="button" aria-pressed={mode===m} className="min-h-11 min-w-0 rounded-lg px-2 text-left text-sm font-medium hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring aria-pressed:bg-primary aria-pressed:font-semibold aria-pressed:text-primary-foreground sm:px-3" key={m}
                        onClick={()=>{if(!busy&&discard()){void load('','',{mode:m,q:'',filter});}}}>{m}</button>)}</div>
                <details open={typeof window!=='undefined' && window.innerWidth>=1024} className="border-t text-sm"><summary className="min-h-11 cursor-pointer px-2 py-3 font-semibold focus-visible:outline-2 focus-visible:outline-ring sm:px-3">Pagina’s</summary>{tree(null)}</details>
            </nav>
            <section aria-label="Inhoud van de kennisbank" aria-busy={busy} className="min-w-0 space-y-4 rounded-xl border border-border-strong bg-card p-3 shadow-xs sm:p-5">

                {!editor && !page && <>
                    <h2 className="text-xl font-semibold">{mode==='Start'?'Kennisbank':mode}</h2>
                    {!unavailable && !shown && <p>{total ? 'Geen pagina’s binnen dit projectfilter.' :
                        mode==='Zoeken' ? 'Geen gepubliceerde pagina’s gevonden.' : 'Hier staan nog geen pagina’s.'}</p>}
                    {mode==='Zoeken'?hits.map(h=><button key={h.id} className="block w-full border-b py-3 text-left" onClick={()=>select(h.id,h.revision??'')}>
                            <strong>{h.title}</strong><p>{h.snippet}</p><small>{[...path(item(h.id)?.parent ?? null).filter(matches).map(x=>x.title),h.title].join(' / ')} · {recordDate(h.date)}</small></button>):
                        list.map(i=><button key={i.id} className="flex w-full items-center justify-between gap-3 border-b py-3 text-left" onClick={()=>select(i.id)}>
                            <span className="min-w-0">{i.icon} {i.title} {i.draft?'· concept':''}</span><small>{recordDate(i.date)}</small></button>)}
                    {actor.create && mode!=='Archief' && !unavailable && <button className={primary} onClick={()=>edit(true)}>{items.length?'Nieuwe pagina':'Eerste pagina maken'}</button>}
                </>}
                {page && !editor && <>
                    <div className="flex flex-wrap gap-2 text-sm">
                        <button className="min-h-11 underline" onClick={()=>select('')}>Terug naar {mode==='Zoeken'?'zoekresultaten':mode}</button>
                        {path(page.parent).filter(matches).map(i=><button key={i.id} className="min-h-11 underline" onClick={()=>select(i.id)}>{i.title} /</button>)}
                    </div>
                    <div className="flex flex-wrap gap-2">
                        <button className={button} aria-pressed={page.star} onClick={()=>void write('star',{star:!page.star})}><Star size={16} fill={page.star?'currentColor':'none'}/> Favoriet</button>
                        {historic?<><button className={button} onClick={()=>select(page.id)}>{page.draft?'Werkconcept openen':'Terug naar huidige versie'}</button>
                            {!page.archived && page.level>=2 && <button className={primary} onClick={()=>void write('revert',{revision:historic})}>Als nieuw concept herstellen</button>}</>:
                        !page.archived && page.level>=2 && <>
                            <button className={button} onClick={()=>edit(false)}>Bewerken</button>
                            {actor.create && <button className={button} onClick={()=>edit(true)}>Subpagina maken</button>}
                            {page.draft && actor.publish && <button className={primary} disabled={busy} onClick={()=>{if(window.confirm('Dit concept publiceren voor alle toegelaten lezers?'))void write('publish');}}>Publiceren</button>}
                        </>}
                    </div>
                    <p className="text-sm text-muted-foreground">{page.archived?'Archief':historic?(historic===page.published?'Gepubliceerd':'Eerdere versie'):page.draft?'Concept':'Gepubliceerd'} · {recordDate(page.date)} · Auteur #{page.author}</p>
                </>}
                {editor && !preview && <fieldset className="grid min-w-0 grid-cols-1 gap-3" disabled={busy}>
                    <h2 className="text-xl font-semibold">{creating?'Nieuwe pagina':'Concept bewerken'}</h2>
                    <label className="min-w-0">Titel
                        <input className={input} maxLength={160} value={editor.title} onChange={e=>setEditor({...editor,title:e.target.value})}/>
                    </label>
                    <MultilineField richText="standard" toolbar="compact" id="memo-article" name="article" label="Inhoud" value={editor.article}
                        onChange={article=>setEditor(old=>old?{...old,article}:old)} onValidityChange={setValid} description="Maximaal 50.000 teksttekens binnen de opmaaklimiet."/>
                    <Dialog>
                        <DialogTrigger asChild><Button type="button" variant="outline" className="min-h-11 justify-self-start">Gegevens</Button></DialogTrigger>
                        <DialogContent className="max-h-[85dvh] grid-cols-1 gap-3 overflow-y-auto [overflow-wrap:anywhere]">
                            <DialogTitle>Gegevens</DialogTitle>
                            <DialogDescription>Je bewaart deze gegevens samen met het concept.</DialogDescription>
                            {creating && picker(2)}
                            {state.projects && <label className="min-w-0">Project (optioneel)
                                <select className={input} id="memo-project" value={ownProjectId} onChange={e=>setProjectChoice(e.target.value)}>
                                    <option value="">{parent ? 'Project van bovenliggende pagina volgen' : 'Geen project'}</option>
                                    {projects.filter(p=>!p.archived || p.id===originalProject?.id).map(p=>
                                        <option key={p.id} value={p.id}>{p.name}{p.archived?' · gearchiveerd':''}</option>)}
                                </select>
                                {following && parentProject && <small className="block text-muted-foreground" role="status">Volgt nu · {parentProject.name}</small>}
                            </label>}
                            {creating && visibility}
                            {(['icon','owner','labels'] as const).map((field,index)=><label className="min-w-0" key={field}>{['Icoon','Verantwoordelijke','Labels'][index]}
                                <input className={input} maxLength={[32,255,255][index]} value={editor[field]??''} onChange={e=>setEditor({...editor,[field]:e.target.value})}/></label>)}
                        </DialogContent>
                    </Dialog>
                </fieldset>}
                {show && (!editor || preview) && <article className="min-w-0 space-y-4">
                    <h2 className="text-2xl font-semibold">{show.icon} {show.title}</h2>
                    {linkedProject && <div className="flex min-w-0 flex-wrap items-center gap-x-2">
                        {editor ? <p>Project · {linkedProject.name}</p> :
                        <a className="inline-flex min-h-11 max-w-full items-center text-primary underline focus-visible:outline-2 focus-visible:outline-ring"
                            href={'/organisations/'+organisation.id+'/projects/'+linkedProject.id}>Kompas · {linkedProject.name}</a>}
                        {following && <small className="text-muted-foreground">Volgt de bovenliggende pagina</small>}
                    </div>}
                    {show.owner && <p>Verantwoordelijke · {show.owner}</p>}
                    {show.labels && <p className="text-sm text-muted-foreground">{show.labels}</p>}
                    <RichTextViewer content={show.article} profile="standard" className="min-w-0 overflow-x-auto leading-relaxed"/>
                </article>}
                {editor && <div className="flex flex-wrap gap-2">
                    <button className={primary} disabled={!valid||busy||!editor.title.trim()} onClick={()=>void write(creating?'create':'save',
                        {...editor,...projectChange,...(creating?{id:crypto.randomUUID(),...firstRules,parent:parent||null}:{})})}>Concept opslaan</button>
                    <button className={button} onClick={()=>setPreview(!preview)}>{preview?'Verder bewerken':'Voorbeeld bekijken'}</button>
                    <button className={button} onClick={()=>{if(discard())setEditor(undefined);}}>Annuleren</button>
                </div>}
                {page && !editor && <>
                    {listed.filter(i=>i.parent===page.id).map(i=><button key={i.id} className="block text-left underline" onClick={()=>select(i.id)}>{i.icon} {i.title}</button>)}
                    {page.history && <details><summary className="cursor-pointer font-semibold">Versiegeschiedenis</summary>
                        {page.history.map(r=><button className="block min-h-11 text-left underline" key={r.id} onClick={()=>select(page.id,r.id)}>
                            {r.version} · {r.title} · {recordDate(r.created_at)} · #{r.actor} {page.published===r.id?'· gepubliceerd':''}</button>)}</details>}
                    {page.level===3 && !historic && <div className="space-y-3 border-t pt-3">
                        <details><summary className="cursor-pointer font-semibold">Wie heeft toegang?</summary>
                            <p>Geërfd · {describe(page.inherited??[])}</p><p>Lokale beperking · {page.rules?.length?describe(page.rules):'Geen'}</p>
                            <p>Elke laag geldt afzonderlijk. Een weigering wint. Core bepaalt welke acties mogelijk blijven.</p></details>
                        <div className="flex flex-wrap gap-2">
                            {!page.archived && ['move','access'].map(a=><button className={button} key={a} onClick={()=>{setCheck(undefined);setPanel(a);}}>{actions[a]}</button>)}
                            {actor.archive && <button className={button} onClick={()=>{setPanel('');void write(page.archived?'restore':'archive');}}>{page.archived?'Herstellen':'Archiveren'}</button>}
                        </div>
                        {panel==='move' && !check && <div className="grid gap-2">{picker(3)}
                            {state.projects && <p className="text-sm text-muted-foreground" role="status">
                                Project na verplaatsing · {(originalProject ?? parentProject)?.name ?? 'Geen zichtbaar project'}
                            </p>}
                            <label>Volgorde (laagste eerst)<input className={input} type="number" min={0} value={position} onChange={e=>setPosition(Number(e.target.value))}/></label>
                            <label><input type="checkbox" checked={adopt} onChange={e=>setAdopt(e.target.checked)}/> Oude geërfde beperkingen loslaten</label>
                            <button className={button} onClick={()=>void write('move',{parent:parent||null,position,adopt})}>Gevolgen bekijken</button></div>}
                        {panel==='access' && !check && <div className="grid gap-2">
                            <p>Een keuze vervangt de lokale regels. Zonder keuzes geldt de bovenliggende toegang. Bij een lijst krijgen alleen gekozen groepen toegang.</p>
                            {Object.entries(actor.options).map(([id,label])=><label key={id}>{label}<select className={input} value={rules[id]??''}
                                onChange={e=>{const copy={...rules};if(e.target.value==='')delete copy[id];else copy[id]=Number(e.target.value);setRules(copy);}}>
                                <option value="">Geen regel</option>{levels.map((l,i)=><option value={i} key={i}>{l}</option>)}</select></label>)}
                            <button className={button} onClick={()=>void write('access',{rules})}>Gevolgen bekijken</button></div>}
                        {check && <section className="space-y-2 rounded-lg border p-3" role="region" aria-label="Bevestiging">
                            <strong>{actions[check.preview.action]} · {check.preview.count} pagina’s in deze tak</strong>
                            <p>Nu · {describe(check.preview.before)}</p><p>Na bevestiging · {describe(check.preview.after)}</p>
                            <p>Controleer ook wie hierdoor eerdere revisies kan lezen.</p>
                            <button className={primary} disabled={busy} onClick={()=>void write(check.preview.action,check.data)}>Wijziging bevestigen</button>
                            <button className={button} onClick={()=>{setCheck(undefined);setPanel('');}}>Annuleren</button></section>}
                    </div>}
                </>}
            </section>
        </div>}
    </div>;
}

Knowledge.layout = { breadcrumbs: [{title:'Organisaties',href:'/dashboard'}] };
