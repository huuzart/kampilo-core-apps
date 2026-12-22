<?php

namespace Tests\Notes\Feature;

require_once __DIR__.'/../Support/NotesFixtures.php';

use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Kampilo\Contracts\ExecutionContext;
use Kampilo\Contracts\ProjectLinkOptions;
use Kampilo\Contracts\RichText\RichTextDocument;
use Kampilo\Notes\Knowledge;
use Kampilo\Notes\PageAccess;
use Tests\Notes\Support\NotesFixtures;
use Tests\TestCase;

final class KnowledgeTest extends TestCase
{
    use NotesFixtures, RefreshDatabase;

    private string $id;
    private Knowledge $book;

    protected function setUp(): void
    {
        parent::setUp();
        $this->withoutVite();
        $this->notesPermissions = array_merge($this->notesPermissions, [
            'notes.records.pages.edit', 'notes.records.pages.publish', 'notes.records.pages.manage',
        ]);
        $this->notesFixtures();
        $this->book = app(Knowledge::class);
        $this->id = (string) Str::uuid();
    }

    private function publishedPage(string $title, ?string $parent = null, ?string $project = null): string
    {
        $this->id = (string) Str::uuid();
        $data = ['parent' => $parent] + $this->document($title);
        if ($project !== null) {
            $data['projectId'] = $project;
        }
        $this->change('create', 0, $data);
        $this->change('publish', 1);

        return $this->id;
    }

    public function test_inheritance_tracks_changes_without_copying_links_and_pins_published_search(): void
    {
        [$first, $next] = array_column($this->projectChoices()->items, 'id');
        $root = $this->publishedPage('Keuken', null, $first);
        $child = $this->publishedPage('Afwas', $root);
        $leaf = $this->publishedPage('Spoelbak', $child);
        $this->change('save', 2, $this->document('Grote spoelbak'));
        $this->change('publish', 3);
        $this->assertDatabaseCount('notes_revision_projects', 1);
        $this->id = $root;
        $this->change('save', 2, ['projectId' => $next] + $this->document('Keuken'));
        $query = ['id' => $leaf, 'q' => 'spoelbak'];
        $edit = $this->book->read($this->notesContext(), $query);
        $reader = $this->notesContext($this->reader);
        $this->assertSame($next, $edit['page']['projectId']);
        $this->assertTrue($edit['page']['projectInherited']);
        $this->assertSame($next, array_column($edit['items'], null, 'id')[$child]['projectId']);
        $this->assertSame($first, $this->book->read($reader, $query)['page']['projectId']);
        $hit = $edit['hits'][0];
        $this->assertSame($first, $hit['projectId']);
        $this->assertTrue($hit['projectInherited']);
        $this->assertNotNull($hit['revision']);
        $detail = $this->book->read($this->notesContext(), ['id' => $leaf, 'revision' => $hit['revision']]);
        $this->assertSame($first, $detail['page']['projectId']);
        $this->change('publish', 3);
        $this->assertSame($next, $this->book->read($reader, $query)['hits'][0]['projectId']);
        $this->change('save', 4, ['projectId' => null] + $this->document('Keuken'));
        $this->change('publish', 5);
        $this->assertArrayNotHasKey('projectId', $this->book->read($reader, $query)['page']);
        $this->assertDatabaseCount('notes_revision_projects', 2);
    }

    public function test_nearest_explicit_link_can_be_reset_and_moving_a_branch_changes_its_project(): void
    {
        [$first, $second] = array_column($this->projectChoices()->items, 'id');
        $root = $this->publishedPage('A', null, $first);
        $other = $this->publishedPage('B', null, $second);
        $child = $this->publishedPage('Keuken', $root, $second);
        $leaf = $this->publishedPage('Afwas', $child);
        $read = fn ($id) => $this->book->read($this->notesContext(), ['id' => $id])['page'];
        $this->assertSame($second, $read($leaf)['projectId']);
        $this->assertArrayNotHasKey('projectInherited', $read($child));
        $this->id = $child;
        $this->change('save', 2, ['projectId' => null] + $this->document('Keuken'));
        $this->change('publish', 3);
        $this->assertTrue($read($child)['projectInherited']);
        $this->assertSame($first, $read($leaf)['projectId']);
        $this->confirmChange('move', 4, ['parent' => $other]);
        $this->assertSame($second, $read($leaf)['projectId']);
        $this->confirmChange('move', 5, ['parent' => null]);
        $this->assertArrayNotHasKey('projectId', $read($leaf));
        $this->assertArrayNotHasKey('projectInherited', $read($child));
    }

    public function test_hidden_override_blocks_fallback_without_disclosing_the_project(): void
    {
        $choices = $this->projectChoices();
        [$first, $second] = array_column($choices->items, 'id');
        $root = $this->publishedPage('Kamp', null, $first);
        $child = $this->publishedPage('Keuken', $root, $second);
        $leaf = $this->publishedPage('Afwas', $child);
        unset($choices->items[1]);
        $query = ['id' => $leaf, 'q' => 'Afwas'];
        $result = $this->book->read($this->notesContext(), $query);
        $this->assertArrayNotHasKey('projectId', $result['page']);
        $this->assertArrayNotHasKey('projectInherited', $result['hits'][0]);
        $this->assertArrayNotHasKey('projectId', $result['hits'][0]);
        $this->assertStringNotContainsString($second, json_encode($result, JSON_THROW_ON_ERROR));
        $choices->allowed = false;
        $result = $this->book->read($this->notesContext(), $query);
        $this->assertArrayNotHasKey('projects', $result);
        $this->assertSame([], array_column($result['items'], 'projectId'));
    }

    private function change(string $action, int $version, array $extra = []): array
    {
        return $this->book->write($this->notesContext(), ['action' => $action, 'id' => $this->id, 'version' => $version] + $extra);
    }

    private function document(string $title): array
    {
        return ['title' => $title, 'article' => RichTextDocument::fromPlainText(str_repeat('é', 6000).' vaatwasser', 'standard')->toEnvelope()];
    }

    private function projectChoices(): ProjectLinkOptions
    {
        $choices = new class($this->a->id) implements ProjectLinkOptions {
            public bool $allowed = true;
            public array $items;

            public function __construct(private string $organisation)
            {
                $this->items = [
                    ['id' => (string) Str::uuid(), 'name' => 'Zomerkamp', 'active' => true, 'archived' => false],
                    ['id' => (string) Str::uuid(), 'name' => 'Winterkamp', 'active' => false, 'archived' => false],
                    ['id' => (string) Str::uuid(), 'name' => 'Archief', 'active' => false, 'archived' => true],
                ];
            }

            public function forLinks(ExecutionContext $context): array
            {
                abort_unless($this->allowed && $context->organisationId === $this->organisation && $context->credentialId === null, 403);
                return $this->items;
            }
        };
        $this->app->instance(ProjectLinkOptions::class, $choices);

        return $choices;
    }

    public function test_links_follow_each_revision_and_search_uses_the_published_project(): void
    {
        [$first, $next] = array_column($this->projectChoices()->items, 'id');
        $this->change('create', 0, ['projectId' => $first] + $this->document('Afwas'));
        $this->change('publish', 1);
        $this->change('save', 2, ['projectId' => $next] + $this->document('Opruimen'));
        $query = ['id' => $this->id, 'q' => 'vaatwasser'];
        $read = $this->book->read($this->notesContext($this->reader), $query);
        $edit = $this->book->read($this->notesContext(), $query);
        $this->assertSame($first, $read['page']['projectId']);
        $this->assertSame($first, $read['items'][0]['projectId']);
        $this->assertSame($next, $edit['page']['projectId']);
        $this->assertSame($next, $edit['items'][0]['projectId']);
        $this->assertSame($first, $edit['hits'][0]['projectId']);
        $historic = ['revision' => $edit['hits'][0]['revision']];
        $this->assertSame($first, $this->book->read($this->notesContext(), $query + $historic)['page']['projectId']);
        $this->change('revert', 3, $historic);
        $this->assertSame($first, $this->book->read($this->notesContext(), $query)['page']['projectId']);
        $this->change('save', 4, ['projectId' => null] + $this->document('Afwas'));
        $this->assertArrayNotHasKey('projectId', $this->book->read($this->notesContext(), $query)['page']);
        $this->change('publish', 5);
        $unlinked = $this->book->read($this->notesContext($this->reader), $query);
        $this->assertArrayNotHasKey('projectId', $unlinked['hits'][0]);
        $this->assertArrayNotHasKey('projectId', $unlinked['page']);
        $this->assertDatabaseCount('notes_revision_projects', 3);
    }

    public function test_hidden_links_survive_text_edits_and_cannot_be_removed_without_access(): void
    {
        $choices = $this->projectChoices();
        $project = $choices->items[0]['id'];
        $this->change('create', 0, ['projectId' => $project] + $this->document('Afwas'));
        $this->change('publish', 1);
        $url = $this->notesWeb().'/pages';
        [$token] = $this->notesToken();
        $this->withToken($token)->getJson($this->notesApi().'/pages?q=vaatwasser')
            ->assertOk()->assertJsonMissingPath('projects')->assertDontSee($project);
        $choices->allowed = false;
        $this->actingAs($this->admin)->getJson($url.'?id='.$this->id.'&q=vaatwasser')
            ->assertOk()->assertJsonMissingPath('projects')->assertDontSee($project)->assertDontSee('Zomerkamp');
        $this->withHeader('If-Match', '"2"')->postJson($url,
            ['action' => 'save', 'id' => $this->id, 'projectId' => null] + $this->document('Opruimen'))->assertForbidden();
        $this->change('save', 2, $this->document('Opruimen'));
        $choices->allowed = true;
        $this->assertSame($project, $this->book->read($this->notesContext(), ['id' => $this->id])['page']['projectId']);
        $this->assertDatabaseCount('notes_revision_projects', 2);
    }

    public function test_unknown_and_archived_projects_cannot_be_attached_even_by_memo_admins(): void
    {
        $choices = $this->projectChoices();
        foreach ([(string) Str::uuid(), $choices->items[2]['id'], 'invalid'] as $id) {
            $this->actingAs($this->admin)->postJson($this->notesWeb().'/pages',
                ['action' => 'create', 'id' => $this->id, 'projectId' => $id] + $this->document('Afwas'))->assertUnprocessable();
        }
        $this->assertDatabaseCount('notes_pages', 0);
        $this->assertDatabaseCount('notes_revisions', 0);
        $this->assertDatabaseCount('notes_revision_projects', 0);
    }

    public function test_interne_tekst_en_concept_blijven_afgeschermd_op_web_en_api(): void
    {
        $this->notesFixtureRecord(note: 'verborgenbron');
        $this->change('create', 0, $this->document('Afwas'));
        $url = $this->notesWeb().'/pages?id='.$this->id;
        $this->actingAs($this->reader)->getJson($url)->assertNotFound();
        $this->change('publish', 1);
        $this->change('save', 2, $this->document('Werkversie'));
        $this->getJson($url)->assertOk()->assertJsonPath('page.title', 'Afwas')->assertDontSee('Werkversie');
        [$token] = $this->notesToken(permissions: ['notes.records.read']);
        $api = $this->notesApi().'/pages';
        $this->withToken($token)->getJson($api.'?q=vaatwasser')->assertOk()->assertJsonCount(1, 'hits')->assertDontSee('Werkversie');
        $this->getJson($api.'?q=verborgenbron')->assertOk()->assertJsonCount(0, 'hits');
        $this->withHeader('If-Match', '"3"')->postJson($api, ['id' => $this->id, 'action' => 'publish'])->assertForbidden();
    }

    public function test_beleid_wordt_opnieuw_gecontroleerd_voor_favorieten_en_oude_links(): void
    {
        $this->change('create', 0, $this->document('Bestuur'));
        $this->change('publish', 1);
        $reader = $this->notesContext($this->reader);
        $this->book->write($reader, ['action' => 'star', 'star' => true, 'id' => $this->id]);
        $group = DB::table('organisation_roles')->join('membership_roles', 'membership_roles.role_id', 'organisation_roles.id')
            ->join('memberships', 'memberships.id', 'membership_roles.membership_id')
            ->where('memberships.user_id', $this->admin->id)->where('memberships.organisation_id', $this->a->id)
            ->value('organisation_roles.public_id');
        $policy = ['rules' => [$group => 3]];
        $preview = $this->change('access', 2, $policy);
        $this->assertCount(1, $this->book->read($reader, [])['items']);
        $this->change('access', 2, $policy + ['confirm' => $preview['confirm']]);
        $this->assertSame([], $this->book->read($reader, ['q' => 'Bestuur'])['hits']);
        $this->assertSame([], $this->book->read($reader, [])['items']);
        $this->actingAs($this->reader)->getJson($this->notesWeb().'/pages?id='.$this->id)->assertNotFound();
        $this->assertSame(0, PageAccess::level([['a' => 3, 'b' => 0]], ['groups' => ['a','b'], 'level' => 3]));
    }

    public function test_conflict_en_herstel_maken_geen_stille_overschrijving(): void
    {
        $this->change('create', 0, $this->document('Eerste'));
        $this->change('publish', 1);
        $this->change('save', 2, $this->document('Tweede'));
        $url = $this->notesWeb().'/pages';
        $this->actingAs($this->admin)->withHeader('If-Match', '"2"')->postJson($url,
            ['action' => 'save', 'id' => $this->id] + $this->document('Conflict'))->assertStatus(412);
        $page = $this->book->read($this->notesContext(), ['id' => $this->id])['page'];
        $this->change('revert', 3, ['revision' => $page['published']]);
        $this->assertDatabaseCount('notes_revisions', 3);
        $this->assertSame('Eerste', $this->book->read($this->notesContext(), ['id' => $this->id])['page']['title']);
    }

    public function test_search_opens_published_revision_even_when_an_editor_has_a_draft(): void
    {
        $this->change('create', 0, $this->document('Gepubliceerde werkwijze'));
        $this->change('publish', 1);
        $this->change('save', 2, $this->document('Onvoltooid concept'));
        $ctx = $this->notesContext();
        $result = $this->book->read($ctx, ['q' => 'Gepubliceerde']);
        $hit = $result['hits'][0];
        $this->assertNotNull($hit['revision']);
        $opened = $this->book->read($ctx, ['id' => $hit['id'], 'revision' => $hit['revision']]);
        $this->assertSame('Gepubliceerde werkwijze', $opened['page']['title']);
        $this->assertSame($opened['page']['published'], $hit['revision']);
        $this->assertSame([], $this->book->read($ctx, ['q' => 'Onvoltooid'])['hits']);
    }

    private function confirmChange(string $action, int $version, array $extra = []): array
    {
        $preview = $this->change($action, $version, $extra);
        $this->change($action, $version, $extra + ['confirm' => $preview['confirm']]);

        return $preview['preview'];
    }

    public function test_parent_access_change_invalidates_child_publish_and_move_keeps_restrictions(): void
    {
        $root = $this->id;
        $this->change('create', 0, $this->document('Keuken'));
        $this->change('publish', 1);
        $this->id = $child = (string) Str::uuid();
        $this->change('create', 0, ['parent' => $root] + $this->document('Oven'));
        $this->id = $root;
        $group = DB::table('organisation_roles')->join('membership_roles', 'membership_roles.role_id', 'organisation_roles.id')
            ->join('memberships', 'memberships.id', 'membership_roles.membership_id')
            ->where('memberships.user_id', $this->admin->id)->where('memberships.organisation_id', $this->a->id)
            ->value('organisation_roles.public_id');
        $this->assertSame(2, $this->confirmChange('access', 2, ['rules' => [$group => 3]])['count']);
        $this->actingAs($this->admin)->withHeader('If-Match', '"1"')->postJson($this->notesWeb().'/pages',
            ['action' => 'publish', 'id' => $child])->assertStatus(412);
        $this->id = $child;
        $this->change('publish', 2);
        $this->confirmChange('move', 3, ['parent' => null]);
        $this->assertSame([], $this->book->read($this->notesContext($this->reader), [])['items']);
        $this->assertSame('Oven', $this->book->read($this->notesContext(), ['id' => $child])['page']['title']);
    }

    public function test_archiving_and_restoring_a_branch_preserves_independent_archives(): void
    {
        $root = $this->id;
        $this->change('create', 0, $this->document('Kamp'));
        $this->change('publish', 1);
        $this->id = $child = (string) Str::uuid();
        $this->change('create', 0, ['parent' => $root] + $this->document('Vorige editie'));
        $this->confirmChange('archive', 1);
        $this->id = $root;
        $this->assertSame(1, $this->confirmChange('archive', 2)['count']);
        $this->assertSame(1, $this->confirmChange('restore', 3)['count']);
        $this->assertTrue($this->book->read($this->notesContext(), ['id' => $child])['page']['archived']);
        $this->assertFalse($this->book->read($this->notesContext(), ['id' => $root])['page']['archived']);
    }

    public function test_unsupported_source_never_copies_private_text_into_a_page(): void
    {
        $source = $this->notesFixtureRecord(note: 'Privétekst');
        $this->notesJoin($this->reader, $this->a, ['notes.records.create', 'notes.records.pages.edit']);
        foreach ([$this->reader, $this->admin] as $user) {
            $this->actingAs($user)->postJson($this->notesWeb().'/pages', [
                'id' => $this->id, 'action' => 'create', 'source' => $source, 'sourceVersion' => 1,
            ] + $this->document('Veilige titel'))->assertUnprocessable()->assertDontSee('Privétekst');
        }
        $this->assertDatabaseCount('notes_pages', 0);
        $this->assertDatabaseCount('notes_revisions', 0);
        $this->assertDatabaseHas('notes_records', ['internal_note' => 'Privétekst']);
        $this->assertSame([], $this->book->read($this->notesContext(), ['q' => 'Privétekst'])['hits']);
    }
}
