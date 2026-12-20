<?php

namespace Tests\Notes\Feature;

require_once __DIR__.'/../Support/NotesFixtures.php';

use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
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

    private function change(string $action, int $version, array $extra = []): array
    {
        return $this->book->write($this->notesContext(), ['action' => $action, 'id' => $this->id, 'version' => $version] + $extra);
    }

    private function document(string $title): array
    {
        return ['title' => $title, 'article' => RichTextDocument::fromPlainText(str_repeat('é', 6000).' vaatwasser', 'standard')->toEnvelope()];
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
}
