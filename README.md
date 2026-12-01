# Resultatenluchtgeluid

Power BI custom visual voor Acobase met luchtgeluidresultaten per meting en frequentie.

## Velden (Power BI)

De visual ondersteunt:
- meerdere identificatievelden onder Meting;
- DnT per frequentie;
- vaste resultaatkolommen per meting;
- uitklapbare detailmetingen;
- validatiewaarschuwingen en een debugtabel.

## Wat deze visual rendert

- Eén rij per meting.
- DnT-waarden als frequentiekolommen.
- Aanvullende resultaatkolommen en uitklapbare details.

Het rapportoverzicht reserveert tabelruimte voor vier metingen. De tabelbreedte
volgt de ingestelde kolombreedtes, celpadding en lijnen; lange resultaatlabels
breken af binnen de eerste kolom in plaats van de vierde meting weg te drukken.
De standaardbreedte van de frequentiekolom is 45 px. Eerder opgeslagen
kolombreedtes in Power BI blijven behouden.

## Gebruikstips

- Koppel een meetidentificatie, frequentie en DnT/LnT aan de overeenkomstige
  velden van de visual. Voeg desgewenst resultaat- en detailvelden toe.
- Klik op een meting in de resultatentabel of op een grafieklijn om deze te
  selecteren; houd Ctrl ingedrukt om meerdere metingen te selecteren.
- Gebruik de knop bij een meting om de detailrijen open of dicht te klappen.
- Sleep de scheidingslijn tussen vensters om hun hoogte aan te passen. Bij een
  visual kleiner dan 1300 × 580 pixels behoudt de inhoud deze minimumgrootte
  en kun je het geheel met de buitenste schuifbalken bereiken. Measurement
  details heeft afzonderlijke horizontale en verticale schuifbalken wanneer
  de gegevens niet passen.
- In het instellingenpaneel naast de grafiek kies je rapport- of analyseweergave
  en het frequentiebereik. Het rapportvenster toont maximaal vier metingen.
- De witte knop rechtsonder in de marge opent de algemene instellingen.
  Schakel daar het debug- en diagnosevenster in voor het aantal ontvangen
  rijen, herkende metingen, ontvangen segmenten en de ophaalstatus. De
  verwerkingstijd betreft uitsluitend het omzetten en groeperen van de
  ontvangen rijen tot metingen, niet de Power BI-query of het tekenen van
  de visual. De debugtabel toont maximaal de eerste 200 ontvangen rijen.
  De aantallen gelden voor de aan de visual geleverde gegevens na filters en
  groepering; ze zijn niet noodzakelijk het aantal rijen in de bron.
  "Geen vervolgsegment" betekent dat Power BI geen volgend segment meldt,
  niet dat alle brongegevens zonder meer zijn opgehaald.

De visual haalt aanvullende Power BI-datasegmenten op, ook wanneer Power BI
dezelfde gegevenstabel met nieuwe rijen aanvult. In de analyseweergave
worden alle ontvangen metingen samen getoond. In de rapportweergave staan
maximaal vier metingen per pagina; gebruik de vorige/volgende knoppen of het
paginanummer om andere metingen te bekijken. Het resultatenvenster wordt bij
automatisch inpassen, uitklappen en slepen maximaal de helft van de
visualhoogte, inclusief titelbalk en kader. Bij kleinere visuals geldt de
minimumlayouthoogte van 580 pixels. Meer metingen blijven binnen de tabel
scrollbaar; de rapporttabel naast de grafiek behoudt zijn eigen afmetingen.
Power BI kan het ophalen bij een
geheugengrens afwijzen; in dat geval meldt de visual hoeveel rijen zijn
ontvangen en dat de gegevens onvolledig zijn. Grote aantallen metingen kunnen
de analyseweergave vertragen.

## Opmaak en weergave

Via Vensterranden kunnen alle vensterkaders gezamenlijk worden getoond of
verborgen en kunnen hun kleur en dikte worden ingesteld. Tabelrasterlijnen
blijven afzonderlijk instelbaar. In bestaande rapporten worden de eerdere
randinstellingen van de rapporttabel de gezamenlijke instellingen; oude
afwijkende instellingen voor grafiek, resultatentabel en zijpaneel vervallen.

Via Rapport > Venster zijn de breedte en hoogte van het rapportvenster in
pixels instelbaar. De standaardwaarde 0 behoudt de automatische afmeting.
Het venster blijft binnen de beschikbare visualruimte; als de tabel niet past,
zijn horizontale en verticale schuifbalken beschikbaar. In rapportweergave
volgt het grafiekkader de werkelijke begrensde hoogte van het rapportvenster.

De kop boven iedere meetkolom gebruikt de veldnaam van de gekoppelde DnT/LnT.
De kop van de eerste kolom is apart instelbaar via Rapport > Frequentie >
Kop eerste kolom en is standaard Frequentie. Beide koppen ondersteunen
`<sub>` en `<sup>`.

In de rapportweergave volgt het grafiekkader de hoogte van het tabelvenster,
ook als de beschikbare ruimte of de tabelhoogte na het tekenen verandert.
De grafiek behoudt zijn verhoudingen en verdeelt de vrije verticale ruimte
automatisch boven en onder. De ingestelde boven- en onderpadding geldt alleen
in de analyseweergave of wanneer de rapporttabel verborgen is; de linker- en
rechterpadding blijven in beide weergaven gelden.

De frequentie-as toont alle tertsbanden binnen het gekozen bereik, ook als
alleen octaafmetingen beschikbaar zijn. De grafiekbreedte volgt daardoor de
bandafstand in plaats van het aantal gemeten frequenties. Alleen echte
meetwaarden krijgen een punt; ontbrekende tertswaarden worden niet ingevuld.
De keuzes voor beschikbare frequenties, een extra frequentie en een eigen
bereik blijven de buitenste grenzen van de as bepalen.

De instelling Rapport > Frequentie > Decimalen geldt alleen voor de
meetwaarden per frequentie. De resultaatrijen worden automatisch afgerond:
- DnT,A: 0 decimalen als geen k-rij zichtbaar is, anders 1 decimaal.
- DnT,A;k VR: altijd 1 decimaal.
- DnT,A;k VG: altijd 0 decimalen.

Alle overige opmaak van deze rijen blijft afzonderlijk instelbaar.

Booleankolommen in het bovenvenster tonen een vinkje bij `true` en geen tekst
bij `false`. Onder Bovenvenster - Kolommen kan per booleankolom de optie
**Verbergen als alles false is** worden ingeschakeld (standaard uit).
De kolom wordt dan verborgen als geen van de getoonde metingen `true` bevat;
lege waarden tellen hierbij ook als niet aangevinkt. Zodra een meting `true`
bevat, verschijnt de kolom weer met behoud van de oorspronkelijke kolomopmaak.

Hetzelfde geldt voor booleankolommen in Measurement details. De verbergoptie
is daar afzonderlijk per kolom instelbaar via Extra data > Waarden en staat
standaard uit. De instellingen van het bovenvenster blijven onafhankelijk.
Tekstkolommen met de tekst `true` of `false` en numerieke kolommen behouden
hun bestaande weergave en opmaak.

De omschrijvingskolom in het bovenvenster en in Measurement details past zich
automatisch aan de tekstlengte aan, zonder gereserveerde breedte voor 50 tekens.
De omschrijving blijft op een regel staan. Bij onvoldoende vensterbreedte
blijft de bestaande horizontale scrollmogelijkheid beschikbaar.

Onder Bovenvenster - Kolommen kan per kolom de **Draaihoek kolomkop (graden)**
worden ingesteld: 0 is normaal van links naar rechts, 90 is van beneden naar
boven. Tussenliggende hoeken zijn ook mogelijk. Alleen de kolomkop draait;
waarden en vinkjes blijven normaal staan. De koprij reserveert automatisch
voldoende ruimte voor de gedraaide tekst, zodat bijvoorbeeld vinkjeskolommen
smaller kunnen worden zonder de kolomnaam af te kappen.
Bij 90 graden wordt de tekst waar ondersteund direct verticaal opgemaakt,
zonder de tekstlaag te draaien. Dit beperkt vervorming van kleine letters.
Links/midden/rechts blijft per kolom de horizontale positie binnen de
kolombreedte bepalen, ook bij gedraaide koppen.
Per kolom kan **Terugloop kolomkop** worden aangezet en een maximale
regelbreedte in pixels worden opgegeven. Bij gedraaide koppen wordt de tekst
eerst afgebroken en daarna gedraaid; de waarden blijven op één regel staan
en kunnen de kolom breder maken dan de ingestelde regelbreedte.
Met **Verticale uitlijning kolomkop** kan de kop boven, midden of onder worden
uitgelijnd. Automatisch behoudt de oorspronkelijke uitlijning.
Bij teruglopende gedraaide koppen bepaalt deze verticale uitlijning ook de
uitlijning van de afzonderlijke regels: onderaan, midden of bovenaan bij 90°.
De horizontale uitlijning blijft de positie van de kop en waarden bepalen.

## Projectbestanden

- capabilities.json
- pbiviz.json
- package.json
- tsconfig.json
- eslint.config.mjs
- scripts/sync-version.js
- scripts/bump-version.js
- scripts/pbiviz-wrapper.js
- src/visual.ts
- src/settings.ts
- src/typings.d.ts
- style/visual.less

## Build/start

1. npm install
2. npm run start

Voor package:
1. npm run package

## Publicatie en certificering

```powershell
npm ci
npm run package
npm run certify
```

`package` verhoogt het buildnummer en bouwt alleen lokaal. GitHub-publicatie
gebeurt niet automatisch. `certify` verandert de versie niet en voert de lokale
pre-certificeringscontroles en de Power BI-certificeringsaudit uit.

Losse controles: `npm run lint`, `npm run typecheck`, `npm test`, `npm audit`.

Zie [CERTIFICATION.md](CERTIFICATION.md) voor de volledige releaseprocedure,
bekende beperkingen en nog uit te voeren Power BI-/embeddedtests. Een geslaagde
lokale check is geen Microsoft-goedkeuring. Embedded PDF-export via
`exportToFile` ondersteunt deze custom visual pas na Microsoft-certificering;
ook de capaciteit, tenantinstellingen en exportaanvraag moeten daarvoor kloppen.

De visual gebruikt de Power BI-locale voor getalnotatie en bevat interface- en
formatteringsvertalingen voor Nederlands (`nl-NL`) en Engels (`en-US`). High
contrast gebruikt de hostkleuren van Power BI; toetsenbordbediening omvat
sortering, metingselectie, details en paneelverdeling. Test deze opties nog in
Power BI Desktop en Service volgens [CERTIFICATION.md](CERTIFICATION.md).

Support: [SUPPORT.md](SUPPORT.md). Privacy: [PRIVACY.md](PRIVACY.md).
Licentie: [LICENSE](LICENSE).
