<?php

namespace Tests\Notes\Feature;

require_once __DIR__.'/../Support/NotesFixtures.php';

use App\Models\User;
use App\Notifications\NotificationRunner;
use App\Notifications\NotificationService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Mail\Mailer;
use Illuminate\Mail\Transport\ArrayTransport;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Str;
use Kampilo\Notes\NotesRecords;
use Symfony\Component\HttpKernel\Exception\HttpException;
use Tests\Notes\Support\NotesFixtures;
use Tests\TestCase;

class NotesNotificationsTest extends TestCase
{
    use NotesFixtures, RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->notesFixtures();
        foreach ([$this->admin, $this->reader, $this->bAdmin] as $actor) {
            $org = $actor->id === $this->bAdmin->id ? $this->b : $this->a;
            $role = DB::table('memberships')->join('membership_roles', 'membership_roles.membership_id', '=', 'memberships.id')->where('memberships.user_id', $actor->id)->where('memberships.organisation_id', $org->id)->value('membership_roles.role_id');
            foreach (['core.notifications.read', 'core.notifications.update'] as $permission) {
                DB::table('role_permissions')->insert(['organisation_id' => $org->id, 'role_id' => $role, 'permission' => $permission]);
            }
        }
    }

    public function test_real_notes_event_has_one_item_per_current_a_recipient_no_b_item_and_safe_link(): void
    {
        $key = (string) Str::uuid();
        $input = ['title' => 'Sensitive synthetic title', 'internal_note' => 'Private synthetic note'];
        $record = app(NotesRecords::class)->create($this->notesContext(), $input, $key);
        app(NotesRecords::class)->create($this->notesContext(), $input, $key);
        app(NotificationRunner::class)->run();
        app(NotificationRunner::class)->run();
        $notifications = app(NotificationService::class);
        $admin = $notifications->inbox($this->notesContext());
        $reader = $notifications->inbox($this->notesContext($this->reader));
        $b = $notifications->inbox($this->notesContext($this->bAdmin, $this->b));
        $this->assertSame(1, $admin['unreadCount']);
        $this->assertCount(1, $admin['items']);
        $this->assertSame(1, $reader['unreadCount']);
        $this->assertCount(1, $reader['items']);
        $this->assertSame(0, $b['unreadCount']);
        $this->assertSame([], $b['items']);
        $this->assertDatabaseCount('notification_outbox', 1);
        $this->assertDatabaseCount('notification_inbox', 2);
        $this->assertStringNotContainsString('Sensitive synthetic title', json_encode($admin, JSON_THROW_ON_ERROR));
        $this->assertStringNotContainsString('Private synthetic note', json_encode($reader, JSON_THROW_ON_ERROR));
        $this->assertSame('Memo bijgewerkt', $reader['items'][0]['title']);
        $this->assertStringNotContainsStringIgnoringCase('notitie', $reader['items'][0]['text']);
        $this->assertStringNotContainsString($record['public_id'], json_encode($reader, JSON_THROW_ON_ERROR));
        $item = $reader['items'][0]['id'];
        $this->assertSame($this->notesWeb().'/knowledge', $notifications->open($this->notesContext($this->reader), $item));
        $notifications->markRead($this->notesContext($this->reader), $item, true);
        $this->assertSame(0, $notifications->inbox($this->notesContext($this->reader))['unreadCount']);
        $this->assertSame(1, $notifications->inbox($this->notesContext())['unreadCount']);
    }

    public function test_pending_recipient_selection_only_shrinks_after_revocation_and_never_adds_new_members(): void
    {
        app(NotesRecords::class)->create($this->notesContext(), ['title' => 'Selected recipients'], (string) Str::uuid());
        DB::table('memberships')->where('user_id', $this->reader->id)->where('organisation_id', $this->a->id)->update(['status' => 'revoked']);
        $new = User::factory()->create();
        $this->notesJoin($new, $this->a, ['notes.records.read', 'core.notifications.read']);
        app(NotificationRunner::class)->run();
        $this->assertDatabaseCount('notification_inbox', 1);
        $this->assertDatabaseHas('notification_inbox', ['organisation_id' => $this->a->id, 'user_id' => $this->admin->id]);
        $this->assertDatabaseMissing('notification_inbox', ['user_id' => $new->id]);
        $this->assertSame([], app(NotificationService::class)->inbox($this->notesContext($new))['items']);
    }

    public function test_notes_preference_dispatch_uses_framework_memory_transport_with_no_sensitive_mail_and_no_retry_duplicate(): void
    {
        $notifications = app(NotificationService::class);
        $notifications->setPreference($this->notesContext(), 'notes', true);
        $transport = new ArrayTransport;
        $mailer = new Mailer('notes-memory-proof', app('view'), $transport, app('events'));
        $mailer->alwaysFrom('no-reply@example.test', 'Kampilo Test');
        $original = Mail::getFacadeRoot();
        Mail::swap($mailer);
        // SMTP-labelled config exercises the guarded adapter, but the swapped transport is strictly in memory.
        config(['notifications.live_email_enabled' => true, 'notifications.allowed_recipient' => $this->admin->email, 'mail.default' => 'smtp', 'mail.mailers.smtp.timeout' => 5]);
        try {
            $record = app(NotesRecords::class)->create($this->notesContext(), ['title' => 'Not for email', 'internal_note' => 'Confidential note'], (string) Str::uuid());
            app(NotificationRunner::class)->run();
            app(NotificationRunner::class)->run();
            $this->assertCount(1, $transport->messages());
            $message = $transport->messages()->first()->getOriginalMessage();
            $this->assertSame([$this->admin->email], array_map(static fn ($address) => $address->getAddress(), $message->getTo()));
            $this->assertSame([], $message->getCc());
            $this->assertStringNotContainsString('Not for email', $message->getTextBody());
            $this->assertStringNotContainsString('Confidential note', $message->getTextBody());
            $this->assertStringContainsString('Open Kampilo', $message->getTextBody());
            $this->assertDatabaseHas('notification_deliveries', ['user_id' => $this->admin->id, 'status' => 'provideraccepted']);
            $this->assertDatabaseHas('notes_records', ['public_id' => $record['public_id']]);
        } finally {
            Mail::swap($original);
        }
    }

    public function test_current_app_deactivation_hides_existing_inbox_count_and_rejects_old_link(): void
    {
        app(NotesRecords::class)->create($this->notesContext(), ['title' => 'Before deactivation'], (string) Str::uuid());
        app(NotificationRunner::class)->run();
        $notifications = app(NotificationService::class);
        $item = $notifications->inbox($this->notesContext())['items'][0]['id'];
        DB::table('organisation_apps')->where('organisation_id', $this->a->id)->update(['enabled' => false]);
        $this->assertSame(0, $notifications->inbox($this->notesContext())['unreadCount']);
        $this->assertSame([], $notifications->inbox($this->notesContext())['items']);
        try {
            $notifications->open($this->notesContext(), $item);
            $this->fail('An old notification link must recheck current app/resource access.');
        } catch (HttpException $exception) {
            $this->assertSame(404, $exception->getStatusCode());
        }
    }
}
