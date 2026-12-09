# Umschalten auf Live — die Variablen setzen

> **Erledigt am 9. Dezember 2026.** Der Shop läuft auf Live-Schlüsseln und
> hat eine echte Bestellung angenommen, bestätigt und zurückerstattet. Was
> unten steht, ist ab jetzt die Rückschau — und die Anleitung für den Tag,
> an dem jemand das noch einmal tun muss. Was dabei anders kam als geplant,
> steht am Schluss unter *Was wirklich passiert ist*.

Eine Sitzung, siebzehn Variablen, ein Deploy am Ende. Lies die Seite einmal
ganz, bevor du die erste anfasst.

**Der wichtigste Satz vorweg:** eine geänderte Variable tut nichts, bis der
nächste Deploy läuft. Die Funktionen lesen die Umgebung beim Kaltstart. Es
gibt also keinen halb umgeschalteten Shop, solange du zwischendurch nicht
deployst — und genau deshalb ist die Reihenfolge innerhalb der Sitzung egal,
der Deploy am Schluss aber nicht.

---

## 1. Was du vorher in der Hand brauchst

Fünf Werte. Sammle sie alle, **bevor** du in Netlify etwas änderst.

### a) Der Live-Schlüssel von Stripe

Stripe Dashboard, oben rechts auf **Live** umschalten (nicht Testmodus,
nicht Sandbox). Konto `acct_1ULOPSCX36OCH36s`, es heisst „Worldofzuno".

**Developers → API keys → Geheimschlüssel erstellen**

Auf einem neuen Konto liegt kein fertiger Geheimschlüssel mehr bereit, du
legst einen an. Der Dialog fragt zweimal:

1. Wozu? → **Ihre eigene Integration aufbauen**
2. Welche Rechte? → **Vollständiger Zugriff (ausser sensible Vorgänge)**

Der Shop ruft bei Stripe genau fünf Dinge auf — `checkout.sessions.create`,
`.list`, `.retrieve`, `coupons.create` und `prices.retrieve` — und nie
etwas, das Geld vom Konto wegbewegt. Vollzugriff wäre mehr Recht bei mehr
Risiko ohne Gegenwert, und die Rechte lassen sich nachträglich nicht ändern.

Stripe zeigt den Wert **einmal**. Er beginnt mit **`rk_live_`**, nicht mit
`sk_live_`: alles unterhalb von Vollzugriff gibt Stripe als eingeschränkten
Schlüssel aus. Das ist richtig so, und `liveNow()` kennt beide Formen.

### b) Das Webhook-Signing-Secret

**Developers → Webhooks →** der Endpunkt
`https://worldofzuno.com/.netlify/functions/stripe-webhook`
(ID `we_1UjPfoCX36OCH36s43OwSRqL`) **→ Signing secret → Reveal**

Beginnt mit `whsec_`. Das ist **nicht** dasselbe wie das bisherige — jeder
Endpunkt hat sein eigenes, und der Testmodus-Endpunkt hat ein anderes.

### c) Ein neuer ADMIN_TOKEN

Im Terminal:

```
openssl rand -base64 32
```

Das Ergebnis ist der neue Wert. Der alte ist in einer Chatsitzung gelandet
und gehört ersetzt.

### d) Ein neuer RESEND_API_KEY

resend.com → **API Keys → Create API Key**. Nimm den neuen, und **lösche
den alten erst, nachdem der Deploy durch ist und eine Mail angekommen ist.**

### e) Ein neues RESEND_WEBHOOK_SECRET

resend.com → **Webhooks →** der Endpunkt → **Signing secret rotieren**.
Beginnt ebenfalls mit `whsec_`.

---

## 2. Was aus jeder der siebzehn Variablen wird

**Neun bekommen einen neuen Wert:**

| Variable | Neuer Wert |
| --- | --- |
| `STRIPE_SECRET_KEY` | der `sk_live_…` aus 1a |
| `STRIPE_WEBHOOK_SECRET` | der `whsec_…` aus 1b |
| `STRIPE_PRICE_CASTANO_200G` | `price_1UiCZ5CX36OCH36s4Xv8RpWG` |
| `STRIPE_PRICE_CASTANO_500G` | `price_1UiCZ9CX36OCH36s8jjP6Oq5` |
| `STRIPE_PRICE_FNF_CASTANO_200G` | `price_1UiCZ5CX36OCH36sbpoUXsW5` |
| `STRIPE_PRICE_FNF_CASTANO_500G` | `price_1UiCZ9CX36OCH36sAD3dN0yl` |
| `STRIPE_PRICE_GIFT_25` | `price_1UiCZ5CX36OCH36siFVbaUI9` |
| `STRIPE_PRICE_GIFT_50` | `price_1UiCZ4CX36OCH36stNNFI2Nr` |
| `STRIPE_PRICE_GIFT_100` | `price_1UiCZ4CX36OCH36syTkVRRXX` |

Die sieben Preis-IDs kannst du kopieren. Die beiden obersten nicht — die
holst du aus dem Stripe Dashboard und tippst sie direkt in Netlify ein.

**Drei bekommen einen neuen Wert, weil sie rotiert werden:**

| Variable | Neuer Wert |
| --- | --- |
| `ADMIN_TOKEN` | aus 1c |
| `RESEND_API_KEY` | aus 1d |
| `RESEND_WEBHOOK_SECRET` | aus 1e |

**Fünf behalten ihren Wert** — `STRIPE_PRODUCT_GIFT`, `FNF_CODES`,
`MAIL_FROM`, `MAIL_TO` und `MAIL_REPLY_TO`. Neun plus drei plus fünf ist
siebzehn; wenn deine Liste anders aufgeht, fehlt eine.

`STRIPE_PRODUCT_GIFT` steht auf `prod_VNGsiJYIan0sUZ` und **bleibt so**.
Die Live-Produkte wurden mit den Sandbox-IDs angelegt, was Stripe bei einem
Produkt erlaubt und bei einem Preis nicht. Diese eine ID stimmt also in
beiden Modi. Prüf den Wert, ändere ihn nicht.

---

## 3. Scopes und Secret-Flags — bei allen siebzehn

Zwei Dinge, die unabhängig vom Wert für **jede** Variable gelten.

**Scope: nur `Functions` und `Runtime`.**
Alle siebzehn stehen derzeit zusätzlich auf `Builds` und `Post processing`.
Gebraucht wird das von keiner: das Build-Kommando ist `echo`, weil `site/`
fertig ist. Was der Build-Scope dagegen bedeutet, ist dass ein
`postinstall`-Skript irgendeiner Abhängigkeit — im Baum liegen `next`,
`three` und `@playwright/test` — mit dem Stripe-Schlüssel, dem Resend-Key,
beiden Signing-Secrets und dem Admin-Token in der Umgebung läuft.

Also: **`Builds` abwählen, `Post processing` abwählen.**

**Secret-Flag: auf diesen fünf anhaken.**

| | warum |
| --- | --- |
| `STRIPE_SECRET_KEY` | das Geld des Shops |
| `STRIPE_WEBHOOK_SECRET` | damit lässt sich eine Bestellung fälschen |
| `RESEND_API_KEY` | damit lässt sich Post als ZUNO verschicken |
| `RESEND_WEBHOOK_SECRET` | damit lässt sich ein Bounce fälschen |
| `ADMIN_TOKEN` | das Backoffice |

Eine als Secret markierte Variable lässt sich danach **nicht mehr auslesen**
— das ist der Zweck. Setz sie deshalb aus dem Wert, den du gerade in der
Hand hast, nicht aus einem, den du später holen willst.

---

## 4. Der Ablauf in Netlify

**app.netlify.com → Projekt `worldofzuno` → Project configuration →
Environment variables.** (Heisst in älteren Oberflächen *Site
configuration*.)

Für jede Variable:

1. Rechts in der Zeile auf **Options (⋯) → Edit**
2. **Value** setzen, falls sie einen neuen bekommt
3. Bei **Scopes** von *All scopes* auf *Specific scopes* wechseln und nur
   **Functions** und **Runtime** anhaken
4. Bei den fünf oben: **Contains secret values** anhaken
5. **Save**

Arbeite die Liste einmal von oben nach unten durch, dann ist jede genau
einmal angefasst.

### Der eine Sonderfall: `STRIPE_PRICE_GIFT_25`

Diese Variable liegt als **vier getrennte Kontextwerte** vor — `dev`,
`branch-deploy`, `deploy-preview` und `production` — statt als ein
gemeinsamer Wert. Alle anderen sechzehn haben einen Wert für `all`.

Am saubersten: **löschen und neu anlegen.**

1. **Options (⋯) → Delete**
2. **Add a variable → Add a single variable**
3. Key: `STRIPE_PRICE_GIFT_25`
4. Value: `price_1UiCZ5CX36OCH36siFVbaUI9`
5. **Same value for all deploy contexts** wählen
6. Scopes: Functions + Runtime
7. **Create**

Danach sieht sie aus wie ihre Nachbarn.

---

## 5. Erst jetzt deployen

Nichts von alledem wirkt, bevor neu deployt wird.

**Deploys → Trigger deploy → Deploy site**

Warte, bis der Deploy auf **Published** steht. Steht dort *Skipped*, ist das
Netlify-Guthaben aufgebraucht und kein Konfigurationsfehler — ein
übersprungener Deploy wiederholt sich nie von selbst, du musst ihn erneut
auslösen.

---

## 6. Prüfen, bevor echtes Geld fliesst

Die Funktionen antworten noch:

```
curl -s https://worldofzuno.com/.netlify/functions/stock-levels
curl -so /dev/null -w '%{http_code}\n' -X POST \
     -H 'content-type: application/json' -d '{}' \
     https://worldofzuno.com/.netlify/functions/stripe-webhook
```

Die erste gibt die Bestände aus, die zweite muss **400** sagen — das heisst,
sie läuft und weist Unsigniertes ab.

Dann im Backoffice unter `/admin/` mit dem **neuen** Admin-Token anmelden.
Oben rechts steht der Modus-Marker; er liest sich aus den Karten selbst,
nicht aus der Konfiguration.

**Der Fehler, der Geld kostet, ist ein Live-Schlüssel mit Test-Preis-IDs.**
Der meldet sich allerdings von selbst: Stripe verweigert die Sitzung mit
*No such price*, der Shop kann also nichts dafür abbuchen.

Zum Schluss der eine Test, den nichts ersetzt: **einmal echt kaufen, mit
einer echten Karte, für echtes Geld — und danach zurückerstatten.** Es gibt
im Livemodus keine Testkarte, und ein Shop, dessen erste echte Abbuchung die
eines Kunden ist, ist ein ungetesteter Shop.

Vier Dinge müssen danach stimmen:

- Stripe zeigt die Zahlung
- die Webhook-Zustellung zeigt **200**
- die Mail kommt an
- das Backoffice listet die Bestellung, und der Bestand ist um eins gefallen

Erst wenn der alte Resend-Key gelöscht werden kann, weil eine Mail über den
neuen angekommen ist, ist die Rotation fertig.

---

## Zurück geht auch

Die Sandbox-Schlüssel irgendwo behalten. Der Weg zurück sind dieselben neun
Variablen und ein Deploy.

---

## Was wirklich passiert ist

Vier Dinge kamen anders, als diese Seite sie zuerst beschrieb. Alle vier
stehen oben schon korrigiert; hier, warum.

**Es sind siebzehn Variablen, nicht sechzehn.** `LIVE.md` hatte falsch
gezählt und diese Seite hat es übernommen. Nachgezählt: sieben Preise, der
Schlüssel, das Webhook-Secret, das Gutschein-Produkt, zwei Resend-Werte,
der Admin-Token, die F&F-Codes und drei Mail-Adressen.

**Der Live-Schlüssel ist `rk_live_`, nicht `sk_live_`.** Stripe hält auf
einem neuen Konto keinen fertigen Geheimschlüssel mehr bereit, und alles
unterhalb von Vollzugriff kommt als eingeschränkter Schlüssel zurück.
`liveNow()` prüfte wörtlich auf `sk_live_` und hätte den Live-Shop deshalb
für den Testmodus gehalten — womit `usableHere()`, die Sperre gegen das
Ausgeben von Testgutscheinen als echtes Geld, jede davon durchgewunken
hätte. Der Modus steht seither in der Mitte des Schlüssels, nicht vorn.

**Netlify kann eine Variable nicht ändern, nur löschen und neu anlegen.**
Die API antwortet sonst mit 422. Scopes auf `functions, runtime` setzen gab
403 und das Secret-Flag 422 — beides sind auf dem Gratisplan offenbar keine
API-Funktionen. Über das Dashboard ging das Secret-Flag dann doch: beide
Stripe-Geheimnisse stehen auf `is_secret: true`.

**Der Checkout trägt die Marke.** Als diese Seite entstand, waren Logo,
Icon und Farben im Stripe-Konto leer. Sie sind es nicht mehr.

## Wie bewiesen wurde, dass es läuft

Nicht durch Zusehen, sondern durch eine echte Bestellung: **ZFVXUP5V**,
CHF 21.90, bezahlt über **TWINT** — nicht über eine Karte, was der bessere
Test ist, weil TWINT im Live-Konto abgeschaltet war, als das hier anfing,
und weil die meisten Schweizer Kundinnen so bezahlen.

Jeder Schritt einzeln nachgesehen, keiner geglaubt:

| | |
| --- | --- |
| Sitzung entsteht mit Live-Schlüssel und Live-Preisen | `cs_live_…`, CHF 14.90 + 7.00, keine `No such price` |
| Zahlung | `payment_status: paid`, `pi_…` vorhanden |
| Webhook kommt an und wird verarbeitet | die beiden Bestellmails existieren nur dadurch |
| Mails | an die Kundin und an den Shop, beide `delivered` |
| Bestand | `castano-200g` um eins gefallen |
| Rückerstattung | `refunded: true`, `amount_refunded: 2190` |
| Webhook verarbeitet die Rückerstattung | Mail *Refunded CHF 21.90* zugestellt |
| Bestand zurück | wieder hinauf |

Der Weg zurück in die Sandbox ist unverändert: dieselben neun Variablen und
ein Deploy.

## Die Rotation, 9. Dezember 2026

Drei Werte ersetzt. Keiner davon steht in diesem Repository, in einem
Commit oder in einem Protokoll — sie leben nur in Netlify.

**`RESEND_API_KEY`** ist dabei enger geworden. Der alte hiess *Onboarding*
und hatte vollen Zugriff auf das Resend-Konto. Der Shop ruft dort genau
eines auf, `POST /emails` in `lib/mailer.mjs`, also hat der neue nur
Senderecht und nur für `worldofzuno.com`. Der alte wird erst gelöscht,
wenn über den neuen nachweislich eine Mail angekommen ist; bis dahin
funktionieren beide.

**`RESEND_WEBHOOK_SECRET`** wurde in Resend rotiert. Dort gibt es ein
Fenster von 24 Stunden, in dem mit beiden Geheimnissen signiert wird — ein
Bounce-Ereignis zwischen Rotation und Deploy geht also nicht verloren.

**`ADMIN_TOKEN`** ist neu gewürfelt. Der alte war durch eine Chatsitzung
gegangen. Der neue steht in Netlify und sonst nirgends: einmal dort
ablesen, im Backoffice anmelden, danach die Variable als Secret markieren,
und ab dann ist er auch dort nicht mehr lesbar.

Alle drei liegen als ein einziger Wert für `all` statt als mehrere
Kontextwerte, weil die Netlify-API sie so anlegt. Das Secret-Flag kann sie
nicht setzen — das geht nur im Dashboard.
