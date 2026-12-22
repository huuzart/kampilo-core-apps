import type { HelpTopic } from '@kampilo/ui';

export const notesHelp: Record<'knowledge', HelpTopic> = {
    knowledge: {
        title: 'Je weg vinden in de kennisbank',
        description: 'In Memo deel je afspraken en werkinstructies met je organisatie.',
        steps: [
            'Zoek op een woord uit de titel of tekst en druk op Enter of op Zoeken.',
            'Kies bovenaan één project of gebruik Actieve projecten voor alle lopende projecten. Vanuit Kompas zie je eerst het gekozen project. Toon alles neemt ook losse pagina’s mee.',
            'Kies Favorieten of Recent bekeken om een pagina terug te vinden.',
            'Open Pagina’s voor de indeling en de subpagina’s. Op een smal scherm staat de navigatie boven de inhoud.',
            'Maak een pagina, schrijf de inhoud en bewaar die als concept. Publiceren kan met het juiste recht.',
            'Open Gegevens om een project te koppelen. Kies op het hoofdniveau Geen project om de koppeling te verwijderen. Bewaar daarna het concept.',
            'Een subpagina volgt automatisch het project van de dichtstbijzijnde bovenliggende pagina met een project. Kies een eigen project om af te wijken of kies Project van bovenliggende pagina volgen om terug te keren.',
            'Op een smal scherm vind je extra knoppen onder Meer opmaakopties.',
        ],
        access: 'Je ziet alleen pagina’s en projecten waarvoor je toegang hebt. Een projectkoppeling verandert die rechten niet.',
        limitations: ['Zoeken doorzoekt gepubliceerde pagina’s. Sla een concept op voordat je het verlaat.'],
    },
};
