<?php

namespace Kampilo\Projects;

use Illuminate\Validation\Rule;
use Kampilo\Contracts\ProjectAppRegistry;

final class ProjectApps
{
    /** Planned project integrations. They expose no app route or access grant. */
    public const OPTIONS = [
        'kampilo.kitchen' => 'Proviand',
        'kampilo.accounting' => 'Boekhouding',
        'kampilo.project-finance' => 'Kas',
    ];

    public function __construct(private ProjectAppRegistry $registry) {}

    /** @return array<string,string> */
    public function options(): array
    {
        $options = self::OPTIONS;
        foreach ($this->registry->all() as $id => $app) {
            $options[$id] = $app->name;
        }

        return $options;
    }

    /** @return list<string> */
    public function registered(): array
    {
        return array_keys($this->registry->all());
    }

    /** @return array<string, list<mixed>> */
    public function rules(): array
    {
        $ids = array_keys($this->options());

        return [
            'app_ids' => ['present', 'array', 'list', 'max:'.count($ids)],
            'app_ids.*' => ['required', 'string', 'distinct:strict', Rule::in($ids)],
        ];
    }
}
