import type { HelpTopic } from '@kampilo/ui';

export const notesHelp: Record<'knowledge' | 'list' | 'detail' | 'create' | 'edit', HelpTopic> = {
    knowledge: {
        title: 'Je weg vinden in de kennisbank',
        description: 'In Memo vind je de kennisbank en je bestaande notities.',
        steps: [
            'Zoek op een woord uit de titel of tekst en druk op Enter of op Zoeken.',
            'Kies Favorieten of Recent bekeken om een pagina terug te vinden.',
            'Open Pagina’s voor de indeling en de subpagina’s. Op een smal scherm staat de navigatie boven de inhoud.',
            'Via Notities ga je naar de notitielijst. Kies daar Kennisbank openen om terug te keren.',
        ],
        access: 'Je ziet alleen pagina’s waarvoor je toegang hebt. Bewerken, publiceren en toegang beheren hebben elk een eigen recht.',
        limitations: ['Zoeken doorzoekt gepubliceerde pagina’s. Sla een concept op voordat je het verlaat.'],
    },
    list: {
        title: 'Notities zoeken en bekijken',
        description: 'Kies Actieve notities of Archief. Je ziet de notities van de organisatie bovenaan.',
        steps: [
            'Typ een deel van de titel en druk op Enter of op Zoeken. Je zoekt in alle notities van de gekozen lijst.',
            'Kies Filters om op deze pagina een periode te selecteren of de volgorde te wijzigen.',
            'Klik op Eerste versie of Herwerkt om die notities te bekijken. Klik op Notities om beide groepen te zien.',
            'Open een notitie via de titel. Met de pijlen blader je door de resultaten op deze pagina.',
        ],
        access: 'Je hebt toegang tot Memo en leesrecht voor de notities van deze organisatie nodig.',
        limitations: [
            'Zoeken kijkt alleen naar titels. De inhoud van interne notities blijft buiten de zoekopdracht.',
            'De totalen tellen de notities op deze pagina die aan je filters voldoen. Bij een volgende reeks blijft je zoekterm behouden en vervallen de paginafilters.',
        ],
    },
    detail: {
        title: 'Een notitie bekijken of archiveren',
        description: 'De titel, status en versie staan bovenaan. De interne tekst is alleen zichtbaar met het bijbehorende leesrecht.',
        steps: [
            'Open Gegevens voor de aanmaakdatum, de laatste wijziging en het notitie-ID.',
            'Met Bewerken pas je een actieve notitie aan.',
            'Met Archiveren verplaats je de notitie na bevestiging naar het archief.',
        ],
        access: 'Lezen, bewerken, archiveren en toegang tot de interne notitie hebben afzonderlijke rechten.',
        limitations: [
            'Archiveren bewaart de gegevens. Je kunt een gearchiveerde notitie niet meer bewerken.',
            'Heeft iemand de notitie intussen gewijzigd? Open dan eerst de actuele versie.',
        ],
    },
    create: {
        title: 'Een notitie toevoegen',
        description: 'De notitie hoort bij de organisatie bovenaan. Een ander tabblad verandert die keuze niet.',
        steps: [
            'Vul een herkenbare titel in.',
            'Voeg eventueel een interne notitie toe met titels, lijsten of tabellen.',
            'Kies Notitie toevoegen. Bij een fout blijft je invoer staan.',
        ],
        access: 'Je hebt aanmaakrecht nodig. Voor interne tekst is een apart schrijfrecht vereist.',
        limitations: [
            'De interne tekst mag maximaal 4000 tekens bevatten, inclusief regeleinden.',
            'De notitie wordt pas opgeslagen wanneer je op Notitie toevoegen klikt.',
        ],
    },
    edit: {
        title: 'Een notitie bewerken',
        description: 'Je kunt alleen de velden wijzigen waarvoor je toestemming hebt.',
        steps: [
            'Controleer de titel en pas indien nodig de interne notitie aan.',
            'Kies Wijzigingen opslaan.',
            'Is er een nieuwere versie? Kopieer je invoer, haal de actuele versie op en vergelijk beide teksten.',
        ],
        access: 'Je hebt wijzigingsrecht nodig. Voor interne tekst gelden afzonderlijke lees- en schrijfrechten.',
        limitations: [
            'Als je alleen de titel wijzigt, blijft de interne tekst bewaard.',
            'Met alleen schrijfrecht voor interne tekst zie je de bestaande inhoud niet. Nieuwe invoer vervangt die inhoud bij het opslaan.',
            'Als je de pagina met niet-opgeslagen wijzigingen verlaat, krijg je een waarschuwing.',
        ],
    },
};
