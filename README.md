# Kampilo Core-apps

| App | Wat je hier vindt |
| --- | --- |
| Kompas | Projecten, projectrollen en teams |
| Proviand | Eters, voedingsnoden, dagplanning, menu’s en recepten |
| Memo | Pagina’s in de kennisbank lezen en bewerken |

De drie apps bevatten React-schermen, PHP-code, routes, migraties en tests. De build combineert ze met een vaste versie van de [publieke Core](https://github.com/huuzart/kampilo-core) en controleert de types, de bundels, de databank en de interacties met fictieve gegevens. Voor gebruik met echte gegevens is een geïnstalleerde Kampilo-omgeving nodig.

[Gebruikershandleiding](https://github.com/huuzart/kampilo-core/wiki)

## Installatiepakket

Een geslaagde push naar main bouwt één pakket op basis van de vastgelegde Core-revisie. De workflow controleert eerst het bijbehorende testresultaat van Core. Daarna controleert hij de drie apps, hun 25 interfacebestanden, productieafhankelijkheden en bestandsinhoud. Een aparte kopie start op met fictieve instellingen voor een test van de aanmeldpagina en de statuspagina.

Het pakket blijft zeven dagen beschikbaar via [GitHub Actions](https://github.com/huuzart/kampilo-core-apps/actions/workflows/apps.yml). Controleer de GitHub-attestatie van kampilo-core.tar.gz voor de exacte workflow en commit. Het bestand receipt.json koppelt de twee bronrevisies en de bijbehorende testuitvoeringen aan het pakket. De tijdelijke sleutel voor het bestandsmanifest geldt alleen binnen dit geattesteerde pakket.

Pull requests publiceren geen pakket. De workflow heeft geen toegang tot hostinggegevens en installeert zelf niets op een server.
