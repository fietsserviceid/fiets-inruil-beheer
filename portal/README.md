# Fiets Service ID — centraal beheerportaal v1 (testbranch)

## Status
Nieuwe beheerinterface met server-side sessies, SQLite, gehashte licenties, maximaal 10 registratie-ID's per licentie, bestaande merkenlijst, wijzigingsvoorstellen, meldingen en auditlog. Dit is een afzonderlijk prototype, geen wijziging aan docs/ of de live calculator. Geen echte dealerrecords in de nieuwe database. De bestaande publieke beheer- en calculatorrepositories bevatten gevoelige gegevens: behandel oude codes en beheerdersgeheimen als blootgesteld. Roteer ze via een gecontroleerde migratie, niet via een publieke commit.

## Lokaal testen
Download portal/index.html en open als lokaal HTML-bestand voor demomodus (fictieve records, browseropslag). Voor de serveromgeving is Node 22.13+ met node:sqlite vereist. Gebruik een privémap voor de database en houd geheimen buiten Git. Voorbeeld met Bash, uitsluitend lokaal:

```bash
cd portal
read -rs -p 'Nieuw sterk testwachtwoord: ' PW; echo
export ADMIN_PASSWORD_HASH="$(PW="$PW" node --input-type=module -e 'import {randomBytes,scryptSync} from "node:crypto"; const s=randomBytes(16); console.log(s.toString("hex")+":"+scryptSync(process.env.PW,s,64).toString("hex"))')"
unset PW
export LICENSE_PEPPER="$(node -e 'console.log(require("node:crypto").randomBytes(32).toString("hex"))')"
export DEV_HTTP=1 PORTAL_ORIGIN=http://localhost:8787 IMPORT_BRANDS=1
node server.mjs
```

Open http://localhost:8787. Bewaar LICENSE_PEPPER veilig en duurzaam buiten Git: verlies of wijziging maakt bestaande gehashte codes onbruikbaar. Gebruik voor productie geen DEV_HTTP, wel een HTTPS reverse proxy, veilige secretopslag, private database met bestandspermissies en back-ups, externe MFA/SSO, passende monitoring en een afzonderlijke hostingomgeving. De standaard binding is loopback. De huidige login is een enkel serverwachtwoord, geen volledige multi-user IAM. Geen PAT nodig in de browser.

## Licentie-API
POST /api/license/check met JSON { "code": "...", "device": "stabiele willekeurige installatie-ID" }. Geeft valid, expires (inclusief einddatum, Nederlandse tijdzone) en dealer terug indien geldig. De API registreert maximaal tien unieke installatie-ID's per licentie; dit is geen fysieke apparaatattestatie. Vrijgeven verwijdert een registratie en laat herregistratie toe. Een verlenging wordt bij de volgende controle teruggegeven. De bestaande calculator gebruikt deze API nog niet; de huidige productielicenties zijn niet gemigreerd. De browser moet een stabiele installatie-ID en periodieke servercontrole krijgen. Zonder die integratie bestaat nog geen afdwingbare productiebeveiliging.

## Marktmonitor
IMPORT_BRANDS=1 importeert de 261 huidige merkvermeldingen in een lege database. Factoren zijn bestaande beleidsfactoren, niet opnieuw marktgevalideerd. Voer bronvoorstellen in, keur ze goed of wijs ze af. Export JSON bevat brands, brand_risk en notices. Dit is een patch, geen vervanging van data.json. Voor de calculator hoort brand_risk onder valuation. Nieuwe release-ID's zijn uniek. De wekelijkse ChatGPT-controle levert nog geen automatische API-invoer; beoordeling en export zijn handmatig. Publicatie van meldingen betekent alleen publicatie in de portaal-database, nog geen wijziging aan de live popup.

## Vóór productie
- Maak oude admin/TOTP-gegevens, codes en dealerdata niet langer publiek toegankelijk; roteer blootgestelde geheimen en codes (ook in Git-historie).
- Beveilig oude issue-workflow tegen onbevoegde triggers en verwijder publieke codecommentaren.
- Migreer bestaande klanten gecontroleerd naar private database en verstrek nieuwe codes zonder onderbreking.
- Configureer HTTPS, MFA/SSO, hosting, back-ups, rate limiting achter proxy, monitoring en onafhankelijke beveiligingsreview.
- Voer integratie- en browsertests uit met testrecords; sluit daarna calculator-licenties, marktupdates en meldingen aan.
- Auditlog toont acties en referenties; automatische rollback en individuele beheeraccounts zijn nog niet geïmplementeerd.

De nieuwe branch is niet samengevoegd naar main. Bestaande productie blijft ongewijzigd.
