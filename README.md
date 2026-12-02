# Task-Scheduler Backend

Express-Backend für den Task-Scheduler mit einer MariaDB-Datenbank in Docker.

## Voraussetzungen

* Node.js
* Docker Desktop
* WebStorm oder ein anderer MariaDB-Client

## 1. Abhängigkeiten installieren

```bash
npm install
```

## 2. Umgebungsvariablen erstellen

Unter Windows PowerShell:

```powershell
Copy-Item .env.example .env
```

Unter macOS/Linux:

```bash
cp .env.example .env
```

Danach in `.env` eigene Passwörter eintragen:

```env
DB_HOST=127.0.0.1
DB_PORT=3307
DB_NAME=task_scheduler
DB_USER=task_scheduler_user
DB_PASSWORD=CHANGE_ME
MARIADB_ROOT_PASSWORD=CHANGE_ME
```

Die echte `.env` enthält Passwörter und darf nicht auf GitHub gepusht werden.

## 3. MariaDB starten

Docker Desktop starten und anschließend ausführen:

```bash
docker compose up -d
```

Status kontrollieren:

```bash
docker compose ps
```

Bei `PORTS` sollte Folgendes stehen:

```text
127.0.0.1:3307->3306/tcp
```

## 4. Datenbankschema importieren

In WebStorm eine MariaDB Data Source erstellen:

```text
Host: 127.0.0.1
Port: 3307
User: root
Password: Wert von MARIADB_ROOT_PASSWORD
```

Danach `database/schema.sql` öffnen, das Schema `task_scheduler` auswählen und die gesamte Datei ausführen.

Führe `database/schema.sql` auch für eine bestehende Datenbank erneut aus,
um die Constraints und Trigger aus Issue #52 einzuspielen.

### Wiederkehrende Aufgaben (Issue #24)

Die benötigten Tabellen sind bereits in `database/schema.sql` enthalten.
Deshalb ist für Issue #24 keine zusätzliche Schemaänderung oder Migration nötig.

- `task_recurrences` speichert eine Wiederholungsregel pro Task, zum Beispiel täglich oder wöchentlich.
- `recurrence_weekdays` speichert die Wochentage einer Regel (Montag = 1, Sonntag = 7).
- `task_instances` speichert die einzelnen Termine mit eigenem Status und Abschlussdatum.

Ein Task kann mehrere Termine haben. Derselbe Termin (Task, Datum und Uhrzeit)
kann nur einmal gespeichert werden. Der Seed legt Beispieltermine an.
Die Wiederholungslogik erzeugt weitere Termine automatisch.

### Erinnerungen (Issue #25)

Auch die Tabellen für Erinnerungen sind bereits im Schema enthalten.
Für Issue #25 ist deshalb keine zusätzliche Schemaänderung oder Migration nötig.

- `task_reminders` speichert den Abstand zum Task-Termin, zum Beispiel 30 Minuten vorher.
- `reminder_deliveries` ordnet eine Zustellung dem Task, einem einzelnen Termin
  und einem Empfänger zu. `scheduled_for` speichert den geplanten Versandzeitpunkt.
- Der Status ist `pending` (geplant), `sent` (versendet) oder `failed` (fehlgeschlagen).
  Bei `sent` muss auch `sent_at` gesetzt sein. Versandfehler können in `error_message` gespeichert werden.

Die Seed-Daten enthalten zwei geplante Beispielzustellungen für die Backup-Termine,
jeweils 30 Minuten vorher. Beim erneuten Import bleiben vorhandene Zustellstatus erhalten.

### Bestehende lokale Datenbank aktualisieren

Führe einmal `database/add-instance-rescheduling.sql` im bestehenden Schema aus.
Bei einer neuen Datenbank ist die Änderung bereits in `database/schema.sql` enthalten.

## 5. Entwicklungsdaten importieren

Für eine lokale Entwicklungsumgebung kann anschließend `database/seed.sql`
im gleichen Schema ausgeführt werden. Das Skript legt Beispielbenutzer, ein
Projektteam, Labels, Tasks, Wiederholungen, konkrete Task-Instanzen und
Reminder an.

Das Seed-Skript ist wiederholt ausführbar. Bereits vorhandene Stammdaten werden
aktualisiert und Beispiel-Tasks nicht dupliziert. Die verwendeten
`example.test`-E-Mail-Adressen können keine echten E-Mails empfangen.

Die vier Beispielkonten verwenden lokal das Demo-Passwort `TaskSchedulerDemo!`.
Das Seed-Skript speichert dafür bcrypt-Hashes, ergänzt fehlende Hashes und
behält bereits gesetzte Passwörter bei. Verwende diese Konten nur lokal.

| Anforderungen | Beispiele in den Seed-Daten |
| --- | --- |
| F001–F003 | Aufgaben mit Datum, zweiter Monatswoche und drittem Donnerstag sowie täglicher, wöchentlicher und monatlicher Wiederholung |
| F004–F005, F012 | Labels und Zuweisungen an Benutzer samt Titel, Beschreibung und Datum für die Filter |
| F006–F007 | Erinnerungsabstände und geplante Zustellungen für die Backup-Termine |
| F008–F009, NF002 | Ein abgeschlossener Einzeltermin und eine Serie mit offenen und abgeschlossenen Terminen. Ein erneuter Import erhält den Abschlussstatus bestehender Termine. |
| F010–F011, F015 | Offene, abgeschlossene und überfällige Termine für Kacheln und Zeitachse. `task_instance_overview` berechnet die Überfälligkeit. |
| F013–F014 | Projektteam mit Admin und Mitgliedern sowie Aufgaben, die dem Team zugewiesen sind |

## 6. Backend starten

Entwicklungsmodus:

```bash
npm run dev
```

Normaler Start:

```bash
npm start
```

Bei erfolgreicher Verbindung erscheint:

```text
MariaDB-Verbindung erfolgreich.
Server läuft auf Port 3001
```

## 7. Verbindung testen

Im Browser:

```text
http://localhost:3001/health
```

Oder unter PowerShell:

```powershell
Invoke-RestMethod http://localhost:3001/health
```

Erwartete Antwort:

```json
{
  "status": "ok",
  "database": "connected"
}
```

## 8. Datenbankrelationen und Constraints testen

Mit laufender MariaDB und ausgefüllter `.env`:

```bash
npm run test:db
```

Das Skript prüft Fremdschlüssel, Duplikate, CHECK-Regeln und das Löschverhalten.
Es legt eigene Testdaten innerhalb einer Transaktion an und verwirft alle
Teständerungen anschliessend mit ROLLBACK. Den Testnachweis findest du in
`database/TEST_RESULTS.md`.

## 9. E-Mail-Versand

Erinnerungen werden über SMTP verschickt. Dafür in `.env` eintragen:

```env
SMTP_HOST=smtp.example.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=
SMTP_PASSWORD=
SMTP_FROM=Task-Scheduler <noreply@example.com>
```

`SMTP_HOST` und `SMTP_FROM` sind Pflicht. Fehlen sie, bricht der Versand mit
einer Fehlermeldung ab. `SMTP_SECURE=true` wird für Port 465 verwendet.
`SMTP_USER` und `SMTP_PASSWORD` können leer bleiben, wenn der Server keine
Anmeldung verlangt. Versandfehler werden an den Aufrufer weitergegeben.

Ist `SMTP_HOST` gesetzt, prüft das Backend nach dem Start jede Minute die
Erinnerungen. Für jeden offenen, zukünftigen Termin wird pro aktiver Erinnerung
und Empfänger eine Zustellung in `reminder_deliveries` geplant (zugewiesener
User oder alle Mitglieder des Teams). Fällige Zustellungen werden einmal
versendet und danach auf `sent` gesetzt, bei einem Fehler auf `failed` mit
der Meldung in `error_message`. Fehlgeschlagene Zustellungen werden nicht
erneut versucht.

Ist `FRONTEND_URL` gesetzt, enthält die E-Mail einen Link zur Aufgabe im
Format `<FRONTEND_URL>/all-tasks?task=<taskId>`.

### E-Mail-Erinnerungen testen

```bash
npm run test:reminders
```

Der Test braucht eine laufende MariaDB. Der über `DB_USER` konfigurierte
Benutzer muss eine temporäre Testdatenbank erstellen und löschen können.
Der Test verwendet einen lokalen SMTP-Empfänger und prüft die Planung, den
einmaligen Versand und den Status bei einer SMTP-Ablehnung.

## Docker stoppen

```bash
docker compose down
```

Dieser Befehl behält die gespeicherten Daten. `docker compose down -v` löscht dagegen das gesamte lokale Datenbank-Volume.
