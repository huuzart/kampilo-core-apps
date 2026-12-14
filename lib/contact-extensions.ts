import type { ComponentType } from 'react';

export type ContactExtensionDescriptor = {
    id: string;
    appId: string;
    label: string;
    icon: string;
    kinds: ('person' | 'company' | 'branch')[];
    component: string;
    order: number;
    dataUrl: string;
};

export type ContactExtensionProps = {
    data: Record<string, unknown>;
    contactId: string;
    organisationId: string;
};

export type ContactExtensionResult = {
    extensionId: string;
    contactId: string;
    count: number | null;
    href: string | null;
    data: Record<string, unknown>;
};

type ExtensionModule = { default: ComponentType<ContactExtensionProps> };
type ExtensionRegistry = Record<string, () => Promise<ExtensionModule>>;

// Vite expands only the generated registry. Server metadata is never an import path.
const registries = import.meta.glob<{ default: ExtensionRegistry }>(
    '../composition-pages/contact-extensions.ts',
    { eager: true },
);
const registry =
    registries['../composition-pages/contact-extensions.ts']?.default;

export function loadContactExtension(
    id: string,
): Promise<ExtensionModule> | null {
    return registry && Object.hasOwn(registry, id) ? registry[id]() : null;
}
