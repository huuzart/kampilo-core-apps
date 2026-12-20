<?php

namespace Tests\Notes\Feature;

require_once __DIR__.'/../Support/NotesFixtures.php';

use Illuminate\Database\Events\QueryExecuted;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Kampilo\Contracts\RolePresetDefinition;
use Kampilo\Contracts\RolePresetRegistry;
use Kampilo\Notes\NotesRecords;
use Kampilo\Notes\NotesServiceProvider;
use RecursiveDirectoryIterator;
use RecursiveIteratorIterator;
use Tests\Notes\Support\NotesFixtures;
use Tests\TestCase;

class NotesArchitectureTest extends TestCase
{
    use NotesFixtures, RefreshDatabase;

    public function test_current_app_presets_match_runtime_and_create_no_actor_assignments(): void
    {
        $manifest = json_decode((string) file_get_contents(__DIR__.'/../../manifest.json'), true, 64, JSON_THROW_ON_ERROR);
        $this->assertSame('0.2.0', $manifest['version']);
        $this->assertSame('>=2.0.0-alpha.39 <3.0.0', $manifest['requires']['core']);
        $this->assertSame('>=1.8.0 <2.0.0', $manifest['requires']['contracts']);
        $expected = RolePresetDefinition::normalize(NotesRecords::APP, array_map(fn ($preset) => RolePresetDefinition::fromManifest(NotesRecords::APP, $preset), $manifest['role_presets']));
        $this->assertEquals($expected, app(RolePresetRegistry::class)->presets(NotesRecords::APP));
        $this->assertDatabaseCount('organisation_roles', 0);
        $this->assertDatabaseCount('membership_roles', 0);
        $this->assertDatabaseCount('delegation_limits', 0);
    }

    public function test_manifest_has_its_own_versioned_registration_and_api_contract(): void
    {
        $manifest = json_decode((string) file_get_contents(__DIR__.'/../../manifest.json'), true, 64, JSON_THROW_ON_ERROR);
        $this->assertSame('kampilo.notes', $manifest['id']);
        $this->assertSame('0.2.0', $manifest['version']);
        $this->assertSame('Kampilo\\Notes\\NotesServiceProvider', $manifest['provider']);
        $this->assertSame('>=2.0.0-alpha.39 <3.0.0', $manifest['requires']['core']);
        $this->assertSame('>=1.8.0 <2.0.0', $manifest['requires']['contracts']);
        $this->assertCount(9, $manifest['permissions']);
        foreach ($manifest['permissions'] as $permission) {
            $this->assertStringStartsWith('notes.records.', $permission);
        }
        $this->assertSame('notes.record.created', $manifest['notification_types'][0]['id']);
        $this->assertSame('/organisations/{organisation}/notes', $manifest['navigation']['path']);
        $this->assertTrue($this->app->providerIsLoaded(NotesServiceProvider::class));
    }

    public function test_package_sources_only_use_neutral_contracts_and_own_sql_tables(): void
    {
        $files = new RecursiveIteratorIterator(new RecursiveDirectoryIterator(__DIR__.'/../../src'));
        $checked = 0;
        foreach ($files as $file) {
            if (! $file->isFile() || $file->getExtension() !== 'php') {
                continue;
            }
            $source = (string) file_get_contents($file->getPathname());
            $this->assertDoesNotMatchRegularExpression('/\bApp\\\\/', $source, $file->getFilename().' imports Core internals.');
            $this->assertDoesNotMatchRegularExpression('/Kampilo\\\\(?:Core|Control)\\\\/', $source);
            $this->assertDoesNotMatchRegularExpression('/\b(?:Mail|Http|Notification)::/', $source, 'App cannot build an independent notification or transport circuit.');
            preg_match_all('/DB::table\(\x27([^\x27]+)\x27\)/', $source, $matches);
            foreach ($matches[1] as $table) {
                $this->assertStringStartsWith('notes_', $table, 'App SQL must stay inside its owned data.');
            }
            $checked++;
        }
        $this->assertGreaterThanOrEqual(6, $checked);
    }

    public function test_actual_resource_reads_always_bind_the_explicit_tenant_to_the_sql_query(): void
    {
        $this->notesFixtures();
        $id = $this->notesFixtureRecord();
        $this->notesFixtureRecord($this->b, 'Foreign');
        $queries = [];
        DB::listen(function (QueryExecuted $event) use (&$queries): void {
            if (preg_match('/from\s+["`]notes_records["`]/i', $event->sql)) {
                $queries[] = $event;
            }
        });
        $operations = app(NotesRecords::class);
        $operations->detail($this->notesContext(), $id);
        $operations->listing($this->notesContext(), ['search' => 'Fixture']);
        $this->assertCount(2, $queries);
        foreach ($queries as $query) {
            $this->assertStringContainsString('organisation_id', $query->sql);
            $this->assertContains($this->a->id, $query->bindings);
            $this->assertNotContains($this->b->id, $query->bindings);
        }
    }

    public function test_actual_seven_api_routes_match_the_published_operation_catalogue(): void
    {
        $api = json_decode((string) file_get_contents(__DIR__.'/../../openapi.json'), true, 64, JSON_THROW_ON_ERROR);
        $expected = [];
        foreach ($api['paths'] as $uri => $path) {
            foreach (['get', 'post', 'patch', 'delete'] as $method) {
                if (isset($path[$method])) {
                    $expected[strtoupper($method).' '.ltrim($uri, '/')] = $path[$method]['operationId'];
                }
            }
        }
        $actual = [];
        $operations = ['api.notes.pages.read' => 'notes.pages.read', 'api.notes.pages.write' => 'notes.pages.write', 'api.notes.index' => 'notes.records.list', 'api.notes.show' => 'notes.records.show', 'api.notes.store' => 'notes.records.create', 'api.notes.update' => 'notes.records.update', 'api.notes.archive' => 'notes.records.archive'];
        foreach ($this->app['router']->getRoutes() as $route) {
            if (! str_starts_with($route->getName() ?? '', 'api.notes.')) {
                continue;
            }
            foreach (array_diff($route->methods(), ['HEAD']) as $method) {
                $actual[$method.' '.$route->uri()] = $operations[$route->getName()] ?? 'UNREGISTERED';
            }
        }
        ksort($expected);
        ksort($actual);
        $this->assertCount(7, $actual);
        $this->assertSame($expected, $actual);
    }
}
