<?php

declare(strict_types=1);

use App\Apps\InstalledApps;
use Illuminate\Contracts\Console\Kernel as ConsoleKernel;
use Illuminate\Contracts\Http\Kernel;
use Illuminate\Http\Request;

try {
    if ($argc !== 2 || getenv('APP_ENV') !== 'production' || getenv('APP_DEBUG') !== 'false' || getenv('APP_URL') !== 'https://localhost') {
        throw new RuntimeException('SMOKE_GUARD');
    }

    $root = realpath($argv[1]);

    if ($root === false || ! is_file($root.'/public/build/manifest.json')) {
        throw new RuntimeException('BUILT_ASSETS_REQUIRED');
    }

    require $root.'/vendor/autoload.php';
    require_once __DIR__.'/rich-text-smoke.php';
    kampiloRichTextSmoke($root);
    $app = require $root.'/bootstrap/app.php';
    $app->make(ConsoleKernel::class)->bootstrap();

    if (config('app.debug') !== false || $app->make('router')->has('register')) {
        throw new RuntimeException('UNSAFE_APPLICATION_DEFAULT');
    }

    $distribution = getenv('KAMPILO_SMOKE_DISTRIBUTION');
    if ($distribution !== 'core-apps') {
        throw new RuntimeException('DISTRIBUTION_SMOKE_GUARD');
    }
    $application = 'core';
    if (config('version.application') !== $application) {
        throw new RuntimeException('DISTRIBUTION_APPLICATION_MISMATCH');
    }
    $app->setLocale('nl');
    $app->make('translator')->setFallback('nl');
    if (__('auth.failed') !== 'Dit e-mailadres of wachtwoord klopt niet.'
        || __('auth.throttle', ['seconds' => 60, 'minutes' => 1]) !== 'Te veel aanmeldpogingen. Probeer het over 60 seconden opnieuw.'
        || __('The provided password was incorrect.') !== 'Je wachtwoord klopt niet.'
        || __('passwords.token') !== 'Deze wachtwoordlink is ongeldig of verlopen. Vraag een nieuwe link aan.') {
        throw new RuntimeException('ARTIFACT_AUTH_TRANSLATION');
    }
    if (__('The provided two factor authentication code was invalid.') !== 'Deze authenticatiecode klopt niet. Probeer de actuele code uit je authenticator-app.'
        || __('The provided two factor recovery code was invalid.') !== 'Deze herstelcode is ongeldig of al gebruikt. Gebruik een andere herstelcode.'
        || __('Password updated.') !== 'Je wachtwoord is gewijzigd.'
        || __('Profile updated.') !== 'Je gegevens zijn opgeslagen.') {
        throw new RuntimeException('ARTIFACT_MFA_TRANSLATION');
    }
    $validation = \Illuminate\Support\Facades\Validator::make([], ['code' => ['required']]);
    if (! $validation->fails() || $validation->errors()->first('code') !== 'Vul authenticatiecode in.') {
        throw new RuntimeException('ARTIFACT_MFA_FIELD_TRANSLATION');
    }
    if ($application === 'core') {
        $app->setLocale('nl');
        $app->make('translator')->setFallback('nl');
        $app->instance(\Illuminate\Contracts\Validation\UncompromisedVerifier::class, new class implements \Illuminate\Contracts\Validation\UncompromisedVerifier
        {
            public function verify($data): bool { return true; }
        });
        $cases = [
            ['Aa1!xxxx', 'Aa1!xxxx', 'Je wachtwoord moet minstens 12 tekens bevatten.'],
            ['synthetic-password-42!', 'synthetic-password-42!', 'Je wachtwoord moet een hoofdletter en een kleine letter bevatten.'],
            ['Synthetic-Password-Long!', 'Synthetic-Password-Long!', 'Je wachtwoord moet minstens een cijfer bevatten.'],
            ['SyntheticPasswordLong42', 'SyntheticPasswordLong42', 'Je wachtwoord moet minstens een speciaal teken bevatten.'],
            ['Synthetic-Password-Long42!', 'Different-Synthetic-Password42!', 'De herhaling van je wachtwoord komt niet overeen.'],
        ];
        foreach ($cases as [$password, $confirmation, $message]) {
            $validation = \Illuminate\Support\Facades\Validator::make(['password' => $password, 'password_confirmation' => $confirmation], ['password' => ['required', 'string', \Illuminate\Validation\Rules\Password::defaults(), 'confirmed']]);
            if (! $validation->fails() || $validation->errors()->first('password') !== $message) {
                throw new RuntimeException('ARTIFACT_PASSWORD_TRANSLATION');
            }
        }
        $app->instance(\Illuminate\Contracts\Validation\UncompromisedVerifier::class, new class implements \Illuminate\Contracts\Validation\UncompromisedVerifier
        {
            public function verify($data): bool { return false; }
        });
        $validation = \Illuminate\Support\Facades\Validator::make(['password' => 'Strong-Synthetic-Password-42!'], ['password' => [\Illuminate\Validation\Rules\Password::defaults()]]);
        if (! $validation->fails() || $validation->errors()->first('password') !== 'Dit wachtwoord is aangetroffen in een datalek. Kies een ander wachtwoord.'
            || \App\Security\PasswordRequirements::labels() !== ['Minstens 12 tekens.', 'Een hoofdletter en een kleine letter.', 'Minstens een cijfer.', 'Minstens een speciaal teken, bijvoorbeeld ! of #.', 'Wordt gecontroleerd op bekende datalekken.']) {
            throw new RuntimeException('ARTIFACT_PASSWORD_POLICY_DESCRIPTION');
        }
    }

    $assets = json_decode((string) file_get_contents($root.'/public/build/manifest.json'), true, 32, JSON_THROW_ON_ERROR);
    $appPages = array_values(array_filter(array_keys($assets), fn (string $name): bool => str_contains($name, 'composition-pages/')));
    $css = (string) file_get_contents($root.'/public/build/'.$assets['resources/css/app.css']['file']);
    foreach (['.md\:table{', '.md\:hidden{', '.print\:table{', '.print\:table-header-group{'] as $selector) {
        if (! str_contains($css, $selector)) {
            throw new RuntimeException('ARTIFACT_PROVIAND_MENU_STYLES');
        }
    }
    $helloRoutes = array_values(array_filter($app->make('router')->getRoutes()->getRoutes(), fn ($route): bool => str_starts_with((string) $route->getName(), 'hello.') || str_starts_with((string) $route->getName(), 'api.hello.')));
    $expectedApps = ['notes', 'projects', 'kitchen'];
    $installedApps = $app->make(InstalledApps::class)->all();
    $expectedPageCount = 24;
    if ($helloRoutes !== [] || is_dir($root.'/packages/hello') || class_exists('Kampilo\\Hello\\HelloServiceProvider')) {
        throw new RuntimeException('RETIRED_APP_IN_ARTIFACT');
    }
    if (count($installedApps) !== count($expectedApps) || count($appPages) !== $expectedPageCount || array_values(array_filter($appPages, static fn (string $path): bool => str_starts_with($path, 'resources/js/composition-pages/notes/'))) !== ['resources/js/composition-pages/notes/knowledge.tsx']) {
        throw new RuntimeException('APPSET_COMPOSITION_SMOKE');
    }
    foreach ($expectedApps as $directory) {
        $ids = array_map(fn ($installed): string => $installed->id, $installedApps);
        $class = ucfirst($directory).'ServiceProvider';
        $routes = array_filter($app->make('router')->getRoutes()->getRoutes(), fn ($route): bool => str_starts_with((string) $route->getName(), $directory.'.') || str_starts_with((string) $route->getName(), 'api.'.$directory.'.'));
        $expectedRoutes = match ($directory) {
            'notes' => ['notes.index', 'api.notes.index', 'notes.knowledge', 'notes.pages.read', 'notes.pages.write', 'api.notes.pages.read', 'api.notes.pages.write'],
            'projects' => ['projects.index', 'api.projects.index', 'project-roles.web.team', 'projects.crew', 'project-workspace.crew'],
            'kitchen' => ['kitchen.web.home', 'kitchen.api.diners.show', 'kitchen.web.retention.index',
                'kitchen.web.day.index', 'kitchen.web.day.meal', 'kitchen.web.substances.index', 'kitchen.web.contacts.show', 'kitchen.web.crew-meals.index', 'kitchen.api.crew-meals.preference', 'kitchen.web.menu.index', 'kitchen.web.menu.print', 'kitchen.web.recipes.index', 'kitchen.web.purchases.index', 'kitchen.web.purchases.standards.index'],
            default => [$directory.'.index', 'api.'.$directory.'.index'],
        };
        $hasRoutes = $app->make('router')->has($expectedRoutes);
        if (! in_array('kampilo.'.$directory, $ids, true) || ! $hasRoutes || ($directory === 'notes' && count($routes) !== 14) || ! is_file($root.'/packages/'.$directory.'/src/'.$class.'.php')) {
            throw new RuntimeException('APPSET_COMPOSITION_SMOKE');
        }
    }
    $kernel = $app->make(Kernel::class);
    $statuses = [];

    foreach (['/up', '/login'] as $route) {
        $request = Request::create('https://localhost'.$route, 'GET');
        $response = $kernel->handle($request);
        $statuses[$route] = $response->getStatusCode();
        $kernel->terminate($request, $response);

        if ($response->getStatusCode() !== 200) {
            throw new RuntimeException('ARTIFACT_HTTP_BOOT');
        }
    }

    echo json_encode(['status' => 'PASS', 'checks' => ['productionDependencies', 'builtAssets', 'debugDisabled', 'registrationDisabled', 'appsetCodeRoutesAssets', 'dutchAuthentication', 'dutchMfa', 'richTextNoticeAndRenderer', ...($application === 'core' ? ['dutchPasswordValidation'] : [])], 'distribution' => $distribution, 'routes' => $statuses]).PHP_EOL;
} catch (Throwable $error) {
    fwrite(STDERR, json_encode(['status' => 'FAIL', 'category' => 'ARTIFACT_BOOT_FAILED', 'exception' => get_class($error), 'reason' => $error instanceof RuntimeException && preg_match('/^[A-Z_]+$/', $error->getMessage()) ? $error->getMessage() : 'BOOT_EXCEPTION']).PHP_EOL);
    exit(1);
}
