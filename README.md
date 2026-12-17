# Context Token Viewer

Zeigt eine HTML-Übersicht in einer VS-Code-Webview. Ein Klick auf eine Konstante oder Verwendung öffnet die Datei neben der Übersicht an der angegebenen Position.

## Installation

In VS Code die Erweiterungsansicht öffnen, im Menü `...` **Aus VSIX installieren...** wählen und die Datei `context-token-viewer.vsix` auswählen. Falls VS Code dazu auffordert, das Fenster neu laden.

## Verwendung

1. Das Repository beziehungsweise die benötigten Ordner in VS Code als Workspace öffnen.
2. Eine HTML-Datei öffnen und im Editor-Dropdown **Erneut öffnen mit…** → **Context Token Viewer** auswählen.

Alternativ `Context Token Viewer: HTML-Übersicht öffnen` über die Befehlspalette ausführen und die HTML-Datei auswählen. Der Texteditor bleibt der Standard. Im Custom Editor werden Änderungen am HTML-Dokument automatisch angezeigt.

Nur Dateien innerhalb der geöffneten lokalen Workspace-Ordner können geöffnet werden. Für Einträge aus der Login UI muss auch deren Ordner im Workspace enthalten sein. Nicht unterstützte Links und fehlende Dateien werden als Fehler angezeigt.

Die Webview übernimmt Text und Tabellenstruktur der Übersicht, führt aber keine Skripte oder sonstigen aktiven Inhalte der ausgewählten HTML-Datei aus.
