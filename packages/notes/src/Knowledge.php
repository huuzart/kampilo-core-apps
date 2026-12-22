<?php

namespace Kampilo\Notes;

use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Kampilo\Contracts\ExecutionContext;
use Kampilo\Contracts\MutationRecorder;
use Kampilo\Contracts\RichText\RichTextDocument;
use Kampilo\Contracts\RichText\RichTextFailure;

final class Knowledge
{
    public function __construct(private PageAccess $access, private MutationRecorder $audit, private RevisionProjects $projects) {}

    private function pages(ExecutionContext $c)
    {
        return DB::table('notes_pages')->where('organisation_id', $c->organisationId);
    }

    private function revisions(ExecutionContext $c)
    {
        return DB::table('notes_revisions')->where('organisation_id', $c->organisationId);
    }

    private function tree(ExecutionContext $c): array
    {
        $tree = [];
        foreach ($this->pages($c)->orderBy('position')->orderBy('id')->get() as $row) {
            $row->rules = json_decode($row->rules, true, 64, JSON_THROW_ON_ERROR);
            $tree[$row->id] = $row;
        }

        return $tree;
    }

    private function content(object $row): array
    {
        $article = RichTextDocument::fromEnvelope(json_decode($row->article, true, 64, JSON_THROW_ON_ERROR), 'standard');
        return ['article' => $article->toEnvelope(), 'title' => $row->title, 'icon' => $row->icon,
            'labels' => $row->labels, 'owner' => $row->owner, 'author' => $row->actor, 'date' => $row->created_at];
    }

    public function read(ExecutionContext $c, array $input): array
    {
        $actor = $this->access->actor($c);
        $tree = $this->tree($c);
        $id = $input['id'] ?? null;
        $query = trim($input['q'] ?? '');
        $marks = DB::table('notes_bookmarks')->where('organisation_id', $c->organisationId)
            ->where('actor', $c->actorId)->get()->keyBy('page');
        $items = $selected = $hits = [];
        foreach ($tree as $key => $p) {
            [$level] = PageAccess::inspect($tree, $key, $actor);
            if (!$level || ($p->batch && $level < 3)) {
                continue;
            }
            $editing = $level >= 2 && $p->draft !== null;
            $selected[$key] = $editing ? $p->draft : $p->published;
            $items[$key] = ['id' => $key, 'parent' => $p->parent, 'archived' => (bool) $p->batch,
                'level' => $level, 'draft' => $editing, 'live' => (bool) $p->published,
                'star' => (bool) ($marks[$key]->star ?? false), 'seen' => $marks[$key]->seen ?? null];
        }
        abort_if($id !== null && !isset($items[$id]), 404);
        $options = $this->projects->options($c);
        $published = [];
        if ($query !== '' || isset($input['revision'])) {
            foreach ($items as $key => $item) {
                if ($item['live'] && !$item['archived']) {
                    $published[$key] = $tree[$key]->published;
                }
            }
        }
        $links = $this->projects->visible($c, $options, array_merge(array_values($selected), array_values($published)));
        foreach (array_chunk($selected, 400, true) as $chunk) {
            foreach ($this->revisions($c)->whereIn('id', array_values($chunk))->get(['id','page','title','icon','created_at']) as $row) {
                if (($chunk[$row->page] ?? null) === $row->id) {
                    $items[$row->page] += $this->projects->resolve($row->page, $items, $selected, $links);
                    $items[$row->page] += ['title' => $row->title, 'icon' => $row->icon, 'date' => $row->created_at];
                }
            }
        }
        if ($query !== '') {
            foreach (array_chunk($published, 300, true) as $chunk) {
                foreach ($this->revisions($c)->whereIn('id', array_values($chunk))->select(['id','page','title','plaintext','created_at'])->cursor() as $r) {
                    if (($chunk[$r->page] ?? null) !== $r->id) {
                        continue;
                    }
                    $title = mb_stripos($r->title, $query) !== false;
                    $offset = mb_stripos($r->plaintext, $query);
                    if ($title || $offset !== false) {
                        $project = $this->projects->resolve($r->page, $items, $published, $links);
                        $item = $items[$r->page];
                        $pin = $item['draft'] || ($item['projectId'] ?? null) !== ($project['projectId'] ?? null)
                            || isset($item['projectInherited']) !== isset($project['projectInherited']);
                        $hits[] = ['id' => $r->page, 'revision' => $pin ? $r->id : null, 'title' => $r->title, 'date' => $r->created_at,
                            ...$project,
                            'rank' => $title ? 0 : 1, 'snippet' => mb_substr($r->plaintext, max(0, (int) $offset - 45), 150)];
                    }
                }
            }
            usort($hits, fn ($a,$b) => [$a['rank'],$a['title']] <=> [$b['rank'],$b['title']]);
        }
        $detail = null;
        if ($id) {
            $p = $tree[$id];
            $level = $items[$id]['level'];
            $revisions = $this->revisions($c)->where('page', $id);
            $revision = $input['revision'] ?? $selected[$id];
            abort_if($level < 2 && $revision !== $p->published, 404);
            $row = (clone $revisions)->where('id', $revision)->first();
            abort_unless($row, 404);
            $detail = $this->content($row) + $items[$id];
            if (isset($input['revision'])) {
                unset($detail['projectId'], $detail['projectInherited']);
                // A published search hit can have a draft ancestor even if this page has no draft.
                $view = $selected;
                if (($published[$id] ?? null) === $revision) {
                    $view = $published;
                } elseif ($revision !== $selected[$id]) {
                    $view[$id] = $revision;
                    $links = $this->projects->visible($c, $options, [$revision]) + $links;
                }
                $detail += $this->projects->resolve($id, $items, $view, $links);
            }
            $detail['version'] = $level >= 2 ? $p->version : $row->version;
            if ($level >= 2) {
                $detail['history'] = $revisions->orderByDesc('version')->get(['id','version','actor','created_at','title'])->all();
                $detail['published'] = $p->published;
            }
            if ($level === 3) {
                $detail['rules'] = $p->rules;
                $detail['inherited'] = PageAccess::inspect($tree, $p->parent, $actor)[1];
                $detail['position'] = $p->position;
            }
        }
        unset($actor['groups']);
        return ['items' => array_values($items), 'page' => $detail, 'actor' => $actor, 'hits' => $hits]
            + ($options === null ? [] : ['projects' => array_values($options)]);
    }

    private function revision(ExecutionContext $c, object $p, array $data): string
    {
        $title = trim($data['title'] ?? '');
        abort_if($title === '' || !is_array($data['article'] ?? null), 422, 'Vul de titel en inhoud in.');
        try {
            $doc = RichTextDocument::fromEnvelope($data['article'], 'standard');
        } catch (RichTextFailure) {
            abort(422, 'Controleer de opmaak en de limiet van 50.000 tekens.');
        }
        $id = (string) Str::uuid7();
        $this->revisions($c)->insert(['organisation_id' => $c->organisationId, 'page' => $p->id, 'id' => $id,
            'actor' => $c->actorId, 'version' => $p->version, 'created_at' => now(), 'title' => $title,
            'article' => json_encode($doc->toEnvelope(), JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE),
            'plaintext' => $doc->toPlainText(), 'labels' => $data['labels'] ?? null,
            'icon' => $data['icon'] ?? null, 'owner' => $data['owner'] ?? null]);

        return $id;
    }

    public function write(ExecutionContext $c, array $data): array
    {
        abort_if(array_key_exists('source', $data) || array_key_exists('sourceVersion', $data), 422);
        return DB::transaction(function () use ($c, $data) {
            $org = $c->organisationId;
            DB::table('notes_write_locks')->insertOrIgnore(['organisation_id' => $org, 'created_at' => now(), 'updated_at' => now()]);
            abort_unless(DB::table('notes_write_locks')->where('organisation_id', $org)->lockForUpdate()->first(), 409);
            $actor = $this->access->actor($c);
            $tree = $this->tree($c);
            $action = $data['action'];
            abort_if(array_key_exists('projectId', $data) && !in_array($action, ['create', 'save'], true), 422);
            $id = $data['id'];
            $parent = $data['parent'] ?? null;
            $new = $action === 'create';
            if ($new) {
                abort_unless($actor['create'], 403);
                abort_if(isset($tree[$id]), 409);
                abort_unless(PageAccess::inspect($tree, $parent, $actor)[0] >= 2 && !isset($tree[$parent]->batch), 404);
                $rules = $data['rules'] ?? [];
                if ($rules) {
                    abort_unless(PageAccess::inspect($tree, $parent, $actor)[0] === 3, 403);
                    foreach ($rules as $group => $value) {
                        abort_unless(isset($actor['options'][$group]) && in_array($value, [0,1,2,3], true), 422);
                    }
                    abort_unless(PageAccess::level([$rules], $actor) === 3, 422);
                }
                $tree[$id] = (object) ['id' => $id, 'organisation_id' => $org, 'parent' => $parent,
                    'position' => $data['position'] ?? count($tree), 'version' => 0, 'batch' => null,
                    'rules' => $rules ? [$rules] : [], 'draft' => null, 'published' => null];
            }
            [$level, $layers] = PageAccess::inspect($tree, $id, $actor);
            $p = $tree[$id];
            abort_unless($level && (!$p->batch || $level === 3), 404);
            if ($action === 'seen' || $action === 'star') {
                $key = ['organisation_id' => $org, 'page' => $id, 'actor' => $c->actorId];
                DB::table('notes_bookmarks')->updateOrInsert($key, $action === 'seen' ? ['seen' => now()] : ['star' => (bool) ($data['star'] ?? false)]);
                return ['id' => $id];
            }
            abort_unless($level >= 2, 403);
            abort_unless($p->batch ? $action === 'restore' : $action !== 'restore', 409);
            abort_unless($new || (int) ($data['version'] ?? -1) === $p->version, 412, 'De pagina is intussen gewijzigd.');
            $p->version++;
            $fields = ['version'];
            if (in_array($action, ['create','save','revert'], true)) {
                $linkInput = $data;
                if ($action === 'revert') {
                    $row = $this->revisions($c)->where('page', $id)->where('id', $data['revision'] ?? null)->first();
                    abort_unless($row, 404);
                    $data = $this->content($row);
                }
                if ($new) {
                    $this->pages($c)->insert([...((array) $p), 'rules' => json_encode($p->rules, JSON_THROW_ON_ERROR)]);
                    $this->audit->record($c, 'notes.pages.create', $id, 1, ['page','rules']);
                }
                $revision = $this->revision($c, $p, $data);
                $this->projects->attach($c, $p, $revision, $linkInput);
                $p->draft = $revision;
                $fields[] = 'draft';
            } elseif ($action === 'publish') {
                abort_unless($actor['publish'], 403);
                abort_unless($p->draft && PageAccess::inspect($tree, $p->parent, $actor)[2], 409, 'Publiceer eerst de bovenliggende pagina.');
                $p->published = $p->draft;
                $p->draft = null;
                $fields[] = 'published';
            } else {
                abort_unless($level === 3, 403);
                $preview = $this->structure($c, $tree, $p, $actor, $layers, $data);
                if ($preview) {
                    return $preview;
                }
                $fields[] = 'structure';
            }
            $values = (array) $p;
            unset($values['id'], $values['organisation_id']);
            $this->pages($c)->where('id', $id)->update([...$values, 'rules' => json_encode($p->rules, JSON_THROW_ON_ERROR)]);
            if (!$new) {
                $this->audit->record($c, 'notes.pages.'.$action, $id, $p->version, $fields);
            }

            return ['id' => $id, 'version' => $p->version];
        });
    }

    private function structure(ExecutionContext $c, array $tree, object $p, array $actor, array $layers, array $data): ?array
    {
        $action = $data['action'];
        $affected = [];
        foreach ($tree as $key => $child) {
            [$level,,, $path] = PageAccess::inspect($tree, $key, $actor);
            if (!in_array($p->id, $path, true)) {
                continue;
            }
            abort_unless($level === 3, 403, 'Je mag deze tak niet volledig beheren.');
            $affected[$key] = $child->version;
        }
        $old = $p->parent;
        $destination = [];
        if ($action === 'move') {
            $parent = $data['parent'] ?? null;
            abort_if(isset($affected[$parent]) || isset($tree[$parent]->batch), 422);
            [$target, $destination, $live] = PageAccess::inspect($tree, $parent, $actor);
            abort_unless($target === 3 && (!$p->published || $live), 403);
            if ($parent !== $old && !($data['adopt'] ?? false)) {
                $p->rules = array_values(array_unique($layers, SORT_REGULAR));
            }
            $p->parent = $parent;
            $p->position = $data['position'] ?? 0;
        } elseif ($action === 'access') {
            abort_unless(array_key_exists('rules', $data), 422);
            $rules = $data['rules'];
            foreach ($rules as $group => $value) {
                abort_unless(isset($actor['options'][$group]) && in_array($value, [0,1,2,3], true), 422);
            }
            $p->rules = $rules ? [$rules] : [];
        } else {
            abort_unless(in_array($action, ['archive','restore'], true) && $actor['archive'], 403);
            abort_if($action === 'restore' && (isset($tree[$old]->batch) || $p->batch !== $p->id), 409, 'Herstel eerst de oorspronkelijke bovenliggende tak.');
        }
        [$afterLevel, $after] = PageAccess::inspect($tree, $p->id, $actor);
        abort_unless($afterLevel === 3, 422, 'Behoud beheer via minstens één van je groepen.');
        $changed = $affected;
        if ($action === 'archive' || $action === 'restore') {
            $batch = $action === 'archive' ? null : $p->id;
            $changed = array_filter($affected, fn ($key) => $tree[$key]->batch === $batch, ARRAY_FILTER_USE_KEY);
        }
        $preview = ['action' => $action, 'count' => count($changed), 'before' => $layers, 'after' => $after,
            'parent' => $p->parent, 'position' => $p->position];
        $token = hash('sha256', json_encode([$c->organisationId, $c->actorId, $preview, $affected, $actor['options'], $p->rules], JSON_THROW_ON_ERROR));
        if (empty($data['confirm'])) {
            return ['preview' => $preview, 'confirm' => $token];
        }
        abort_unless(hash_equals($token, $data['confirm']), 412);
        // Child editors must review their audience again after a move or policy change.
        // Leave independently archived subtrees alone on archive and restore.
        foreach ($changed as $key => $version) {
            $child = $tree[$key];
            if ($action === 'archive' || $action === 'restore') {
                $child->batch = $action === 'archive' ? $p->id : null;
            }
            if ($key !== $p->id) {
                $this->pages($c)->where('id', $key)->update(['batch' => $child->batch, 'version' => $version + 1]);
                $this->audit->record($c, 'notes.pages.'.$action, $key, $version + 1, ['inherited_context']);
            }
        }

        return null;
    }
}
