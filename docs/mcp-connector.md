# dacho.me MCP-Connector

Der Connector läuft am bestehenden Streamable-HTTP-Endpunkt `https://app.dacho.me/mcp`. Neue Rechte lassen sich beim erneuten Verbinden über den OAuth-Dialog auswählen. Bestehende Verbindungen behalten ihre bisherigen Rechte. Ein Tool-Aufruf prüft sowohl die Rechte der Verbindung als auch die aktuell freigeschalteten dacho.me-Module.

| OAuth-Berechtigung | Tools |
| --- | --- |
| Ein oder mehrere Tracker-Leserechte | `get_daily_brief`, `get_tracker_status`; mit Ernährung, Body, Activity oder Training auch `get_timeseries` und `compare_periods` |
| `nutrition:read` | `search_nutrition_foods`, `get_nutrition` |
| `nutrition:write` | `log_nutrition`, `correct_nutrition_entries`, `save_nutrition_food`, `set_nutrition_day_status`, `set_nutrition_targets` |
| `body:read` | `get_body` |
| `body:write` | `log_body_measurements`, `correct_body_measurements` |
| `training:read` | `get_training_overview`, `list_training_sessions`, `get_training_session`, `search_training_exercises`, `get_exercise_progress`, `get_training_program`, `get_boostcamp_sync` |
| `training:sync` | `start_boostcamp_sync`, `get_boostcamp_sync` |
| `activity:read` | `get_movement` |
| `goals:read` | `get_goals` |
| `goals:write` | `save_goal`, `save_milestone`, `remove_goal_or_milestone` |
| `files:read` | `search_files`, `get_file` |
| `files:content` | `read_file_content` |
| `collections:read` | `list_collections`, `get_collection` |
| `collections:write` | `save_collection` |
| `links:write` | `create_short_link` |
| `links:read` | `list_short_links` |
| `sharing:write` | `update_sharing` |

## Workflows

- **Ernährung.** `get_nutrition` liefert aggregierte Lebensmittelmengen, Medianportionen, Mengen mit Schätzstatus und häufig am selben Tag protokollierte Lebensmittelpaare. Für Schulzeiten können Clients `timeWindows` mit Zeitstempeln aus ihrem Kalender übergeben. Die Zeitfenster begrenzen Einträge und Lebensmittelmengen. Tagesbilanzen beziehen sich weiter auf den vollständigen protokollierten Tag. Einträge ohne bekannten Verzehrzeitpunkt sind separat ausgewiesen. Änderungen an Profilen lassen bereits gespeicherte Nährwerte der Einträge bestehen. `set_nutrition_targets` übernimmt Teiländerungen sofort und speichert Zielstände ab der ersten Änderung über dacho.me. Für frühere Tage kennzeichnet das Tool aktuelle Ziele ausdrücklich als Referenz.
- **Tracker.** Datumsgrenzen sind inklusiv. Ernährung, Körpermessungen und Training verwenden Europe/Vienna. Activity verwendet die beim Import konfigurierte Zeitzone. Eine Zeitreihe vergleicht die lokalen Kalendertage der Quellen; die Antwort nennt die beteiligten Zeitzonen. Fehlende Beobachtungen ergeben `null`. Summen beziehen sich auf beobachtete Tage. Gewichte verwenden Tagesmediane; Wochen- und Monatswerte sind Mittel dieser Mediane. Periodenvergleiche nennen Stichprobengrößen und vergleichen auch die Tagespositionen, für die beide Zeiträume geeignete Werte haben.
- **Training.** Session-IDs aus einem erfolgreichen Import lassen sich direkt in `get_training_session` verwenden. `get_exercise_progress` akzeptiert mehrere Übungs-IDs. Ohne IDs liefert das Tool die verfügbare Historie nach Übungsvarianten paginiert. Geräte-, Langhantel-, Kurzhantel-, Zusatz- und Unterstützungsgewicht bleiben unterscheidbar. Das Volumen zählt beobachtete externe Last mal Wiederholungen getrennt nach Lastkonvention. Geschätztes 1RM verwendet Epley und nennt die zugrunde liegenden Sätze. RIR, Satztyp und Übungsreihenfolge können bei älteren oder unvollständigen Importen fehlen. Der bestehende Boostcamp-Import lässt als Warm-up markierte Sätze aus.
- **Körpermessungen und Ziele.** Gewicht wird in Kilogramm geliefert. Weitere Messwerte verwenden die Feldnamen und Einheiten der vorhandenen Körpermessungstabelle. Mess- und Erfassungszeit sind separat. Gewichts-Buchungen prüfen auf passende importierte Messungen. Zieländerungen und Zuordnungen verwenden Revisionen; die optionale Definitionshistorie enthält frühere, über dacho.me geänderte Definitionen. Eine Meilensteinlöschung erfordert eine Vorschau und erhält die Frist der zugeordneten Ziele.
- **Bibliothek.** Dateiinhalte sind ein eigener OAuth-Bereich. Unterstützt sind UTF-8-Text und beschränkte Seitenausschnitte von PDFs mit Textschicht. Die Antwort enthält Text- und Seitenfortsetzung. Die PDF-Extraktion läuft lokal über Poppler. Das Produktionspaket bringt die Laufzeit mit. Außerhalb des Produktionspakets verwendet der Server ein lokal installiertes `poppler-utils`. Öffentliche Freigaben, Ablaufänderungen und Kurzlink-Deaktivierungen verwenden eine an den gelesenen Zustand gebundene Vorschau. Die Vorschau kennzeichnet auch den Zugriff über freigegebene Sammlungen. Passwortgeschützte Freigaben können weiterhin in der Webapp angelegt werden.
- **Schreibaufrufe.** Pro Buchung oder Batch-Element möglichst eine eigene UUID verwenden und sie bei einer Wiederholung mit denselben Eingaben senden. Batch-Antworten weisen Erfolge und Fehler separat aus. Zeitweise unbestätigte externe Schreibvorgänge können einen Abgleich mit der Quelle erfordern. Änderungen direkt in Notion unterliegen dessen Revisions- und Konsistenzgrenzen.

## Ausgelassene Funktionen

| Funktion | Grund |
| --- | --- |
| `get_nutrient_coverage` und Abnahmefall N11 | Der vorhandene Lebensmittelkatalog enthält Kalorien und Makronährstoffe, aber keine ausreichend belastbaren Mikronährstoffdaten. Es gibt keine externe Nährwertdatenbank und keine Ersatzberechnung. Gemessene oder geschätzte konsumierte Lebensmittelmengen stehen über `get_nutrition` bereit. |
| `update_training_program` | Der Connector verfügt über keinen autoritativen Schreibpfad für das Trainingsprogramm. Änderungen erfolgen in der zuständigen Quelle. |
| Historische Trainingsplan-Snapshots | Die vorhandene Plananbindung liefert aktive Einträge und vorhandene Versionsbezeichnungen. Vollständige historische Planstände lassen sich daraus nicht verlässlich rekonstruieren. |
