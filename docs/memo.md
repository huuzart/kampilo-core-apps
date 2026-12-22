# Memo · kennisbank

Open Memo via het zijmenu of het appoverzicht. Memo opent meteen de kennisbank. Oude bladwijzers voor het maken, lezen of bewerken van een notitie leiden na de toegangscontrole naar de kennisbank.

## Werken per project

Open in Kompas een project en kies **Memo openen**. De kennisbank toont meteen de pagina’s van dat project. Je hebt leesrecht op beide apps nodig. Ook de gewone beperkingen per pagina blijven gelden.

Bovenaan kun je de pagina’s van actieve projecten bekijken of één actief project kiezen. Een actief project heeft in Kompas de status **Actief** en staat buiten het archief. Kies **Toon alles** om het projectfilter weg te halen. Dan zie je binnen de huidige taak ook pagina’s zonder project. Zoeken gebruikt de gepubliceerde koppeling en tekst.

Open bij een nieuwe of bestaande pagina **Gegevens**. Kies desgewenst één project. Kies op een hoofdpagina **Geen project** om de koppeling los te maken. Bewaar het concept en publiceer wanneer lezers de wijziging mogen zien. Een bestaande koppeling blijft bewaard als het project naar het archief gaat. Je kunt een gearchiveerd project niet nieuw koppelen. Een koppeling wijzigt geen rechten.

## Beslissingen

Memo bewaart pagina's, revisies en persoonlijke snelkoppelingen in eigen tabellen. Core bepaalt de bovengrens via actuele groepsrechten en eventuele API-scopes. De pagina beperkt per niveau de mogelijke acties. Geen regel betekent overerven, een gesloten lijst laat alleen genoemde groepen toe, een nul weigert expliciet. De strengste laag wint. Verplaatsingen behouden standaard alle oude beperkingen. De preview en bevestiging gebruiken dezelfde serverberekening. Alleen beheerders zien de groepsinstellingen.

Bestaande records en interne tekst blijven in hun oorspronkelijke tabellen. De bestaande record-API behoudt haar toegangscontrole. De webinterface biedt geen toegang meer tot die records en kan de tekst niet overnemen. Zoeken gebruikt uitsluitend gepubliceerde artikeltekst. De Core-editor ondersteunt tot 50.000 teksttekens en 256 KiB per document.

Vanaf .58 volgen bestaande en nieuwe subpagina’s zonder eigen koppeling het project van de dichtstbijzijnde bovenliggende pagina met een koppeling. Ook diepere niveaus volgen automatisch bij een projectwijziging of verplaatsing. Een eigen keuze blijft gelden voor die tak tot je **Project van bovenliggende pagina volgen** kiest. De projectfilter houdt rekening met die keuze. Lezers en zoekresultaten volgen de gepubliceerde versie.

Vanaf .57 bewaart Memo één optionele verwijzing per revisie in `notes_revision_projects`. Bestaande pagina’s hebben bij de overstap geen koppeling. Wie het project niet mag lezen, krijgt de naam en het ID niet te zien. Bewerken van de tekst laat de koppeling dan ongemoeid. Een oudere versie terugzetten herstelt ook de eerdere koppeling als beide betrokken projecten toegankelijk zijn en het eerdere project nog gekoppeld mag worden.

## Verder

2. Automatisch opgeslagen concepten, beveiligde bijlagen, slashmenu, feedback, volgen en versievergelijking.
3. Kompas en sjablonen met dezelfde projecttoegang. Kies bewust tussen een actuele verwijzing, kopie en sjabloon.
4. Appkoppelingen en centraal zoeken. De bronapp behoudt de controle over elke opvraging.
5. Periodieke controle, overdracht, gebruiksinzichten en export. Externe publicatie en een eventuele zoekassistent vragen een afzonderlijk besluit.

## Aan de slag

Geef in Core de groep leesrecht op Memo. Ken voor redacteurs ook notes.records.pages.edit toe en voor nieuwe pagina’s notes.records.create. Publiceren vereist daarnaast notes.records.pages.publish. Voor toegang en structuur is pages.manage samen met pages.edit nodig, voor archiveren ook notes.records.archive. De bestaande voorinstellingen kennen deze nieuwe rechten niet automatisch toe.

Open Memo en kies Eerste pagina maken. Geef een titel, typ de inhoud en kies Concept opslaan. Voor bestuursinformatie selecteer je vóór het opslaan de eigen bestuursgroep. In Wie heeft toegang zie je de beperkingen. Controleer het concept en kies Publiceren. Onder Versiegeschiedenis kan een redacteur een oudere versie als nieuw concept herstellen.

## Controle

Controleer dat Memo, Kompas, Proviand en het appoverzicht geen tweede rij appknoppen tonen. Controleer ook een oude bladwijzer en de terugknop van de browser.

1. Vrijwilliger zoekt “vaatwasser” in de gepubliceerde tekst van “Afwas”. Controleer de tijd op een echte telefoon.
2. Keukenploeg slaat een aangepaste titel als concept op. Laat de vrijwilliger opnieuw zoeken en controleer dat uitsluitend de gepubliceerde versie zichtbaar is.
3. Bestuur beperkt bij aanmaken de doelgroep. Controleer met een vrijwilliger dat zowel de URL als de zoekopdracht en favorieten geen informatie prijsgeven.
4. Verplaats en archiveer met de beheerder een volledige tak. Bevestig de getoonde wijzigingen alleen als de doelgroep klopt. Test met een tweede open tabblad een verouderde versie.

## API

De webclient en de API gebruiken dezelfde service. GET op /api/v1/organisations/{organisation}/notes/pages accepteert id, q en revision. POST accepteert action en id. Bij create en save is projectId optioneel. Laat het veld weg om de huidige koppeling te behouden. Stuur null om de eigen koppeling te verwijderen en op een subpagina opnieuw het bovenliggende project te volgen. Bij het lezen geeft projectId het zichtbare project terug. Bij een gevolgde koppeling staat projectInherited op true. Stuur dat projectId alleen terug als je bewust een eigen koppeling wilt bewaren. Bij create kies je een nieuwe UUID die bij opnieuw aanbieden geen tweede pagina kan maken. Save, publish, revert, move, access, archive en restore vereisen de actuele versie als geciteerde If-Match. Voor beheeracties volgt eerst een preview. Stuur dezelfde invoer terug met confirm uit die preview. De server vergelijkt de actuele toestand opnieuw. Star en seen zijn persoonlijk.
