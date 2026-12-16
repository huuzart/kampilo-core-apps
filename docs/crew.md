# Crew in Kompas en Proviand

Open het project in Kompas of Proviand en kies **Crew**. De projectnaam en je terugweg staan bovenaan. Het eerste getal telt de actieve deelnemers in het project. Kies een app om ook te zien hoeveel deelnemers daarin meedoen.

Met **Personen toevoegen** zoek je in Connect, selecteer je de huidige leden van een groep of neem je personen over uit een toegankelijk vorig project. Via **Nieuw contact in Connect** kun je in een apart tabblad de bestaande contactflow gebruiken. Zoek het nieuwe contact vervolgens op in Crew. Een deelnemer heeft geen account nodig.

Voor CSV en XLSX gebruik je een eerste rij met **Naam**, **Contact-ID** of **Voornaam** en **Achternaam**. CSV accepteert komma’s of puntkomma’s. XLSX gebruikt het eerste werkblad. Je kunt tot 500 regels per keer controleren. Bij gelijke namen kies je de juiste persoons-ID. Het voorbeeld toont nieuwe, bestaande, dubbele en ongeldige regels. Controleer de nieuwe personen en appselectie vóór je bevestigt.

Vanuit Proviand neemt een nieuwe deelnemer standaard deel aan Proviand. Vanuit Kompas kun je iemand zonder appdeelname toevoegen. De schakelaar bepaalt wie aan de app deelneemt. Aanmelden, projectrollen en toegangsrechten beheer je via de bestaande beheerfuncties.

- Via **Uit Proviand halen** stopt de deelname aan Proviand. De deelnemer blijft op de projectlijst.
- Via **Uit project halen** archiveer je de deelnemer. Een projectbeheerder kan de deelnemer vanuit het Crew-archief herstellen. Eerdere gegevens en koppelingen blijven bewaard.
- Een gearchiveerd project is alleen-lezen. Bij een gelijktijdige wijziging wordt gevraagd de nieuwste gegevens opnieuw te laden.

## Eters in Proviand

Vul in **Eters** één totaal in per eetmoment, inclusief speciale porties. Proviand verdeelt dat totaal volgens de aanwezige Crew-deelnemers en hun gegevens in Connect. Iemand zonder speciale portie verhoogt het ingevoerde totaal niet.

Vink in **Crew** aan wie deelneemt aan Proviand. Beheer eetwensen, allergieën en intoleranties op de contactfiche in **Connect**. Daar geef je ook vegetarisch of veganistisch aan. De keuzelijst staat onder **Instellingen → Basislijsten**. Een aanwezige deelnemer met zowel een vegi-keuze als een bevestigde intolerantie telt één keer onder **Intoleranties**.

Proviand respecteert de aanwezigheidsperiode uit Crew. Open **Afwezigheid** bij een Crew-eter, kies de datum en vervolgens **Hele dag** of één eetmoment. Een hele dag afwezig haalt de deelnemer uit alle tellingen die dag. Bij één gemiste maaltijd blijven de overige eetmomenten gelden. Het menu, het keukenblad en de receptporties voor de aankooplijst gebruiken dezelfde aantallen.

## Contract voor appbouwers

Kompas bewaart per organisatie en project één deelnemer per onveranderlijke Connect-ID in project_crew. Project_crew_apps legt de deelname per geregistreerde app vast. De deelnemers-ID blijft beschikbaar na archiveren, herstellen en appdeactivering. De bestaande Teams-pagina beheert projectrollen onafhankelijk van Crew.

Registreer de acties om Crew te lezen, personen toe te voegen en appdeelname te wijzigen via het crew-veld van ProjectApp. Core controleert de effectieve rechten met inbegrip van expliciete weigeringen. Voor intern gebruik geeft ProjectCrew de actieve deelnemers van een app terug binnen een project dat de aanroepende app al heeft geautoriseerd. Gebruik de publieke Crew-routes voor web- of API-bewerkingen zodat alle wijzigingen dezelfde invoervalidatie, versiecontrole en audit volgen.

Kas kan later de actieve deelnemers gebruiken als selectie voor nieuwe verrichtingen. Financiële rechten, betalingen en bestaande posten blijven eigen aan Kas. Crew levert geen financiële gegevens.

## Migraties

De nieuwe migraties voegen de twee Crew-tabellen, de Crew-permissies en vier Proviand-tabellen toe. Ze nemen bestaande leden, groepen, projectrollen, rechten en maaltijdgegevens niet automatisch over. Geef bevoegde Kompas-gebruikers via het bestaande rechtenbeheer **Crew bekijken** en eventueel **Crew beheren**. Voor het archiveren van deelnemers is ook **Projecten beheren** nodig. Neem voor de Proviand-rol die appdeelname mag wijzigen ook **Deelname aan Proviand wijzigen** op in bestaande aangepaste rolmodellen.

Gebruik voor een toekomstige installatie de bij elkaar passende Core- en apps-revisies. De losse migraties in deze wijziging zijn bedoeld voor de samengestelde release.
