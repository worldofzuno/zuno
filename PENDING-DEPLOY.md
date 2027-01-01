# Wartet auf den nächsten Deploy

Netlify hat am **1. Januar 2027, 12:40 UTC** den Build verworfen:

```
state          error
error_message  Skipped due to account credit usage exceeded
published_at   null
```

Das Guthaben des Netlify-Kontos ist aufgebraucht. Bis es geregelt ist, wird
**nichts** ausgeliefert — auch keine dringende Korrektur. Der Shop läuft
unterdessen unverändert vom letzten erfolgreichen Deploy weiter: Startseite,
Lagerbestand und Gutscheinprüfung sind nachgemessen in Ordnung.

## Stand

| | |
| --- | --- |
| Live ausgeliefert | Deploy `6b36601b` vom 31.12.2026 |
| Sammelpunkt | `main` |

Jeder Push erzeugt einen übersprungenen Deploy; sobald Guthaben da ist,
liefert **ein** Deploy alles Angesammelte aus. `git log` zeigt, was das ist.

## Was wartet

### Gutscheinseite `/gift-cards/`

Eine zweite, eigene Adresse für den Gutschein. Sie soll herausfinden, ob eine
eigene Seite Suchanfragen gewinnt, die die eine Startseite nicht gewinnen kann.
`index.html` und `_headers` sind unberührt; die Seite bringt ihr eigenes
Stylesheet mit, damit die CSP nicht angefasst werden muss.

## Nach dem Deploy zu prüfen

```bash
# Erreicht die Seite sich selbst und nicht die Auffangregel?
curl -sS https://worldofzuno.netlify.app/gift-cards/ | grep -o '<title>[^<]*</title>'
#   erwartet: Coffee Gift Cards from Switzerland | ZUNO
#   NICHT:    ZUNO | Castano Coffee, Roasted in Bern   <- dann greift /* -> /index.html

# Wird das eigene Stylesheet als CSS ausgeliefert?
curl -sS -I https://worldofzuno.netlify.app/gift-cards/page.css | grep -i content-type
#   erwartet: text/css

# Kennt die Sitemap die Seite?
curl -sS https://worldofzuno.netlify.app/sitemap.xml | grep -c gift-cards
#   erwartet: 1

# Ist die Startseite unberührt?
curl -sS https://worldofzuno.netlify.app/ | grep -c 'Castano Coffee, Roasted in Bern'
#   erwartet: 1
```

Die erste Prüfung ist die wichtigste. `netlify.toml` leitet jeden unbekannten
Pfad mit Status 200 auf `/index.html` um, deshalb antwortet `/gift-cards/`
**auch ohne die Seite** mit 200. Ein Statuscode beweist hier also nichts — nur
der Titel tut es.

## Offen, unabhängig vom Deploy

- **MWST** — noch keine Nummer hinterlegt, gehört der Treuhand
- **Rückerstattung des Gutschein-Probekaufs** über CHF 25, manuell. Danach muss
  die Gutscheinprüfung auf `valid:false` fallen; heute steht sie noch auf
  `valid:true` mit CHF 25, weil das Geld noch nicht zurückgeflossen ist
- **Eine Gastbestellung** liegt vorgemerkt und wartet darauf, dass die
  zugehörige Adresse ein Konto bekommt und bestätigt wird
- **Private Mailadressen in `MAIL.md`** in einem öffentlichen Repository,
  siehe unten

## Personenbezogene Daten im öffentlichen Repository

`MAIL.md` führt Resend-Protokollzeilen mit zwei privaten Mailadressen auf.
Das Repository ist öffentlich (`visibility: public`).

Sie aus der Datei zu entfernen beendet die Auffindbarkeit im aktuellen Stand,
**nicht** in der Git-Historie: wer das Repository klont, findet sie weiterhin.
Wirksam wäre nur, das Repository auf privat zu stellen. Das ist eine
Entscheidung des Kontoinhabers und wurde bewusst nicht von hier aus getroffen.
