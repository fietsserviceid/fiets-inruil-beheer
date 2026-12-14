# Fiets Service ID — beveiligde serverproef (MFA en migratie)

Deze branch is een afzonderlijke serverproef, geen wijziging aan de live calculator of het openbare centrale beheerportaal. Het serverprototype bevat de eerdere basisinterface (dealers, licenties, apparaten, merken, voorstellen en meldingen). De nieuwere openbare hulpmiddelen moeten nog in de beveiligde serverinterface worden geïntegreerd. Er zijn geen echte records geïmporteerd.

## Hosting en installatie

Node 22.13+ met node:sqlite, HTTPS reverse proxy, privé opslagmap buiten Git (rechten 0700, bestanden 0600), en een betrouwbare systeemtijd. Geen DEV_HTTP in productie. Bind standaard aan loopback. Configureer secretopslag voor ADMIN_PASSWORD_HASH (salt:scrypt, 16-byte salt en 64-byte hash in hex), LICENSE_PEPPER (minstens 32 tekens, duurzaam bewaren), PORTAL_ORIGIN=https://beheer.fietsserviceid.nl, CALCULATOR_ORIGIN=https://fietsinruil.fietsserviceid.nl en absoluut DB_PATH buiten de repository. Genereer een uniek sterk wachtwoord lokaal, niet via chat, CI, issues of openbare GitHub.

Voor een nieuwe Authenticator-configuratie voert de beheerder uitsluitend in een privé interactieve terminal uit:

    node portal/setup-mfa.mjs /privé/pad/mfa.env

Het script maakt een nieuw bestand (0600) met MFA-omgevingsvariabelen aan; bestaande bestanden worden niet overschreven. Voeg de sleutel handmatig toe in Google of Microsoft Authenticator (tijdgebaseerd, 6 cijfers, 30 seconden). Bewaar de tien herstelcodes offline; zet nooit sleutels of codes in Git, logs, e-mails of screenshots. Laad de configuratie via de private secretopslag van de host. Start de server pas wanneer wachtwoord, MFA en herstelconfiguratie aanwezig zijn. Inloggen vereist wachtwoord én Authenticator-code of wachtwoord én één eenmalige herstelcode. TOTP-hergebruik wordt geweigerd, herstelcodes worden gehasht en atomair verbruikt. Een nieuwe MFA-configuratie trekt bestaande sessies in. Deze implementatie heeft één beheeraccount; phishingbestendige MFA/SSO en individuele accounts zijn verdere verbeteringen.

## Gecontroleerde migratie (geen echte data in Git)

Exporteer de oude administratie uitsluitend in een afgeschermde lokale omgeving. Maak een expliciete mapping tussen oude dealerreferentie en licentie. Bewaar de bronbestanden in een privémappenstructuur. Onbekende vervaldata of onduidelijke koppelingen worden niet automatisch ingevuld: bepaal deze eerst handmatig. Laat geblokkeerde licenties geblokkeerd. Bewaar originele uitgiftedatum indien bekend.

Formaat van het genormaliseerde privébestand (alleen fictieve voorbeelden):

```json
{"schema":"fsi-private-migration-v1","dealers":[{"ref":"TEST-DEALER","name":"Fictieve dealer","city":"Teststad","active":true}],"licenses":[{"code":"FICTIEVE-TESTCODE","dealer_ref":"TEST-DEALER","active":true,"expires":"2099-12-31","issued_at":null}]}
```

1. Initialiseer de nieuwe database met server.mjs en stop de server. Gebruik een lege doeladministratie.
2. Maak een versleutelde private databaseback-up met de server gestopt; bewaar ook de relevante SQLite WAL-bestanden of gebruik een correcte SQLite-back-upmethode. Bewaar de sleutel/pepper apart.
3. Draai `node portal/migrate-private.mjs /privé/migratie.json --check` met dezelfde LICENSE_PEPPER als de server. Dit geeft alleen aantallen en regelnummers van fouten terug, zonder klantgegevens of codes.
4. Los alle fouten op, controleer aantallen, statussen, datums en dealerreferenties. Voor een overeengekomen tijdelijke overgang met oude codes: zet MIGRATION_APPROVED=YES, LEGACY_CODE_RISK_ACK=YES en DB_PATH in de private uitvoeromgeving en gebruik --apply. De invoer en database moeten buiten Git staan en rechten 0600 hebben. De import is transactioneel en weigert een reeds gevulde administratie; codes worden alleen als HMAC opgeslagen.
5. Test met fictieve records en controleer daarna beveiligd de werkelijke migratie. De calculator moet nog op de nieuwe server-API worden aangesloten. Werk met een gecontroleerde overgangsperiode en rollbackplan; stop de oude site pas na acceptatie.

**Belangrijk:** oude publieke codes zijn blootgesteld. Het hashen van die codes in een nieuwe database maakt ze niet opnieuw geheim. Roteer alle bestaande codes en admin/TOTP-geheimen tijdens de overgang; voorkom onderbreking door nieuwe codes afzonderlijk aan dealers te verstrekken. Verwijder openbare bronbestanden en behandel Git-historie als blootgesteld. De huidige proefimport is een mogelijke tijdelijke compatibiliteitsroute, niet de definitieve veilige eindtoestand. Geen automatische verlenging, facturering of e-mailverzending.

## Nog vóór productie

- Integreer de recente beheerfuncties in de serverinterface, verbind de calculator met de licentie-API en test de volledige keten.
- Controleer de bestaande legacy export met een afgeschermde mapping, met name ontbrekende einddatums. Bevestig metadata die niet in het genormaliseerde formaat zit; geen stilzwijgend gegevensverlies.
- Configureer private versleutelde databaseback-ups, HTTPS, monitoring, rate limits op proxy en server, herstelprocedure bij verlies van wachtwoord/MFA en onafhankelijke beveiligingsreview.
- Maximaal tien registratie-ID's is geen fysieke apparaatattestatie. De huidige productie wordt nog niet technisch beperkt.
- Voer `node --test portal/test.mjs portal/security.test.mjs` uit met fictieve gegevens. Er is nog geen productiehosting, geen echte MFA-sleutel aangemaakt en geen echte administratie gemigreerd.

## Nieuwe dealer en activatiemail

Gebruik **+ Dealer met installatiecode** om een actieve dealer, e-mailadres en licentie in één databasetransactie aan te maken. Kies de einddatum zelf. Bij uitgifte toont het portaal de installatiecode één keer en maakt het een welkomstconcept met dealernaam, einddatum, calculatorlink en activatiestappen. Controleer het adres en kies Open e-mailconcept; de beheerder verstuurt het bericht zelf. Er is geen SMTP-koppeling, automatische facturatie of verzendbevestiging. De ontvanger en het concept worden niet naar GitHub geschreven. De plaintextcode wordt niet in de database of auditlog bewaard; het venster wist het concept bij sluiten. Het e-mailadres wordt uitsluitend in de private dealeradministratie bewaard. Gebruik in de lokale demomodus alleen fictieve adressen en codes; mail openen is daar uitgeschakeld. Bij bestaande gemigreerde dealers kan het e-mailadres later worden ingevuld. Verstuur de echte installatiecode pas nadat de calculator op de nieuwe server is aangesloten. Controleer dat de ontvanger bevoegd is en houd rekening met het risico van gewone e-mail voor vertrouwelijke codes.

## Dealer-aanvragen met minimale gegevens

De aanvraag-API neemt uitsluitend bedrijfsnaam, plaats en e-mailadres op in een afgeschermde aanvraagwachtrij. Overige velden van de bestaande e-mail worden niet naar het portaal verstuurd of opgeslagen. De e-mail blijft een handmatig te versturen concept, met een referentie wanneer de registratie slaagt. Bij onbereikbaarheid blijft de e-mailroute beschikbaar. Een openbare aanvraag geeft nooit een actieve licentie; een ingelogde beheerder controleert de gegevens en keurt de aanvraag goed of verwijdert deze. Goedkeuring maakt de dealer en licentie transactioneel aan en toont de activatiemail. Afwijzing verwijdert de aanvraaggegevens. De serverbranch is niet live, de beoogde API-route vereist de private HTTPS-host. Richt bewaartermijnen, privacyinformatie en anti-spamvoorzieningen in vóór productie.

## Proeflicentie en jaarlicentie

De aanvraag bevat naast bedrijfsnaam, plaats en e-mailadres uitsluitend de gekozen licentiesoort (trial/annual). De beheerder beoordeelt de aanvraag. Een proeflicentie is zeven kalenderdagen geldig, inclusief uitgiftedag, en kan door een geregistreerd apparaat expliciet worden omgezet naar een jaarlicentie van € 99 ex. btw. De bestaande installatiecode en apparaatregistraties blijven gelijk. De server bewaart één omzettingsmelding met datum, prijs en akkoordversie. Het portaal toont ongelezen meldingen; bij een geopend portaal wordt elke minuut gecontroleerd. Geen automatische facturatie, e-mail of verlenging. De koppeling is uitsluitend voorbereid op de beveiligde testbranches; productie vereist hosting, migratie en integratietest.

## Centrale servicepakketten en facturatie (voorbereiding)

Deze afzonderlijke branch voegt Servicepakketten, Abonnementen en Facturatie & Exact toe. Uitgangspunt: alle servicepakketten omvatten de calculator; alle tarieven zijn exclusief btw. Calculator €99/€99; loyaliteit €495/€695; nieuwe dealers €295/€695; Starly €295/€695; regulier €695/€695. Beheerder selecteert de toepasselijke categorie handmatig. Eerste jaar en vervolgjaar worden in hele eurocenten opgeslagen; tariefwijzigingen wijzigen bestaande concepten niet. Factuurconcepten berekenen 21% btw (uitsluitend Nederlandse afnemers; fiscale controle vóór definitieve uitgifte). Een conceptperiode wordt niet automatisch actief en er wordt geen toegang uitgegeven of ingetrokken. Overlap binnen de conceptadministratie is geblokkeerd; bestaande betaalde licenties en eventuele verrekening moeten handmatig worden gecontroleerd. De beheerder maakt een vervolgjaar expliciet als concept. Eerdere geannuleerde vervolgconcepten en omzettingsconcepten blijven in de historie; herstel vereist handmatige beoordeling. Omzetting uit proeflicentie gebruikt het daadwerkelijk geaccepteerde bedrag en opgeslagen begin/einddatum; oudere omzettingen zonder begindatum vereisen handmatige controle. Geen wijzigingen aan code/digest of apparaatregistraties.

Factuuradres en optionele Exact-referentie worden alleen in de private administratie bijgehouden. JSON-export is uitsluitend een intern concept, geen Exact-import of wettelijke factuur. Geen factuurnummering, definitieve PDF, verzending, boeking, betaalstatus, creditnota of automatische verlenging; geen Exact OAuth of accountantstoestemming. Voor productie: bevestig pakketinhoud en btw, introductievoorwaarden en bestaande contracten, verrekeningsbeleid, wettelijke factuurgegevens en nummerreeks, back-ups, privacy/bewaartermijnen en Exact-rechten met accountant; test de gehele keten met fictieve records. De live website, calculator en bestaande beheeromgeving worden niet gewijzigd.

## Conceptcontrole en voorbereiding accountant

Factuurinstellingen: officiële leveranciersnaam, adres, KvK, btw-id, Nederlandse IBAN, voorgestelde betaaltermijn en nummerprefix. Het prefix is uitsluitend een instelling: er worden nog geen nummers uitgegeven. Factuurgegevens worden alleen in de private database bewaard. De beheerder controleert een compleet concept expliciet; server maakt een vaste momentopname van bedrag, periode, leverancier, klant en boekhoudinstellingen. Latere adres- en tariefwijzigingen wijzigen die momentopname niet. Heropenen trekt de controle in en bewaart de eerdere versie in de database. Alleen gecontroleerde concepten zijn via de interface exporteerbaar als intern JSON, nadrukkelijk geen importbestand voor Exact of definitieve factuur. Conceptcontrole is geen juridische of fiscale validatie. Exact-instellingen (administratie/divisie, verkoopdagboek, omzetrekening en btw-code) zijn handmatige referenties; bij wijziging vervalt de eerder vastgelegde bevestiging. Er is geen OAuth, API-call, echte boeking, betaalopdracht of verzending. De IBAN-controle is alleen formaat en checksum; verifieer de rechthebbende apart. Alle tests gebruiken fictieve gegevens, inclusief een voorbeeld-IBAN.
