# Testnachweis – Datenbankrelationen und Constraints

- Issue: #18 – Test database relations and constraints
- Datum: 14.10.2026
- Umgebung: lokale MariaDB in Docker, bestehendes `database/schema.sql`

Ergebnis: **58 von 58 Prüfungen bestanden**

## Testumfang

| Bereich | Prüfungen | Ergebnis |
| --- | ---: | --- |
| Gültige Task-Label-Beziehung | 1 | Bestanden |
| Alle 15 Fremdschlüssel, einschliesslich Task-Zuordnung von Reminder-Zustellungen | 15 | Bestanden |
| Doppelte Stammdaten und Beziehungen | 10 | Bestanden |
| Alle 16 CHECK-Regeln | 16 | Bestanden |
| Löschverhalten und Erhaltung anderer Tasks | 14 | Bestanden |
| Entfernung der Testdaten durch Rollback | 2 | Bestanden |
| **Gesamt** | **58** | **Bestanden** |

Die Fehlertests erwarten folgende MariaDB-Fehlernummern:

- `1452`: Der referenzierte Datensatz fehlt oder gehört zum falschen Task.
- `1062`: Ein eindeutiger Wert oder eine Beziehung ist bereits vorhanden.
- `4025`: Eine CHECK-Regel wurde verletzt.
- `1451`: Ein benötigter Ersteller kann wegen RESTRICT nicht gelöscht werden.

Das Löschen eines Tasks entfernt seine Label-Verknüpfungen, Wiederholung,
Wochentage, Instanzen, Reminder und Zustellungen. Andere Tasks bleiben erhalten.
Das Löschen eines zugewiesenen Users oder Teams setzt die betreffende Zuweisung
auf NULL. Mitgliedschaften und die getesteten Zustellungs-/Label-Verknüpfungen
werden entsprechend ihren Fremdschlüsseln entfernt.

## Test ausführen

Im Backend-Ordner mit ausgefüllter `.env` und laufender MariaDB:

```bash
npm run test:db
```

Alternativ direkt:

```bash
node tests/database-relations.js
```

Das Skript verwendet die bereits installierten Pakete `dotenv` und `mariadb`
sowie das mit Node gelieferte `assert`. Zusätzliche Pakete sind nicht nötig.
Bei einem Fehler beendet es sich mit einem Fehlerstatus.

## Erklärung des Ablaufs

1. Eine Transaktion starten und eigene Testdaten anlegen.
2. Gültige Beziehungen prüfen und absichtlich ungültige SQL-Befehle ausführen.
3. Prüfen, ob MariaDB jeweils den erwarteten Fehler liefert.
4. Nur die eigenen Testdatensätze löschen und das Löschverhalten prüfen.
5. Mit ROLLBACK alle Teständerungen verwerfen.

Das Skript prüft zuerst, dass die Tabellen InnoDB verwenden und die
Fremdschlüssel-/CHECK-Prüfungen aktiv sind. Es verwendet keine bestehenden
Seed- oder Benutzer-Datensätze für Änderungen und führt keine Schemaänderungen
aus. Auch bei einem fehlgeschlagenen Test wird die Transaktion zurückgerollt.
AUTO_INCREMENT-Zähler werden von MariaDB nicht zurückgerollt; dadurch können
Lücken in den vergebenen IDs entstehen.

Dieser Nachweis betrifft die Datenbankregeln. Frontend- und API-Tests sind
separate Prüfungen.

## Issue #24 – Wiederkehrende Aufgaben (28.10.2026)

Geprüft mit einer separaten MariaDB 11.8:

- Das bestehende Schema und die bisherigen Seed-Daten lassen sich importieren.
- Ein erneuter Schemaimport erhält alle vorhandenen Datensätze.
- Die ergänzten Seed-Daten enthalten neun Termine. Jeder der drei
  wiederkehrenden Beispiel-Tasks hat zwei Termine im passenden Abstand
  (ein Tag oder eine Woche).
- Auch nach zweimaligem Seed-Import entstehen keine Duplikate. Zusätzlich
  angelegte eigene Tasks und ihre Termine samt Abschlussstatus bleiben erhalten.
- `npm run test:db`: **58 von 58 Prüfungen bestanden**.

Die Wiederholungstabellen waren bereits vorhanden. Für dieses Issue war keine
zusätzliche Schemaänderung oder Migration nötig.

## Issue #25 – Erinnerungen (28.10.2026)

Geprüft mit einer separaten MariaDB 11.8:

- Das bestehende Schema und die bisherigen Seed-Daten lassen sich importieren.
  Ein erneuter Schemaimport erhält alle vorhandenen Datensätze.
- Die zwei neuen Beispielzustellungen gehören zum richtigen Task, Termin und
  Empfänger. Ihr Status ist zunächst `pending`, der Versandzeitpunkt liegt
  jeweils 30 Minuten vor dem Backup-Termin.
- Nach Änderungen auf `sent` beziehungsweise `failed` bleiben Status,
  Versanddatum und Fehlermeldung bei einem erneuten Seed-Import erhalten.
  Es entstehen keine Duplikate; eigene Tasks und Erinnerungen bleiben unverändert.
- `npm run test:db`: **58 von 58 Prüfungen bestanden**.

Die Erinnerungstabellen waren bereits vorhanden. Für dieses Issue war keine
zusätzliche Schemaänderung oder Migration nötig.

## Issue #56 – Datenbank mit der gesamten Anwendung (16.12.2026)

Geprüft mit dem Frontend-Stand `6b71e47` in Chrome, dem Backend-Stand
`0ff1a14` mit der unten beschriebenen Korrektur, einer separaten MariaDB 12.3
mit frisch importiertem Schema und einem lokalen SMTP-Empfänger.

| Ablauf | Ergebnis im Browser und in MariaDB |
| --- | --- |
| Registrierung, Login und Logout | Zwei Konten angelegt. Eine doppelte Registrierung und ein falsches Passwort wurden abgewiesen. MariaDB enthielt je eine Zeile pro Konto und die gespeicherten bcrypt-Hashes entsprachen den Testpasswörtern. |
| Team und Rollen | Der Ersteller war Admin. Ein zweites Mitglied wurde hinzugefügt, zum Admin befördert und zurückgestuft. Die zwei Mitgliedschaften und ihre Rollen blieben nach dem Neuladen erhalten. |
| Wiederkehrender Team-Task | Eine tägliche Regel mit Enddatum erzeugte drei Termine. Wiederholte parallele Leseanfragen erzeugten keine zusätzlichen Instanzen. Der erste Termin erhielt beim Abschliessen einen Zeitstempel, die beiden anderen blieben offen. |
| Erinnerung für beide Teammitglieder | Eine aktive Regel erzeugte pro offenem Termin und Teammitglied eine Zustellung mit 30 Minuten Vorlauf. Ein zweiter Versuch, dieselbe Erinnerungsregel zu speichern, wurde abgewiesen. Zwei fällige Nachrichten wurden vom lokalen SMTP-Empfänger angenommen und als gesendet gespeichert. Beim nächsten Scheduler-Lauf entstanden weder zusätzliche Zustellungen noch zusätzliche E-Mails. Der Link öffnete nach dem Login die zugehörige Aufgabe. |
| Bereits eingeplante Erinnerung für einen erledigten Termin | Vor der Korrektur wurden zwei fällige Erinnerungen für einen inzwischen erledigten Termin verschickt. Nach der Korrektur entfernte der Scheduler die beiden ausstehenden Zustellungen und behielt die zuvor gesendeten Einträge. |

Für die Versandprüfung wurden im Test nur die vorgesehenen Zustellzeitpunkte
in MariaDB auf fällig gesetzt. Ein Neustart des Backends löste den regulären
Scheduler-Lauf aus. Der lokale SMTP-Empfänger speicherte die Nachrichten zur
Prüfung. Der Test lief mit eigens erstellten Testkonten und Testdaten.

Weitere Prüfungen bestanden. Der Frontend-Build schloss die Typprüfung ein.
`npm run test:db` meldete 84 bestandene Prüfungen. `npm run test:reminders`
prüfte erfolgreiche und abgelehnte SMTP-Zustellungen sowie den Fall mit einer
bereits geplanten Erinnerung für einen erledigten Termin.
