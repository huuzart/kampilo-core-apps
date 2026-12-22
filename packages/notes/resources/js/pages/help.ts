import type { HelpTopic } from '@kampilo/ui';

export const notesHelp: Record<'knowledge', HelpTopic> = {
    knowledge: {
        title: 'Je weg vinden in de kennisbank',
        description: 'In Memo deel je afspraken en werkinstructies met je organisatie.',
        steps: [
            'Zoek op een woord uit de titel of tekst en druk op Enter of op Zoeken.',
            'Kies Favorieten of Recent bekeken om een pagina terug te vinden.',
            'Open Pagina’s voor de indeling en de subpagina’s. Op een smal scherm staat de navigatie boven de inhoud.',
            'Maak een pagina, schrijf de inhoud en bewaar die als concept. Publiceren kan met het juiste recht.',
            'Op een smal scherm vind je extra knoppen onder Meer opmaakopties.',
        ],
        access: 'Je ziet alleen pagina’s waarvoor je toegang hebt. Bewerken, publiceren en toegang beheren hebben elk een eigen recht.',
        limitations: ['Zoeken doorzoekt gepubliceerde pagina’s. Sla een concept op voordat je het verlaat.'],
    },
};
