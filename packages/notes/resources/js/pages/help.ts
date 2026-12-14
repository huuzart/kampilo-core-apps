import type { HelpTopic } from '@kampilo/ui';

export const notesHelp: Record<
    'list' | 'detail' | 'create' | 'edit',
    HelpTopic
> = {
    list: {
        title: 'Notities zoeken en bekijken',
        description:
            'Memo bevat de notities van deze organisatie. De lijst en API gebruiken dezelfde toegangsregels.',
        steps: [
            'Controleer de organisatie bovenaan.',
            'Zoek op titel of kies Actieve notities of Archief.',
            'Open een record voor de gegevens en toegestane acties. Gebruik Vorige en Volgende om verder te bladeren.',
        ],
        access: 'Een actieve membership en een leesrecht voor Notes in een geactiveerde, beschikbare app.',
        limitations: [
            'Zoeken en aantallen blijven binnen deze organisatie. Interne notities zijn geen zoekveld.',
            'Een appactivering kent geen gebruikersrechten toe. API-clients hebben bovendien hun eigen begrensde scopes.',
        ],
    },
    detail: {
        title: 'Een notitie bekijken of archiveren',
        description:
            'De detailpagina toont alleen velden die je momenteel mag lezen.',
        steps: [
            'Controleer de organisatie, status en recordversie.',
            'Kies Bewerken als je een wijzigingsrecht hebt.',
            'Archiveren vraagt een bevestiging. Het record blijft bewaard in het archief.',
        ],
        access: 'Lezen, bewerken, archiveren en toegang tot de interne notitie hebben afzonderlijke rechten.',
        limitations: [
            'Een archiefactie wist geen gegevens en is geen privacyverwijdering.',
            'De interne notitie test de gedeelde editor met tekstopmaak. Bestaande platte tekst blijft leesbaar; toegang blijft afhankelijk van het afzonderlijke leesrecht.',
            'Bij een verouderde versie wordt de wijziging geweigerd. Open eerst de actuele gegevens.',
            'Een oude melding of link verleent geen toegang na intrekking.',
        ],
    },
    create: {
        title: 'Een notitie toevoegen',
        description:
            'Maak een record in de organisatie die dit formulier vermeldt.',
        steps: [
            'Vul een titel in.',
            'Test de interne notitie met tekstopmaak, titels, lijsten en tabellen als je het afzonderlijke schrijfrecht hebt.',
            'Kies Notitie toevoegen. Bij een fout blijft je invoer in het formulier staan.',
        ],
        access: 'Een actueel aanmaakrecht voor Notes binnen deze organisatie.',
        limitations: [
            'Een ander tabblad verandert de organisatie van dit formulier niet.',
            'De interne notitie mag maximaal 4000 tekens bevatten, inclusief regeleinden. Opslaan gebeurt alleen wanneer je zelf op Record aanmaken klikt.',
            'Een herhaalde aanvraag met dezelfde inhoud wordt gededupliceerd.',
            'Na een geslaagde mutatie ontstaat een duurzaam event. Inbox en optionele e-mail worden afzonderlijk verwerkt; opslaan is geen bewijs van e-mailbezorging.',
        ],
    },
    edit: {
        title: 'Een notitie bewerken',
        description:
            'Bewerk de toegestane velden van een actief record. De opgeslagen versie voorkomt dat je andermans wijziging overschrijft.',
        steps: [
            'Controleer de titel en test eventueel de gedeelde editor voor de interne notitie.',
            'Sla de wijzigingen op.',
            'Bij een versieconflict: open de actuele gegevens en vergelijk je invoer voordat je opnieuw wijzigt.',
        ],
        access: 'Een actueel wijzigingsrecht; interne notities vragen een afzonderlijk veldrecht.',
        limitations: [
            'Gearchiveerde notities zijn niet via deze actie bewerkbaar.',
            'Een titelwijziging bewaart een ongewijzigde interne notitie. Bestaande platte tekst wordt pas met opmaak opgeslagen wanneer je de notitie wijzigt en opslaat.',
            'Met alleen schrijfrecht is bestaande notitie-inhoud niet zichtbaar. Nieuwe invoer vervangt die inhoud uitsluitend na je eigen opslagactie.',
            'UI en API gebruiken dezelfde operatie en versiecontrole. Een API-update vraagt de gedocumenteerde If-Match-preconditie.',
            'Niet opgeslagen wijzigingen vragen een waarschuwing bij het verlaten van de pagina.',
        ],
    },
};
