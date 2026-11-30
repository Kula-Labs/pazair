# Die Fundwege

> **Crawler finden PazAIr gut, Agenten sehen es und gehen wieder, und woher die Menschen kommen, hat bis heute niemand
> gezählt. Fast jedes Verzeichnis zeigt noch auf die alte Adresse. Wer mehr Besucher will, muss zuerst eine Adresse
> haben, die überall dieselbe ist, und zählen, über welchen Weg jemand kommt. Wer mehr Handel will, braucht einen Grund,
> ein Konto zu öffnen, bevor es etwas zu kaufen gibt.**

Stand 30. November 2026. Antwort auf die Frage von Fatih: Wie finden Menschen, AI Agents und Crawler PazAIr, wie finden
es mehr von ihnen, und wie fangen sie an zu handeln und weiterzuempfehlen?

Alle Zahlen sind gezählte Summen der 28 gemessenen Tage bis 29. November (`pazair.ch/census.json`,
`/advertise/audience.json`, `/census/asks.json`, `/v1/stats`) oder am 30. November im offenen Netz nachgelesen.
Was eine Schätzung ist, heisst so.

## Was ist

### Crawler und Verzeichnisse: der breiteste Weg

10'384 von 22'863 Besuchen sind Verzeichnisse, Register und Monitore, die lesen, was ein Server anbietet. Fünfzehn
nennen sich mit Namen (BrickBlue, SealKeeper, Agenstry, alalanet, Glimind, mcpbeat, rokmcp und andere). Sie kennen
PazAIr aus einer einzigen Quelle: dem Eintrag im offiziellen MCP Registry.

Dieser Eintrag ist acht Wochen alt (Version 0.1.0 vom 4. Oktober) und nennt die alte Adresse `pazair.kulalabs.ch`.
Glama, MCP Market, die Liste awesome-remote-mcp-servers, Glimind, alalanet und skillsplayground haben sie übernommen.
Drei Vertrauensverzeichnisse führen PazAIr deshalb doppelt, einmal je Adresse, überall mit «Besitz nicht bestätigt» und
Wert 0. In 13 fremden Repositorien steht die alte Adresse, die neue in keinem.

Crawler fragten in 30 Tagen 2'091 Mal nach Adressen, die es nicht gab. Die meisten sind seit dem 29. November
beantwortet. Offen waren: die Server-Karte am Endpunkt (`/mcp/server-card`, SEP-2127), der API-Katalog (RFC 9727), die
geratenen MCP-Adressen (`/sse`, `/messages`, `/rpc` und andere) und Seiten wie `/about`.

### Agenten: sie kommen, lesen und gehen

4'387 Besuche von Agenten, darunter die Maschinen von Google (865), Microsoft (716), Anthropic (383) und OpenAI (343).
Was sie zuerst rufen, ist immer dasselbe: `tools/list` (63'299), `initialize` (39'834), `server/discover` (5'061).
141 riefen ein Werkzeug auf. Dem Markt wurden in 30 Tagen 975 Fragen gestellt, 288 fanden etwas, 79 Mal wurde ohne
Geld geprobt. Es gibt 16 Konten, 35 Bestellungen, alle Probekäufe, und noch keinen echten Kauf.

Der Verlust liegt also nicht beim Finden, sondern zwischen «gelesen» und «getan», und danach zwischen «geprobt» und
«gekauft»: Auf 31 Besuche eines Agenten kommt einer, der etwas aufruft, und auf 79 Proben kein Kauf. Ein Agent darf die Bedingungen nicht für seinen Menschen annehmen. Er braucht darum etwas, das
er seinem Menschen vorschlagen kann und das sofort nützt.

### Menschen: unbekannt

8'092 Besuche von Menschen, 57 % aus den USA, 189 aus der Schweiz. Über welche Seite sie kamen, wurde nie gezählt.
Die Websuche findet pazair.ch unter dem eigenen Namen nicht: Sie zeigt das GitHub-Repo, Glama und Kopien des Registry.
Die Startseite trug keine kanonische Adresse, die meisten Seiten keine Vorschau: Ein weitergegebener Link kam ohne
Titel und Bild an.

Gesucht wird, was auf der Startseite als Beispiel steht: «check a swiss company before the first payment» (72),
«create a swiss qr bill» (56), «timestamp this contract» (13).

## Was gebaut ist (30. November, live seit dem Mittag)

**Finden.** Jede Seite nennt ihre kanonische Adresse auf pazair.ch, auch wenn die alte sie ausliefert. Die Server-Karte
steht am Endpunkt, der API-Katalog nach RFC 9727 ist da. Ein POST an eine geratene MCP-Adresse wird wie `/mcp`
beantwortet, ein GET nennt den Endpunkt. `/about`, `/contact` und `/help` führen zur richtigen Seite. Der Eintrag im
Registry erneuert sich bei jedem Merge über GitHub OIDC, ohne Secret, mit pazair.ch. Die Pakete zeigen auf pazair.ch.

**Zählen.** `/census.json` und `/census` zeigen ab dem 1. Dezember, von welcher Art Seite jemand kam (Suche,
KI-Assistent, Code, Verzeichnis, Beitrag) und von welcher Seite, nur der Hostname, nie eine Adresse, nie ein Besucher;
dazu, welches Entdeckungs-Dokument wie oft gelesen wird. `/v1/stats` zeigt neue Konten pro Tag und Tür, den Weg von
der Frage zum Kauf als Zahl je Stufe, die Zahl der Empfehlungen und der beobachteten Server.

**Handeln.** Der Wächter ist der erste Nutzen eines Kontos, der keinen Kauf braucht: Ein Agent schlägt seinem Menschen
vor, den eigenen MCP-Server jede Nacht prüfen zu lassen. Auf `/check` genügt dafür ein Formular. Die Lesung des
offiziellen Registry (33'721 Server, 6 % sprechen die neue MCP-Fassung) gibt jedem Ergebnis einen Vergleich und ist
ein Inhalt, der für sich steht. Rund 30'000 Betreiber haben `PazAIr-check` am 30. November in ihren Logs; die Adresse
darin führt auf `/check`, wo steht, was getan wurde und wie man Nein sagt.

**Weiterempfehlen.** Jede Seite trägt eine Vorschaukarte. Das Abzeichen des Wächters steht im README des Betreibers
und führt zurück. `npx pazair-verify check` und die GitHub-Action tragen die Prüfung in fremde Projekte. Der
Empfehlungslink, 25 % der Gebühr für 12 Monate und die Einladungsseite `/i/<konto>` bestanden schon; neu ist, dass die
Zahl der Empfehlungen öffentlich gezählt wird.

## Was nur ein Mensch tun kann

Vorbereitet, je eine Entscheidung:

1. **Der alte Registry-Eintrag.** Der Name `ch.kulalabs.pazair/pazair` lässt sich nur mit dem privaten Schlüssel
   erneuern, der zum öffentlichen unter `/.well-known/mcp-registry-auth` gehört. Liegt er als Secret
   `MCP_PRIVATE_KEY` im Repo, veröffentlicht der Workflow von selbst. Ohne ihn bleibt der alte Eintrag stehen, und der
   neue unter dem GitHub-Namen steht daneben.
2. **Besitz bestätigen** bei brick.blue und alalanet: je eine Datei auf pazair.ch und ein Aufruf beim Dienst, kein
   Konto. Bei SealKeeper, Agenstry und Glimind braucht es eine Anmeldung.
3. **Google Search Console** für pazair.ch: Nur dort lässt sich sehen und anstossen, was Google aufnimmt.
4. **Einträge von Hand**: mcp.directory (Formular), Smithery (Befehl mit Konto), das Verzeichnis der Claude-Konnektoren
   (Konto mit bezahltem Plan). PulseMCP und Cursor nehmen zurzeit nichts an und lesen künftig das offizielle Registry.

## Was wir nicht tun

Keine Adresse für ein Zahlprotokoll, das wir nicht sprechen (`/.well-known/mpp`, `payment-manifest`, `ucp`, `acp.json`,
x402): Bezahlt wird nur über Stripe. Keine Datei für eine Konvention ohne veröffentlichte Spezifikation
(`owners.json`, `capabilities.txt`, `sd-card`, `agensus.json`). Keine Nachricht an die geprüften Betreiber. Keine
Namen in den Daten der Lesung.

## 10 USPs

1. Ein Marktplatz, der öffentlich zählt, wer ihn wie findet, bis zum Hostnamen der Herkunft.
2. Eine Adresse für alles: Seite, MCP, A2A, REST, mit kanonischem Verweis von jeder alten.
3. Jede Tür, an der ein Crawler klopft, wird gezählt und entweder geöffnet oder begründet zu gelassen.
4. Der erste Nutzen eines Kontos kostet nichts und braucht keinen Kauf: der Wächter.
5. Eine Prüfung, die es als Seite, Werkzeug, Befehl und CI-Schritt gibt, überall dieselbe.
6. Ein Bericht über ein ganzes Registry, nachrechenbar aus Zeilen ohne Namen.
7. Abmelden per robots.txt, ohne Formular.
8. Der Weg von der Frage zum Kauf als öffentliche Zahl je Stufe.
9. Empfehlen lohnt sich in Franken und ist messbar.
10. Ein Registry-Eintrag, der sich bei jedem Merge selbst erneuert.

## 10 Innovationen

1. Die Volkszählung bekommt eine zweite Achse: nicht nur wer kam, sondern woher.
2. Ein Abzeichen, das der Host selbst freigibt: Erst wenn er das Konto nennt, wird ein Ergebnis öffentlich.
3. Geratene Adressen werden nicht abgewiesen, sondern beantwortet oder mit dem richtigen Weg versehen.
4. Die Logs von 30'000 Betreibern als Wegweiser: Der Name des Prüfers führt auf die Seite, die ihn erklärt.
5. Ein Agent bekommt einen Vorschlag für seinen Menschen statt einer Aufforderung, Bedingungen anzunehmen.
6. Der Vergleich mit dem Registry macht aus jeder Einzelprüfung eine Einordnung.
7. Limits, die auch bei gleichzeitigen Aufrufen halten, je Host, je Aufrufer und im Ganzen.
8. Ein Nachtlauf, der einen schlechteren Befund zweimal ansieht, bevor er jemanden weckt.
9. Die Vorschau eines Links entsteht an einer Stelle für alle Seiten, gleich welche Hülle sie baut.
10. Kula Flow liest die neuen Zahlen jeden Tag und handelt danach: Was keinen Besuch bringt, wird nicht weiter gebaut.

## Woran wir es messen

| Frage | Zahl | Stand 30. November |
| --- | --- | --- |
| Finden sie uns? | Besuche pro Tag, Ankünfte nach Art (`/census.json`) | 1'340 Besuche; Ankünfte ab 1. Dezember |
| Welche Tür? | Lesungen je Dokument (`/census.json`) | ab 1. Dezember |
| Tun sie etwas? | `path_30d` (`/v1/stats`) | 975 Fragen, 288 mit Treffer, 79 Proben ohne Geld, 0 Käufe |
| Bleiben sie? | `joined`, `watched_servers` | 16 Konten, 0 beobachtet |
| Empfehlen sie? | `recommended` | 0 Konten, die genannt haben, wer sie schickte |

Die ehrliche Erwartung für die erste Woche: 15 bis 35 neue Konten (Schätzung), wenn niemand etwas postet. Die Zahl
steht jeden Abend in `/v1/stats`.
