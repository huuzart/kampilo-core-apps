# Memo · kennisbank

Basis Core .52, Core-apps 18d1ec67a2003b4b6a7e29b9ee85c5559da95c39, Core 28fc157748e83b03573054cb7274b54fb6233717. Bouw de twee wijzigingen samen. De standaard Core-pin van nieuwe branches kan afwijken. Gebruik de bijbehorende Core-groepenkoppeling. Zonder dat contract blijft de oude ingang actief.

## Beslissingen

Memo bewaart pagina's, revisies en persoonlijke snelkoppelingen in eigen tabellen. Core bepaalt de bovengrens via actuele groepsrechten en eventuele API-scopes. De pagina beperkt per niveau de mogelijke acties. Geen regel betekent overerven, een gesloten lijst laat alleen genoemde groepen toe, een nul weigert expliciet. De strengste laag wint. Verplaatsingen behouden standaard alle oude beperkingen. De preview en bevestiging gebruiken dezelfde serverberekening. Alleen beheerders zien de groepsinstellingen.

Notities en interne tekst blijven in hun oorspronkelijke tabellen. Open een leesbare notitie en maak bewust een concept. Controleer de doelgroep voor publicatie. Er is geen automatische kopie. Zoeken gebruikt uitsluitend gepubliceerde artikeltekst. Standaardlimieten van de Core-editor zijn 50.000 teksttekens en 256 KiB per document. De bestaande 4.000 tekens voor interne notities blijven gelden.

Maak voor migratie een herstelbare kopie. Voer de additieve migratie uit en ken de nieuwe rechten expliciet toe. Bij terugkeer naar de oude software blijven de nieuwe tabellen intact. Herstel de oude applicatie en contracten samen. Verwijder geen tabellen en overschrijf recent werk niet met een oude backup. Controleer na opnieuw activeren de rollen en test eerst de toegang met een lezer.

## Verder

2. Automatisch opgeslagen concepten, beveiligde bijlagen, slashmenu, persoonlijke notities, feedback, volgen en versievergelijking.
3. Kompas en sjablonen met dezelfde projecttoegang. Kies bewust tussen een actuele verwijzing, kopie en sjabloon.
4. Appkoppelingen en centraal zoeken. De bronapp behoudt de controle over elke opvraging.
5. Periodieke controle, overdracht, gebruiksinzichten en export. Externe publicatie en een eventuele zoekassistent vragen een afzonderlijk besluit.

## Aan de slag

Geef in Core de groep leesrecht op Memo. Ken voor redacteurs ook notes.records.pages.edit toe en voor nieuwe pagina’s notes.records.create. Publiceren vereist daarnaast notes.records.pages.publish. Voor toegang en structuur is pages.manage samen met pages.edit nodig, voor archiveren ook notes.records.archive. De bestaande voorinstellingen kennen deze nieuwe rechten niet automatisch toe.

Open Memo en kies Eerste pagina maken. Geef een titel, typ de inhoud en kies Concept opslaan. Voor bestuursinformatie selecteer je vóór het opslaan de eigen bestuursgroep. In Wie heeft toegang zie je de beperkingen. Controleer het concept en kies Publiceren. Onder Versiegeschiedenis kan een redacteur een oudere versie als nieuw concept herstellen. Via Notities blijven de eerdere records bereikbaar.

## Controle

Gebruik de bijbehorende Core-branch codex/memo-kennisbank. De CI-pin verwijst naar de Core-commit voor de groepskoppeling. De Memo-tak is bedoeld om te testen en publiceert geen releasepakket.

1. Vrijwilliger zoekt “vaatwasser” in de gepubliceerde tekst van “Afwas”. Controleer de tijd op een echte telefoon.
2. Keukenploeg slaat een aangepaste titel als concept op. Laat de vrijwilliger opnieuw zoeken en controleer dat uitsluitend de gepubliceerde versie zichtbaar is.
3. Bestuur beperkt bij aanmaken de doelgroep. Controleer met een vrijwilliger dat zowel de URL als de zoekopdracht en favorieten geen informatie prijsgeven.
4. Verplaats en archiveer met de beheerder een volledige tak. Bevestig de getoonde wijzigingen alleen als de doelgroep klopt. Test met een tweede open tabblad een verouderde versie.

## API

De webclient en de API gebruiken dezelfde service. GET op /api/v1/organisations/{organisation}/notes/pages accepteert id, q en revision. POST accepteert action en id. Bij create kies je een nieuwe UUID die bij opnieuw aanbieden geen tweede pagina kan maken. Save, publish, revert, move, access, archive en restore vereisen de actuele versie als geciteerde If-Match. Voor beheeracties volgt eerst een preview. Stuur dezelfde invoer terug met confirm uit die preview. De server vergelijkt de actuele toestand opnieuw. Star en seen zijn persoonlijk.
