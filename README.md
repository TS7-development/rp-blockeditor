# draw.io-Einbettung mit Änderungserkennung

`index.html` ist eine eigenständige HTML-Datei ohne Build-Schritt und ohne zusätzliche JavaScript-Pakete.
Der Editor wird von **https://embed.diagrams.net** geladen und benötigt Internetzugriff.

## Starten

Die Datei in einem aktuellen Browser öffnen. Für eine Einbettung unter einem regulären HTTP-Ursprung empfiehlt sich ein lokaler Webserver:

```sh
cd /workspace/drawio-beispiel
python3 -m http.server 3000 --bind 0.0.0.0
```

Anschließend lokal `http://localhost:3000` öffnen. Bei Ausführung auf einem entfernten Rechner dessen Portweiterleitung bzw. Vorschau verwenden.

## Ausprobieren

Das Diagramm startet ohne Gitternetz mit einem zentrierten gelben Block **Gerät**.
Dieser Block ist über draw.io-Stile gesperrt: Verschieben, Größenänderung, Drehen,
Bearbeiten, Löschen, Duplizieren und Verbinden sind deaktiviert. Weitere Formen
können wie gewohnt hinzugefügt und bearbeitet werden.
Die Sperre schützt vor versehentlichen Änderungen; über **Bearbeiten → Sperren/Entsperren**
kann sie im Editor wieder aufgehoben werden. Sie ist keine Zugriffskontrolle.
Siehe [draw.io-Elementsperre](https://www.drawio.com/docs/manual/editor/lock-elements/).

In der Bibliothek **Bausteine** stehen **Klappe** und **Drehbares Teil** bereit:
Rounded Rectangles mit der jeweiligen festen Beschriftung und der gleichlautenden,
vorbelegten Dateneigenschaft `DisplayText`.
Es wird nur diese Bibliothek angeboten; Standardbibliotheken und das Öffnen
weiterer eigener Bibliotheken sind deaktiviert. Der automatisch von draw.io
geladene Notizblock ist ausgeblendet; seine Menüeinträge sind entfernt.
Die Beschriftungen sind durch `editable=0` gegen direktes Bearbeiten gesperrt.
Die Bausteine können weiterhin verschoben, skaliert, gedreht, verbunden, kopiert und gelöscht werden.
`DisplayText` ist ein separates Datenfeld; die sichtbare Beschriftung bleibt jeweils unverändert.
Wie andere draw.io-Stile lässt sich dieser Schutz über die Stil- oder XML-Bearbeitung
bewusst ändern.

Zusätzlich steht **Schnittstelle** als Kreis (40 × 40, festes Seitenverhältnis) bereit.
Den Namen direkt per Doppelklick bearbeiten, z. B. „TCP“, „Service“, „Web Interface“,
„Feldbus“ oder „EtherCAT“. Er wird als normale Beschriftung gespeichert.
Die Beschriftung wird nach jedem empfangenen Diagrammstand außen positioniert:

| Position zum Gerät | Textposition | Ausrichtung |
| --- | --- | --- |
| Links | Links vom Kreis | Rechtsbündig |
| Oben | Über dem Kreis | Zentriert |
| Rechts | Rechts vom Kreis | Linksbündig |
| Unten | Unter dem Kreis | Zentriert |

Die Mittelpunkte der Elemente bestimmen die Richtung: `abs(dx) >= abs(dy)`
bedeutet horizontal (horizontal gewinnt bei Gleichstand), sonst vertikal.
Bei identischen Mittelpunkten wird rechts gewählt. Elternpositionen von Gruppen
werden mitgerechnet. Namen bleiben beim Wechsel der Textposition unverändert.
Die Anpassung erfolgt mit der nächsten Autosave-Nachricht des Editors.

Für jede vorhandene **Klappe**, jedes **Drehbare Teil** und jede **Schnittstelle** wird nach jedem empfangenen
Diagrammstand geprüft, ob auf derselben Seite eine vollständig angedockte Verbindung
zum **Gerät** besteht. Fehlt sie – nach Einfügen, Löschen einer Kante oder Lösen eines
oder beider Enden – entsteht automatisch eine neue Verbindung. Die Prüfung gilt
auch nach Verschieben und beim Laden vorhandener Komponenten. Dabei zählen die
Referenzen beider Enden auf die Elemente; eine nur optisch anliegende Linie genügt nicht.
Eine intakte Verbindung wird beibehalten, auch wenn ihre Richtung umgekehrt ist.
Sie folgt beim Verschieben und wird mit rechtwinkligem Verlauf und ohne Pfeilspitzen
neu angelegt: durchgezogen für Komponenten, gestrichelt für Schnittstellen.
Auch beim Umstecken automatischer Kanten wird der passende Linientyp gesetzt.
Der gesperrte Geräteblock bleibt dabei gegen manuelles Bearbeiten geschützt.
Die Vorlagen tragen dafür das Datenfeld `componentType`; ältere Bausteine werden
zusätzlich über `DisplayText` erkannt. Auf Seiten ohne Geräteblock wird keine
Verbindung erzeugt. Automatisch erzeugte Kanten werden entfernt, sobald sie nicht
mehr Gerät und eine unterstützte Komponente oder Schnittstelle verbinden – auch wenn beide Enden an
existierende Elemente angedockt sind, etwa nach Umstecken auf eine andere Komponente.
Auch manuell gezogene Linien an Komponenten und Schnittstellen werden geprüft: Lose Enden
und Verbindungen zu anderen Bausteinen werden entfernt. Gültige Geräteverbindungen werden
ohne Pfeilspitzen dargestellt: durchgezogen für Komponenten, gestrichelt für Schnittstellen.
Sonstige manuell angelegte Linien bleiben erhalten.
Nur eine Reparatur wird gleichzeitig gesendet,
damit aufeinanderfolgende Editor-Nachrichten keine doppelten Verbindungen erzeugen.

- **Klappe** oder **Drehbares Teil** aus **Bausteine** auf die Zeichenfläche ziehen → `element-added` für den Baustein und anschließend für die Verbindung.
- Eine selbst hinzugefügte Form verschieben → `element-moved`.
- Eine Form über ihre Anfasser vergrößern → `element-resized`.
- Beschriftung einer normalen Form per Doppelklick ändern → `label-changed` (bei **Klappe** und **Drehbares Teil** gesperrt).
- Füllfarbe oder andere Formatierungen ändern → `style-changed`.
- Im Kontextmenü einer selbst hinzugefügten Form **Daten bearbeiten** wählen; eigene Attribute wie `fachId` oder `status` anlegen bzw. ändern → `attributes-changed`.
- Eine Form oder Verbindung löschen → `element-deleted`.
- Kantenverlauf bzw. Geometrie ändern → `geometry-changed` (ggf. zusätzlich Position / Größe).

Einträge lassen sich aufklappen und enthalten Typ, Element-ID, Seite, Zeitpunkt sowie alte und neue Werte.
Undo/Redo wird als entsprechende Änderung des Diagrammstands erkannt.

## Eigene Reaktion auf Änderungen

Die Funktion `onDiagramChange(change)` in der HTML-Datei ist der Einstiegspunkt für eigene Logik.
Zusätzlich löst die Seite ein DOM-Ereignis aus:

```js
document.addEventListener("diagram-change", ({ detail }) => {
  console.log(detail.type, detail.element?.id, detail.before, detail.after);
  // Hier z. B. Anwendungszustand aktualisieren oder Daten an das eigene Backend senden.
});
```

Vor `init` wird über `configure=1` und eine `configure`-Nachricht die eigene
Bibliothek aus `EDITOR_CONFIG` geladen. Ihre Vorlagen sind direkt in der HTML-Datei
definiert (`KLAPPE_XML`, `DREHBARES_TEIL_XML`, `SCHNITTSTELLE_XML`); es wird keine weitere Bibliotheksdatei benötigt.

Der Editor erhält nach `init` eine `load`-Nachricht mit XML, `autosave: 1`, `diffSync: true` und einer initialen `viewbox`, die den Geräteblock mittig in der Zeichenfläche zeigt.
Bei Änderungen liefert er `{ event: "autosave", xml: "…" }` über `postMessage`.
Die Seite prüft `origin` und `source`, liest alle Diagrammseiten und vergleicht Formen und Kanten anhand von Seiten-ID und Element-ID.
Eigene Attribute an `object`-/`UserObject`-Wrappern werden ebenfalls erfasst.
Komprimierte Diagrammseiten werden mit der nativen `DecompressionStream`-API entpackt.
`buildConnectionPatch()` stellt fehlende Verbindungen wieder her und aktualisiert
Schnittstellenbeschriftungen sowie Linientypen über den Embed-Befehl `patch`, ohne
das Diagramm neu zu laden. Nach der Bestätigung wird der aktuelle XML-Stand per
`export` übernommen, damit Protokoll und Download auch die neuen Kanten enthalten.

Die Erkennung liefert **Unterschiede zwischen empfangenen Ständen**, keine direkten internen mxGraph-Ereignisse oder Mausbewegungen.
Mehrere Bearbeitungen können in einer Nachricht zusammengefasst werden. Beim Verschieben einer Gruppe wird die geänderte Gruppenposition erfasst; unveränderte relative Kindkoordinaten erzeugen keinen zusätzlichen Eintrag.
Änderungen an Einstellungen, Seiten und Ebenen werden ergänzend pauschal gemeldet, wenn keine Änderung an einer Form oder Kante erkannt wurde.
Für jede einzelne interne Modelltransaktion wäre eine eigene draw.io-Instanz mit Plugin erforderlich.

Die Seite speichert nur im Arbeitsspeicher. **XML herunterladen** exportiert den zuletzt empfangenen Stand als `.drawio`-Datei.
Das Protokoll zeigt maximal 200 Einträge; der Zähler zählt alle Änderungen seit dem letzten Leeren.

Protokolldokumentation: https://www.drawio.com/docs/reference/embed-mode/

## Prüfen

Verbindungslogik und Schnittstellenbeschriftung lassen sich ohne zusätzliche Pakete prüfen:

```sh
node --test tests/auto-connections.test.cjs
```
