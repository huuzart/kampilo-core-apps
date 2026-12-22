# Memo · kennisbank

Open Memo via het zijmenu of het appoverzicht. Memo opent meteen de kennisbank. Oude bladwijzers voor het maken, lezen of bewerken van een notitie leiden na de toegangscontrole naar de kennisbank.

## Beslissingen

Memo bewaart pagina's, revisies en persoonlijke snelkoppelingen in eigen tabellen. Core bepaalt de bovengrens via actuele groepsrechten en eventuele API-scopes. De pagina beperkt per niveau de mogelijke acties. Geen regel betekent overerven, een gesloten lijst laat alleen genoemde groepen toe, een nul weigert expliciet. De strengste laag wint. Verplaatsingen behouden standaard alle oude beperkingen. De preview en bevestiging gebruiken dezelfde serverberekening. Alleen beheerders zien de groepsinstellingen.

Bestaande records en interne tekst blijven in hun oorspronkelijke tabellen. De bestaande record-API behoudt haar toegangscontrole. De webinterface biedt geen toegang meer tot die records en kan de tekst niet overnemen. Zoeken gebruikt uitsluitend gepubliceerde artikeltekst. De Core-editor ondersteunt tot 50.000 teksttekens en 256 KiB per document.

Bij een update vanaf .55 blijven de tabellen en de rechtendefinities behouden.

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

De webclient en de API gebruiken dezelfde service. GET op /api/v1/organisations/{organisation}/notes/pages accepteert id, q en revision. POST accepteert action en id. Bij create kies je een nieuwe UUID die bij opnieuw aanbieden geen tweede pagina kan maken. Save, publish, revert, move, access, archive en restore vereisen de actuele versie als geciteerde If-Match. Voor beheeracties volgt eerst een preview. Stuur dezelfde invoer terug met confirm uit die preview. De server vergelijkt de actuele toestand opnieuw. Star en seen zijn persoonlijk.
