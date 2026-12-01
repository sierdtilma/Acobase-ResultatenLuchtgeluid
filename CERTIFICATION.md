# AppSource en certificering

## Status en afbakening

Dit project bevat lokale pre-certificeringscontroles, geen bewijs van
Microsoft-certificering. Een groene check betekent niet dat alle functionele,
toegankelijkheids-, listing- en Power BI-tests zijn uitgevoerd.

De publieke repository staat op
https://github.com/sierdtilma/Acobase-ResultatenLuchtgeluid. Gebruik `main` voor
ontwikkeling en `certification` voor de broncode van de ingediende versie.
Wijzig `certification` alleen bij een volgende inzending. Controleer voor indiening
dat alle publicatielinks toegankelijk zijn voor reviewers.
Deze repository mag maar een visual bevatten.

## Versie 1.0.1.213 voor herindiening

- De inhoud behoudt een minimumlayout van 1300 x 580 pixels en blijft bij een
  kleinere viewport via buitenste schuifbalken bereikbaar. Measurement details
  heeft een eigen verticale en horizontale scrollbar.
- De analyseweergave toont alle ontvangen metingen; alleen de rapportweergave
  pagineert per vier metingen. Het resultatenvenster blijft inclusief titelbalk
  binnen de helft van de layouthoogte.
- Segmentophaling werkt ook wanneer Power BI dezelfde tabel met nieuwe rijen
  aanvult. De debugoptie toont daarnaast een diagnose met aantallen en
  ophaalstatus; de ruwe tabel is begrensd op 200 voorbeeldrijen.
- De gebruiker heeft in Power BI 100.800 ontvangen rijen en 1.260 herkende
  metingen met status "Geen vervolgsegment" bevestigd. Dit is bewijs voor deze
  testdataset, niet voor alle prestaties, omgevingen of certificeringseisen.
- De lokale controles omvatten 52 regressietests, typecontrole, lint,
  dependency-audit en de Power BI-audit op externe requests.

De voorbeeldrapporten, CSV-data en screenshots worden niet in deze publieke
broncode opgenomen. Upload voor herindiening het definitieve pakket, het
bijgewerkte voorbeeldrapport en de listingafbeeldingen afzonderlijk in Partner
Center. Gebruik de diagnose-screenshot als aanvullende testonderbouwing.

## Reproduceerbare release

1. `npm ci` installeert de vastgelegde dependencies.
2. `npm run package` verhoogt het buildnummer en synchroniseert alle versies.
   Dit bouwt alleen lokaal: het commit of pusht niet.
3. `npm run certify` voert metadata-, broncode-, lint-, type-, regressie- en
   dependencycontroles uit en bouwt dezelfde versie met `--certification-audit`.
4. Test de definitieve `.pbiviz` uit `dist/` met een representatieve test-PBIX.
5. Leg pakketnaam, versie, SHA-256, testresultaten en broncodecommit vast.
6. Publiceer na akkoord de overeenkomende broncode op de branch `certification`
   (kleine letters), exclusief `node_modules`, `.tmp` en `dist`.
7. Upload exact het geteste pakket naar Partner Center. Bevries de
   `certification`-branch tot een volgende inzending. Wijzig de GUID niet.

`npm run package` mag niet opnieuw worden gebruikt om dezelfde ingediende versie
te reconstrueren: dat verhoogt de versie. Gebruik daarvoor
`npm run pbiviz:raw -- package --certification-audit` vanaf de ingediende broncode.
`npm run publish-github` is een afzonderlijk, expliciet publicatiecommando dat
commit en push kan uitvoeren; controleer eerst remote, branch en wijzigingen.

De typecontrole gebruikt `--skipLibCheck` voor overlappende Power BI-declaraties
in dependencies. Eigen TypeScript-code wordt gecontroleerd; de webpack-build
blijft een aanvullende controle. De volledige aanbevolen Power BI ESLint-regels
gelden voor `src/`. Alleen Node-bestandspaden en dynamische `require`-paden zijn
uitgezonderd in lokale hulpscripts, die niet in de visualbundle komen.

## Dependencyfixes

Microsoft vereist dat `npm audit` geen moderate, high of critical bevindingen
oplevert. De lokale gate gebruikt daarom `--audit-level=moderate`, niet alleen high.

Twee tijdelijke ontwikkeltool-overrides volgen de projectinfo-visual:

- `braces`: openbare fork, vastgepind op commit
  `ce0ea90413e22d184f73b840f34770fd47b163ef`. Deze bevat de nesting-depth-fix
  uit upstream PR 72 tegen GHSA-vfj7-8cjw-p6xm. Een versienummer alleen is geen
  bewijs van een fix; controleer ook de patch en gedragstests. Geef Microsoft
  toegang tot deze broncode en verwijder de override zodra upstream is gepatcht.
- `sockjs -> uuid`: versie `11.1.1` tegen GHSA-w5hq-g745-h8pq.

Gebruik geen `npm audit fix --force`: npm stelt hiervoor een ongeschikte downgrade
van de Power BI-buildtools voor. Bouw en test opnieuw na dependencywijzigingen.

Voor versie 1.0.1.213 zijn uitsluitend de transitieve ontwikkelafhankelijkheden
`cross-spawn` (7.1.2) en `webpack-dev-middleware` (7.4.6) bijgewerkt in de
lockfile om de resterende auditbevindingen te verhelpen.

## Verplichte praktijktests - nog uit te voeren

Leg per test omgeving, versie, datum en resultaat vast. Gebruik ook de
Microsoft-sampledataset uit de certificeringsdocumentatie.

- [ ] Test-PBIX met representatieve luchtgeluidmetingen, toelichting, resultaten,
  extra details, waarschuwingen en meerdere grafiekreeksen.
- [ ] Omzetten van kolomdiagram en gauge naar deze visual en weer terug.
- [ ] Lege data, een rij, meerdere metingen, null, verkeerde typen, negatieve en
  zeer grote waarden, ontbrekende rollen en velden in willekeurige volgorde wissen.
- [ ] Min/max veldbindingen en alle combinaties van optionele velden.
- [ ] Formatpaneel openen met iedere veldconfiguratie; tekst, numerieke grenzen,
  kleuren, assen, frequentiebereik en herstel van standaardwaarden testen.
- [ ] Selectie en Ctrl-multiselect, crossfiltering vanuit andere visuals,
  slicers, visual-/pagina-/rapportfilters, RLS en tooltipinhoud.
- [ ] Rechtermuisknop op lege ruimte, grafieklijn, meetpunt en tabelrij geeft
  het juiste Power BI-contextmenu en de juiste identiteit.
- [ ] Geen JavaScript-fouten bij alle bovenstaande situaties.
- [ ] Kleine en grote viewports, alle paginazoommodi, scrollbars, vensterhoogtes,
  lange labels, uitklappen, mobiele layout en meerdere visualinstanties.
- [ ] Rapport opslaan, opnieuw openen, wisselen van pagina, lezen/bewerken,
  publiceren naar Service en vastmaken aan dashboard.
- [x] Ophalen van meer dan 100.004 rijen: gebruiker bevestigt 100.800 rijen en
  1.260 herkende metingen zonder vervolgsegment in Power BI.
- [ ] Prestaties en interacties met veel metingen/frequenties en meer dan
  100.004 aangeleverde rijen in alle ondersteunde omgevingen;
  beoordeel ook dat datareductie geen onbedoelde onvolledige resultaten geeft.
- [ ] Actuele Power BI Desktop en Service, Edge/Chrome/Firefox en embedded app.
- [ ] In Power BI toetsenbordbediening testen: Tab/Shift+Tab, Enter/Spatie op
  sortering, meetrijen en grafiekreeksen; pijltjestoetsen op paneelverdelers;
  focus mag na acties niet onverwacht verdwijnen.
- [ ] Screenreaderlabels, aria-sort/aria-selected/aria-expanded, focuszichtbaarheid
  en visuele contrastverhouding beoordelen; controleer dat de combinatie van
  streeppatronen de grafiekreeksen in high contrast onderscheidbaar houdt.
- [ ] High contrast in Power BI aanzetten en tabellen, grafiek, selectie,
  kleurstalen, instellingen en focus in zowel zwart als wit thema controleren.
- [ ] De Engelse `en-US`- en Nederlandse `nl-NL`-interface in Power BI testen,
  inclusief veldrollen en formatteringspaneel. Veldnamen en door gebruikers
  ingestelde titels blijven bewust hun oorspronkelijke tekst houden.
- [ ] Desktop-PDF testen; grafiek/assen/tabel mogen niet leeg of verschoven zijn.

## Embedded PDF-export

Microsoft ondersteunt niet-gecertificeerde custom visuals niet in de
`exportToFile`-API. Alleen de metadata aanpassen of een `.pbiviz` uploaden maakt
de visual niet gecertificeerd. Installeer na goedkeuring de AppSource-versie met
dezelfde GUID; houd rekening met de uitroltijd van Microsoft.

Na certificering nog uitvoeren:

- [ ] Service-export naar PDF/PowerPoint en de werkelijke embedded
  `exportToFile`-flow met het definitieve rapport testen.
- [ ] Workspace en betrokken semantic models staan op geschikte
  Premium-, Embedded- of Fabric-capaciteit. PPU alleen is niet voldoende.
- [ ] Tenantinstelling voor PDF-/PowerPoint-export is ingeschakeld.
- [ ] Exportaanvraag gebruikt de bedoelde pagina, filters, bookmark en eventuele
  RLS-identiteit; zonder deze instellingen is de standaardrapportstaat leidend.
- [ ] Controleer dat de gewenste instellingen na opnieuw laden terugkomen.
  Tijdelijke lokale UI-staat, zoals sortering, scrollpositie, uitgeklapte details
  en actieve grafiekselecties, gaat niet vanzelf mee naar de exportworker.
- [ ] Controleer clipping: PDF is een momentopname van de visualviewport,
  geen automatische meerpagina-export van verborgen of gescrolde tabelrijen.
- [ ] Controleer beperkingen voor sensitivity labels en service principals.

De visual meldt rendering pas gereed nadat alle ingeplande layoutframes klaar
zijn. De visual vraagt geen `ExportContent`-privilege: Service-/REST-export
wordt door Power BI uitgevoerd en is iets anders dan eigen bestandsdownloads.

De broncode bevat nu hostpalette-gebaseerde high-contrastkleuren,
Power BI-enhanced keyboard focus met toetsenbordacties voor sorteren, selecteren,
details en paneelverdelers, plus `en-US`/`nl-NL` resources. Deze codepaden hebben
regressietests, maar zijn nog niet handmatig gevalideerd in Power BI; voltooi de
praktijktests hierboven voordat je deze eigenschappen voor de listing claimt.
Gebruik de branch `certification` van de definitieve release als broncode voor
de inzending; publicatie van broncode is nog geen publicatie in AppSource.

## Partner Center - nog nodig

- [x] Publieke repository aangemaakt; `main` en `certification` bestaan.
- [ ] Werk branch `certification` pas bij wanneer de definitieve versie voor
  indiening is vastgesteld; de branch moet exact met het geteste pakket overeenkomen.
- [ ] Supportadres en eigendom/rechten/licentie juridisch bevestigen.
- [ ] [PRIVACY.md](PRIVACY.md) laten goedkeuren door de verantwoordelijke en een
  publiek toegankelijke privacy-URL invullen in de listing.
- [ ] Support-URL en broncode-URL controleren. Voorgestelde privacy-URL:
  `https://github.com/sierdtilma/Acobase-ResultatenLuchtgeluid/blob/main/PRIVACY.md`.
- [ ] Kies in Partner Center het Microsoft-standaardcontract/Power BI-contract
  of een juridisch goedgekeurde eigen EULA. De MIT-broncodelicentie is geen
  automatische vervanging van deze listingkeuze.
- [ ] Omschrijving, 300 x 300 PNG-logo (voorbereid als
  [assets/appsource-logo.png](assets/appsource-logo.png)), testinstructies en een
  offline werkende sample-PBIX voorbereiden.
- [ ] Een tot vijf actuele PNG-screenshots: exact 1366 x 768 pixels en elk
  maximaal 1024 kB. Laat de feitelijke visual met representatieve data zien.
- [ ] In Partner Center bij Product setup `Request Power BI certification`
  selecteren en bij Notes for certification de broncode/reviewinformatie invullen.

## Officiele bronnen

- https://learn.microsoft.com/power-bi/developer/visuals/power-bi-custom-visuals-certified
- https://learn.microsoft.com/power-bi/developer/visuals/guidelines-powerbi-visuals
- https://learn.microsoft.com/power-bi/developer/visuals/submission-testing
- https://learn.microsoft.com/power-bi/developer/embedded/export-to