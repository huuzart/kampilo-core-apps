<?php

namespace Tests\Notes\Support;

use App\Models\CoreAccessToken;
use App\Models\Membership;
use App\Models\Organisation;
use App\Models\OrganisationRole;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Kampilo\Contracts\ExecutionContext;

trait NotesFixtures
{
    protected Organisation $a;

    protected Organisation $b;

    protected User $admin;

    protected User $reader;

    protected User $bAdmin;


    /** @var list<string> */
    protected array $notesPermissions = ['notes.records.read', 'notes.records.create', 'notes.records.update', 'notes.records.archive', 'notes.records.note.read', 'notes.records.note.write'];

    protected function notesFixtures(): void
    {
        $this->admin = User::factory()->create();
        $this->reader = User::factory()->create();
        $this->bAdmin = User::factory()->create();
        $this->a = Organisation::query()->create(['name' => 'Synthetic A']);
        $this->b = Organisation::query()->create(['name' => 'Synthetic B']);
        $this->notesJoin($this->admin, $this->a, $this->notesPermissions);
        $this->notesJoin($this->reader, $this->a, ['notes.records.read']);
        $this->notesJoin($this->bAdmin, $this->b, $this->notesPermissions);
        // A has Notes enabled; B deliberately does not.
        foreach ([$this->a, $this->b] as $org) {
            DB::table('organisation_apps')->insert(['organisation_id' => $org->id, 'app_id' => 'kampilo.notes', 'enabled' => $org->id === $this->a->id, 'version' => 1, 'created_at' => now(), 'updated_at' => now()]);
            DB::table('organisation_entitlements')->insert(['organisation_id' => $org->id, 'app_id' => 'kampilo.notes', 'status' => 'active', 'source' => 'test_fixture', 'valid_until' => now()->addDay(), 'created_at' => now(), 'updated_at' => now()]);
        }
    }

    /** @param list<string> $permissions */
    protected function notesJoin(User $actor, Organisation $org, array $permissions): Membership
    {
        $membership = Membership::query()->where('organisation_id', $org->id)->where('user_id', $actor->id)->first() ?? Membership::query()->create(['organisation_id' => $org->id, 'user_id' => $actor->id, 'status' => 'active']);
        $role = OrganisationRole::query()->create(['organisation_id' => $org->id, 'name' => 'Fixture '.Str::uuid()]);
        DB::table('membership_roles')->insert(['organisation_id' => $org->id, 'membership_id' => $membership->id, 'role_id' => $role->id]);
        foreach ($permissions as $permission) {
            DB::table('role_permissions')->insert(['organisation_id' => $org->id, 'role_id' => $role->id, 'permission' => $permission]);
        }

        return $membership;
    }

    protected function notesContext(?User $actor = null, ?Organisation $org = null, ?int $credential = null): ExecutionContext
    {
        return new ExecutionContext(($actor ?? $this->admin)->id, ($org ?? $this->a)->id, (string) Str::uuid(), $credential);
    }

    /** @param list<string>|null $permissions
     * @return array{0:string,1:CoreAccessToken,2:string}
     */
    protected function notesToken(?User $actor = null, ?Organisation $org = null, ?array $permissions = null): array
    {
        $actor ??= $this->admin;
        $actor->refresh();
        $org ??= $this->a;
        $permissions ??= $this->notesPermissions;
        $client = (string) Str::uuid();
        DB::table('api_clients')->insert(['id' => $client, 'organisation_id' => $org->id, 'user_id' => $actor->id, 'name' => 'Limited fixture', 'status' => 'active', 'account_auth_version' => $actor->api_auth_version, 'permissions' => json_encode($permissions, JSON_THROW_ON_ERROR), 'expires_at' => now()->addHour(), 'created_at' => now(), 'updated_at' => now()]);
        $plain = Str::random(40);
        $token = (new CoreAccessToken)->forceFill(['tokenable_type' => $actor->getMorphClass(), 'tokenable_id' => $actor->id, 'name' => 'Limited fixture', 'token' => hash('sha256', $plain), 'abilities' => $permissions, 'expires_at' => now()->addHour(), 'organisation_id' => $org->id, 'api_client_id' => $client]);
        $token->save();

        return [$token->id.'|'.$plain, $token, $client];
    }

    protected function notesFixtureRecord(?Organisation $org = null, string $title = 'Fixture record', ?string $note = null): string
    {
        $id = (string) Str::uuid7();
        DB::table('notes_records')->insert(['public_id' => $id, 'organisation_id' => ($org ?? $this->a)->id, 'title' => $title, 'status' => 'active', 'version' => 1, 'internal_note' => $note, 'created_at' => now(), 'updated_at' => now()]);

        return $id;
    }

    protected function notesApi(?Organisation $org = null, ?string $id = null): string
    {
        return '/api/v1/organisations/'.($org ?? $this->a)->id.'/notes'.($id === null ? '' : '/'.$id);
    }

    protected function notesWeb(?Organisation $org = null, ?string $id = null): string
    {
        return '/organisations/'.($org ?? $this->a)->id.'/notes'.($id === null ? '' : '/'.$id);
    }
}
