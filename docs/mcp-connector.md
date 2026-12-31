# dacho.me MCP-Connector

Der Connector läuft am bestehenden Streamable-HTTP-Endpunkt `https://app.dacho.me/mcp`. Neue Rechte lassen sich beim erneuten Verbinden über den OAuth-Dialog auswählen. Bestehende Verbindungen behalten ihre bisherigen Rechte. Die Tool-Liste zeigt die Funktionen, die der Verbindung und den aktuell freigeschalteten dacho.me-Modulen entsprechen. Jeder Aufruf prüft diese Rechte erneut. Die Tracker verwenden PostgreSQL; eine Notion-Verbindung ist nicht erforderlich.

OpenCode kann den MCP-Endpunkt mit seiner [offiziellen OAuth-Client-ID](https://opencode.ai/oauth/opencode/client.json) verbinden. Zugelassen sind `http://127.0.0.1/callback`, `http://localhost/callback` und für ältere Clients `http://127.0.0.1/mcp/oauth/callback` mit einem optionalen lokalen Port. Der Token-Tausch erfordert dieselbe vollständige Rücksprungadresse wie die Autorisierung. Es gelten weiterhin S256-PKCE und die MCP-Ressource `https://app.dacho.me/mcp`.

| OAuth-Berechtigung | Tools |
| --- | --- |
| Ein oder mehrere Tracker-Leserechte | `get_daily_brief`, `get_tracker_status`; mit Ernährung, Body, Activity oder Training auch `get_timeseries` und `compare_periods` |
| Ein oder mehrere Tracker-Leserechte, einschließlich Places, Gym, Digital Activity und Journal | `get_data_inventory` |
| Jede Verbindung | `get_assistant_guide`, siehe [Assistant guide](assistant-guide.md) |
| `nutrition:read` | `search_nutrition_foods`, `get_nutrition`, `search_reference_foods`, `get_nutrients`, `get_meals`, `suggest_meals` |
| `nutrition:write` | `log_nutrition`, `correct_nutrition_entries`, `save_nutrition_food`, `set_food_components`, `set_food_nutrients`, `set_nutrition_day_status`, `set_nutrition_targets`, `save_meal`, `log_meal` |
| `body:read` | `get_body` |
| `body:write` | `log_body_measurements`, `correct_body_measurements` (weights accept an optional note; an entry for today without a time gets the current time) |
| `training:read` | `get_training_overview`, `list_training_sessions`, `get_training_session`, `search_training_exercises`, `get_exercise_progress`, `get_training_program`, `get_boostcamp_sync` |
| `training:sync` | `start_boostcamp_sync`, `get_boostcamp_sync` |
| `activity:read` | `get_movement`, `get_sleep` |
| `sleep:write` | `confirm_sleep` |
| `places:summary` | `get_places_overview`, `get_time_distribution`, `get_mobility_summary`, `list_zones` |
| `places:detail` | `get_places_timeline`, `list_place_visits`, `list_place_journeys`, `get_place_routines` |
| `occupancy:read` | `get_gym_forecast`, `get_gym_occupancy_history`, `get_gym_readings` (einzelne 5-Minuten-Messungen, bis zu 14 Tage pro Aufruf), `get_gym_model_evaluation` |
| `digital:summary` | `get_digital_activity`, `get_digital_activity_breakdown` |
| `digital:detail` | `get_digital_activity_timeline`, `get_digital_focus_blocks` |
| Both detail scopes | `get_digital_activity_by_visit` |
| `goals:read` | `get_goals` |
| `goals:write` | `save_goal`, `save_milestone`, `remove_goal_or_milestone` |
| `files:read` | `search_files`, `get_file` |
| `files:content` | `read_file_content` |
| `files:write` | `upload_file` |
| `collections:read` | `list_collections`, `get_collection` |
| `collections:write` | `save_collection` |
| `links:write` | `create_short_link` |
| `links:read` | `list_short_links` |
| `sharing:write` | `update_sharing` |

Der Tracker-Toolkatalog wird auch vom [Notion Command Inbox](notion-command-reference.md) verwendet. Beide Transporte verwenden dieselben Input-Schemas und fachlichen Handler. Notion ergänzt nur den Nachrichtenumschlag, seine Zugriffsgrenzen und Response-Snapshots.

## Workflows

- **Datenbestand und Zeiträume.** `get_data_inventory` liefert je freigegebener Quelle Anzahl, erfasste Tage sowie den ersten und letzten lokalen Tag über die gesamte Historie. Die Einheiten unterscheiden sich je Quelle. `files` erscheint nur zusätzlich zu mindestens einem Tracker-Leserecht. Pro Aufruf gelten höchstens 366 Tage für Ernährung, Körper, Training, Activity und Zeitreihen, 93 Tage für Places-Zusammenfassungen und 31 Tage für Gym-Verlauf und Digital Activity. `describe_metrics` nennt `requiredFilters` und `maxRangeDays` je Metrik.
- **Kompakte Antworten.** `get_nutrition` lässt bei Zeiträumen über 31 Tagen Tage ohne Einträge in `days` aus und setzt `untrackedDaysOmitted`. `counts.untracked` zählt sie weiterhin, `includeUntrackedDays: true` liefert sie mit. `get_tracker_status` enthält den Boostcamp-Schema-Audit nicht mehr; er bleibt über `get_boostcamp_sync` unter `result.programAudit` abrufbar.
- **Training synchronisieren und auswerten.** `start_boostcamp_sync` liefert eine Lauf-ID. `get_boostcamp_sync` liefert unter `nextAction` den nächsten Schritt. Nach einem erfolgreichen Lauf verweist `latest_verified` auf das letzte von diesem Lauf verifizierte Training, auch wenn seine Daten unverändert waren. `latest_recorded` ist der Rückgriff auf das letzte gespeicherte Training, etwa bei älteren Sync-Läufen ohne verifizierte Session-ID. Bei offenen Sync-Problemen führt der nächste Schritt zur Prüfung in den Boostcamp-Einstellungen.
- **Wiederholte Buchungen.** Bei einem Timeout oder einer verlorenen Antwort denselben Aufruf mit derselben UUID und identischen Buchungsdaten wiederholen. Ein explizites Datum verhindert eine versehentliche Verschiebung über den Tageswechsel. Bereits verwendete IDs mit abweichenden Eingaben werden als Konflikt behandelt. Bei Änderungen zuerst die aktuelle ID und Revision abrufen. Eine Sichtprüfung in Notion ist nicht mehr Bestandteil des Workflows.
- **Ernährung.** `get_nutrition` liefert aggregierte Lebensmittelmengen, Medianportionen, Mengen mit Schätzstatus und häufig am selben Tag protokollierte Lebensmittelpaare. Für Schulzeiten können Clients `timeWindows` mit Zeitstempeln aus ihrem Kalender übergeben. Die Zeitfenster begrenzen Einträge und Lebensmittelmengen. Tagesbilanzen beziehen sich weiter auf den vollständigen protokollierten Tag. Einträge ohne bekannten Verzehrzeitpunkt sind separat ausgewiesen. Änderungen an Profilen lassen bereits gespeicherte Nährwerte der Einträge bestehen. `set_nutrition_targets` übernimmt Teiländerungen sofort und speichert Zielstände ab der ersten Änderung über dacho.me. Für frühere Tage kennzeichnet das Tool aktuelle Ziele ausdrücklich als Referenz.
- **Mahlzeiten.** „Was soll ich essen?“ braucht einen Aufruf: `suggest_meals` liefert bis zu drei Pläne aus einer gespeicherten Mahlzeit und höchstens drei Snacks (davon höchstens ein Getränk), passend zum Rest des Tages. Bleibt eine Mahlzeit mehr als 100 kcal darunter, werden zwei Mahlzeiten kombiniert; `meals` nennt sie. Sind keine Kalorien übrig, ist `plans` leer und `note` sagt das. Es speichert nichts. `mealsLeft` nennt die noch kommenden Mahlzeiten, `plannedKcal` bereits verplante Kalorien, `target` ein eigenes Kalorienziel. `effort` begrenzt den Aufwand, `mealIds` die Auswahl. Fehlt eine Zutat, erneut mit ihrer ID in `excludeFoodIds` aufrufen, denn ob etwas zu Hause ist, weiß das Tool nicht. `lockedFoods` legt Lebensmittel mit genauer Menge fest (`g`, `ml` oder `piece`), auch solche, die nicht zur Mahlzeit gehören; der Rest wird darum herum berechnet. `good` heißt höchstens 100 kcal daneben, höchstens 20 g Protein darunter und 15 g Fett darüber; sonst nennt `misses` die Abweichung in Worten. `log_meal` nimmt `items` eines Plans unverändert oder mit geänderten, ergänzten und weggelassenen Lebensmitteln und legt je Lebensmittel einen normalen Eintrag an, alle oder keinen. Die `mealId` je Lebensmittel ordnet den Eintrag seiner Mahlzeit zu; die `mealId` des Aufrufs gilt nur für Lebensmittel ohne eigene. Beide sind optional. Wer eine Menge ändert, lässt `pieces` weg. `save_meal` legt an, ersetzt oder löscht und setzt `effort`; mit `entryIds` wird protokolliertes Essen in einem Aufruf zur Mahlzeit. Als Snack markiert `save_nutrition_food` ein Lebensmittel mit `snack`; `snackMinimum` und `snackMaximum` sind seine Portion, sonst gilt ein Standardwert bis etwa 250 kcal. Hat eine Zutat inzwischen eine andere Einheit, steht die Mahlzeit unter `skipped`, bis ihre Menge neu gespeichert ist. Details stehen unter [Meals](food-discovery.md#meals).
- **Mikronährstoffe.** `get_nutrients` rechnet live aus protokollierten Mengen und der BLS-Zuordnung je Lebensmittel. Zuerst `get_nutrients` aufrufen und die Lebensmittel unter `unmapped` nach Kalorien abarbeiten, dann Codes mit `search_reference_foods` suchen und bis zu 20 Zuordnungen pro Aufruf mit `set_food_components` speichern. Eine bestehende Zuordnung steht samt Revision unter `nutrientMapping` in `search_nutrition_foods`; ohne Zuordnung entfällt `revision`. `newFood` in `log_nutrition` nimmt optional `components` und `componentsStatus` an und speichert Lebensmittel, Zuordnung und Eintrag gemeinsam oder gar nicht. Eigene Nährstoffwerte, etwa vom Etikett oder für angereicherte Produkte und Supplemente, setzt `set_food_nutrients` je 100 g oder ml des Lebensmittels in der festen Einheit des Codes. Sie haben Vorrang vor den BLS-Komponenten, brauchen keine Zuordnung und stehen samt Revision unter `nutrientOverrides` in `search_nutrition_foods`. Jeder Aufruf ersetzt alle eigenen Werte des Lebensmittels. `null` heißt unbekannt. `total` ist bei `coveragePercent` unter 100 ein Mindestwert. `macroWarnings` blockiert nicht, weist aber oft auf eine falsche Zuordnung oder fehlende Dichte hin. Details stehen unter [Food components and nutrients](food-discovery.md#food-components-and-nutrients). Es gelten die bestehenden Rechte `nutrition:read` und `nutrition:write`.
- **Bewertung der Nährstoffe.** `assessment` je Nährstoff enthält `target`, `upperLimit` oder `guideline`, `percentOfTarget`, `status` (`low`, `close`, `ok`, `near`, `above`) und ohne Status den Grund in `reason`, jeweils pro Tag und in der Einheit des Nährstoffs. Grundlage sind nur vollständige Tage vor heute. Der Tageswert `averagePerDay` teilt durch alle diese Tage und kann deshalb von `completeDays.average` abweichen. EPA und DHA werden nur als Summe in `epaDha` bewertet. `assessment` auf oberster Ebene nennt Quelle, Altersgruppe und wie viele der bewerteten Nährstoffe gedeckt sind, auch bei einer Auswahl über `nutrients` immer für alle. Fehlt Geburtsdatum oder Geschlecht oder gibt es keine passende Altersgruppe, sind alle Bewertungen `null` und `note` nennt den Grund. Geburtsdatum und Geschlecht gibt das Tool nicht aus.
- **Tracker.** Datumsgrenzen sind inklusiv. Ernährung, Körpermessungen und Training verwenden Europe/Vienna. Activity verwendet die beim Import konfigurierte Zeitzone. Eine Zeitreihe vergleicht die lokalen Kalendertage der Quellen; die Antwort nennt die beteiligten Zeitzonen. Fehlende Beobachtungen ergeben `null`. Summen beziehen sich auf beobachtete Tage. Gewichte verwenden Tagesmediane; Wochen- und Monatswerte sind Mittel dieser Mediane. Periodenvergleiche nennen Stichprobengrößen und vergleichen auch die Tagespositionen, für die beide Zeiträume geeignete Werte haben.
- **Places.** `places:summary` erfordert eine explizite Freigabe und das Places-Modul. Die Tools liefern aggregierte Aufenthalts- und Mobilitätsdaten sowie Zonennamen, keine allgemeinen Roh-GPS-Exporte. Zonennamen können personenbezogene Informationen enthalten. `get_places_overview` akzeptiert alternativ zu `from`/`to` den Parameter `lastDays` (1–93 lokale Kalendertage einschließlich heute). Die Grenzen werden bei jedem Aufruf in der Places-Zeitzone neu berechnet. Beide Varianten dürfen nicht kombiniert werden. Optional begrenzt `zoneNames` (1–20 verschiedene exakte Namen aktiver Zonen) die Ausgabe `zones` auf die angegebene Reihenfolge, einschließlich Zonen ohne erfasste Aufenthalte (Dauer und Anzahl 0, Durchschnitt null). Unbekannte oder nicht eindeutige Namen werden abgelehnt; andere Zusammenfassungen bleiben unverändert. `nights` zählt pro Zone die abgeschlossenen Nächte, in denen sie mehr als die Hälfte der Zeit von 00:00 bis 06:00 Uhr (Places-Zeitzone) ausmacht; Nächte ohne eindeutige Zone werden nicht gezählt.
- **Training.** Session-IDs aus einem erfolgreichen Import lassen sich direkt in `get_training_session` verwenden. `get_exercise_progress` akzeptiert mehrere Übungs-IDs. Ohne IDs liefert das Tool die verfügbare Historie nach Übungsvarianten paginiert. Geräte-, Langhantel-, Kurzhantel-, Zusatz- und Unterstützungsgewicht bleiben unterscheidbar. Das Volumen zählt beobachtete externe Last mal Wiederholungen getrennt nach Lastkonvention. Geschätztes 1RM verwendet Epley und nennt die zugrunde liegenden Sätze. RIR, Satztyp und Übungsreihenfolge können bei älteren oder unvollständigen Importen fehlen. Der bestehende Boostcamp-Import lässt als Warm-up markierte Sätze aus.
- **Körpermessungen und Ziele.** Gewicht wird in Kilogramm geliefert. Weitere Messwerte verwenden die Feldnamen und Einheiten der vorhandenen Körpermessungstabelle. Mess- und Erfassungszeit sind separat. Gewichts-Buchungen prüfen auf passende importierte Messungen. Zieländerungen und Zuordnungen verwenden Revisionen; die optionale Definitionshistorie enthält frühere, über dacho.me geänderte Definitionen. Eine Meilensteinlöschung erfordert eine Vorschau und erhält die Frist der zugeordneten Ziele.
- **Bibliothek.** Dateiinhalte sind ein eigener OAuth-Bereich. Unterstützt sind UTF-8-Text und beschränkte Seitenausschnitte von PDFs mit Textschicht. Die Antwort enthält Text- und Seitenfortsetzung. Die PDF-Extraktion läuft lokal über Poppler. Das Produktionspaket bringt die Laufzeit mit. Außerhalb des Produktionspakets verwendet der Server ein lokal installiertes `poppler-utils`. Öffentliche Freigaben, Ablaufänderungen und Kurzlink-Deaktivierungen verwenden eine an den gelesenen Zustand gebundene Vorschau. Die Vorschau kennzeichnet auch den Zugriff über freigegebene Sammlungen. Passwortgeschützte Freigaben können weiterhin in der Webapp angelegt werden.
- **Dateien hochladen.** `upload_file` legt eine Datei bis 10 MiB privat in Files ab. Der Inhalt kommt als Base64, höchstens 45.000 Bytes pro Aufruf, weil der Endpunkt Anfragen auf 64 KiB begrenzt. Größere Dateien brauchen mehrere Aufrufe mit derselben `requestId`, demselben Namen und derselben Größe; `nextOffset` nennt die nächste Position. Ein wiederholter Teil wird nicht doppelt gespeichert. Es gelten dieselben Limits, Prüfungen und die Entfernung von Standortdaten wie beim Upload im Browser. Bestehende Verbindungen brauchen das neue Recht `files:write`.
- **Schreibaufrufe.** Pro Buchung oder Batch-Element möglichst eine eigene UUID verwenden und sie bei einer Wiederholung mit denselben Eingaben senden. Batch-Antworten weisen Erfolge und Fehler separat aus. Bei einem Konflikt den aktuellen Datensatz abrufen, bevor eine neue Änderung gesendet wird.

## Ausgelassene Funktionen

| Funktion | Grund |
| --- | --- |
| Referenzwerte und Bewertung der Nährstoffzufuhr | `get_nutrients` ersetzt das früher ausgeschlossene `get_nutrient_coverage` und liefert Mengen und Abdeckung aus BLS 4.0. Die Bewertung kommt aus derselben Serverfunktion wie der Tab Nutrients. Sie vergleicht mit den Referenzwerten der gewählten Quelle und ist keine medizinische Beurteilung oder Mangeldiagnose. |
| `update_training_program` | Der Connector verfügt über keinen autoritativen Schreibpfad für das Trainingsprogramm. Änderungen erfolgen in der zuständigen Quelle. |
| Historische Trainingsplan-Snapshots | Die vorhandene Plananbindung liefert aktive Einträge und vorhandene Versionsbezeichnungen. Vollständige historische Planstände lassen sich daraus nicht verlässlich rekonstruieren. |

## Fitness media

`list_body_media` and `list_training_media` return private association metadata, attachment IDs, and any linked tracker data that can still be resolved. These tools require `files:read` and the matching `body:read` or `training:read` scope. For analyses, pass the recording association as `parentId`. `list_training_media_targets` provides the stable links accepted by the training media tools.

To attach an owned, permanent Library file or edit an existing association, also grant `body:media-write` or `training:media-write`. Send an optional UUID as `requestId` when attaching a file so the same operation can be safely retried. Fitness media tools return file IDs and metadata. Photo-sharing controls are available in the workspace.

## Journal

The 2026-12-14 release baseline passed full CI and deployment; account-specific live acceptance is separate. See [current release evidence](current-status.md).

Historical 2026-12-10 checkpoint: [CI 48667420718](https://github.com/api0404/dacho-me/actions/runs/48667420718) on `cb5dc37`: production build, 59 backend unit tests, 36 PostgreSQL tests, 33 client model tests, Journal browser and Files/Notion settings smoke passed. Full release failed on navigation-smoke (Journal menu item absent from expected list) and goals-browser (missing fixture for GET /api/journal/prompts); deploy skipped.

The `journal` module exposes private user-authored text and optional subjective numeric observations. OAuth scopes `journal:read`, `journal:write`, and `journal:settings` must be explicitly granted. List/get entries, list metrics/reminders/prompts, save/remove entry, save metric/defaults/reminder and dismiss prompt use the same domain services as REST. A write requires `requestId`; edits/deletion require `id` and `revision`, deletion requires confirmation. `save_journal_entry` can complete an occurrence atomically with `promptId` and its original reference. Never invent ratings or observations. See [Journal design](journal-design.md). The shared Notion catalog exposes Journal only when `DACHO_NOTION_JOURNAL_SOURCE_ID` exactly matches the provisioned private Command Inbox source, independently of other sensitive scopes. Journal responses contain user-authored private content; do not enable this setting in a shared workspace.

### Explicit nutrition snapshot refresh (candidate)

`correct_nutrition_entries` update items support `refreshMacros: true` to intentionally recompute a single historical entry using its current food profile. The default continues to preserve historical snapshots. Current revisions and ordinary write permissions are required; incompatible units or missing nutrients fail without mutation. Entry ID, dates, notes and original quantity conversion remain unchanged unless explicitly edited. REST PATCH supports the same flag. Discover the schema after deployment.

## Public Pages

Optional scopes: `pages:read` for owned drafts and published page content, `pages:write` for draft creation and edits, `pages:publish` for publishing, unpublishing and explicitly confirmed live edits (which also require write access). Reconnect to grant new scopes. Create a draft using `create_public_page`; read it using `get_public_page` and use the returned revision for every subsequent change. The published URL is null until publishing. Indexing defaults to disabled for new MCP drafts. All writes require a stable request UUID and use durable receipts. The homepage address cannot be unpublished or changed through these tools. Browser editing, existing page limits and image handling remain intact. Notion uses the same registry but requires independently bound sources; see the [Notion command reference](notion-command-reference.md).

## Semantic Analytics

See [Semantic Analytics](semantic-analytics.md) for the shared native MCP and Notion metric catalog, bounded query and correlation contracts. Discover the current authorized schemas through tool discovery; deployed code does not imply a particular account grant.

The initial 12D implementation adds `discover_insights` to the shared analytics tool catalog. See [Semantic Analytics](semantic-analytics.md).


### Context detail (Places and Digital Activity)

Detailed history is opt-in. Existing summary grants and legacy Notion environment grants do not imply either new detail scope. Native MCP clients must authorize the new scope; Notion users select the corresponding permission in the command-inbox settings. Both use the same tool catalog and account-scoped data sources.

| Tool | Scope | Result |
| --- | --- | --- |
| `get_places_timeline` | `places:detail` | Chronological known zones, municipalities, movement, uncertainty, probable places and reconstruction; up to 7 days |
| `list_place_visits` | `places:detail` | Named visits with timestamps, duration and evidence, optional zone/category filter; up to 31 days |
| `list_place_journeys` | `places:detail` | Reconstructed journeys between named zones, commute flag and common routes; `mayIncludeStop` marks journeys much slower than their distance explains; up to 31 days |
| `get_place_routines` | `places:detail` | Typical confirmed arrival/departure and frequent routes; up to 31 days |
| `get_digital_activity_timeline` | `digital:detail` | AFK-aware app/hostname intervals, optionally filtered by state; up to 7 days |
| `get_digital_focus_blocks` | `digital:detail` | Active blocks, configurable short gaps (0–15 minutes), top apps/domains/categories, switches; one day |
| `get_digital_activity_by_visit` | both detail scopes | Digital activity intersected with individual named visits, unique active time and device-time rankings; one day |

Supply explicit inclusive local dates (`from`, `to`) or `day` as indicated. Timestamps are ISO UTC; results include their local timezone. List results use `limit` / `offset` and return `nextOffset`. No raw GPS coordinates, device identifiers, window titles, full URLs, or content are returned. Identical digital labels are unioned across devices; different labels can overlap. Unique active time is deduplicated and rankings are device-time. Focus blocks describe observed device activity, not measured concentration. Unknown location and missing digital coverage are not evidence of absence; visit-level unique active time is null without overlapping observations. Journey endpoints and times may be reconstructed rather than directly observed.



## Production release tools (owner-only opt-in)

The release adapter dispatches the existing GitHub Actions workflow, not a shell
command on the VPS. It is fixed to `api0404/dacho-me`, `main` and
`release.yml`. It never accepts a repository, URL, workflow, branch or shell
command from the assistant. By default these tools are disabled.

### One-time server setup

1. Create a fine-grained GitHub PAT restricted to `api0404/dacho-me`, with
   Actions read/write and Contents read. Set an expiration and rotate before it
   expires. Do not paste the token into chat or Notion.
2. On the VPS identify the exact verified administrator account ID:
   `sudo -u postgres psql -p 5434 -d dacho_me`, then run `SELECT id,name,email FROM identity."user" WHERE role = 'admin';`
   (or run the SQL in a trusted database session; select the intended owner).
3. Store the following in a root-owned, mode-0600
   `/etc/dacho-me-release.env` file using `sudoedit`:

   ```dotenv
   DACHO_RELEASE_MCP_ENABLED=true
   DACHO_RELEASE_OWNER_ID=<exact-account-id>
   DACHO_RELEASE_GITHUB_TOKEN=<fine-grained-PAT>
   ```

4. Add a dedicated systemd drop-in to `dacho-me.service` via
   `sudo systemctl edit dacho-me.service`:

   ```ini
   [Service]
   EnvironmentFile=/etc/dacho-me-release.env
   ```

   Restart the service after the initial release containing the adapter is deployed.
   Do not add these credentials to the repository, workflow secrets, command inbox,
   or migration service. Set the enable flag to false and restart to disable.
5. Native MCP: reconnect and explicitly grant `deployment:read` and
   `deployment:write`. Notion: Settings → Notion adapter → Tool permissions →
   Production deployment → enable Read release status and Deploy checked main to
   production, then save. Only the configured, verified admin can enable them.
   Keep the inbox private: editors can submit commands under its granted authority.

### Commands

| Tool | Input | Result |
| --- | --- | --- |
| `get_release_status` | `{}` | Exact main SHA, latest push checks, running server SHA, existing request and matching workflow |
| `deploy_release` | `{"expectedSha":"<40-character main SHA>","confirm":true}` | Durable queued approval and GitHub dispatch outcome |
| `get_deployment_status` | `{"sha":"<approved SHA>"}` | Matching run, job and step states, promotion outcome and running server revision |

Approve the exact SHA before invoking the write tool. The server persists the approval and waits outside GitHub Actions until the exact main checks succeed; missing push runs receive a 60-second registration grace period. A changed main SHA or failed CI blocks dispatch, and approvals expire after two hours. The workflow rechecks the approved SHA and requires a successful exact-commit package or performs full validation if none is available. The reservation prevents automatic retries of ambiguous dispatches.

Each SHA has at most one adapter dispatch reservation per configured owner. The
reservation and outcome are stored in the existing write receipt table before and
after the external call. A network failure, restart or timeout may leave the
outcome uncertain. Never re-dispatch automatically: inspect the matching GitHub
Actions run and use the manual release procedure after review if necessary.
Notion read commands require new request IDs for fresh results. A successful
dispatch is not a successful deployment. The running server SHA is obtained from
the deployed release path; local builds return null.

If the application is unreachable, use the independent GitHub Actions UI or the
existing CLI fallback, `gh workflow run release.yml --ref main -f deploy=true`.
The first installation also needs the existing deployment path.

### Digital Activity rule management

- `list_digital_activity_rules` (requires `digital:summary` or `digital:settings`): returns the ordered rules and category labels, including built-in fallbacks. Results are paginated (`limit` 1–100, default 100, and `offset`; the response has `total` and `nextOffset`) and accept an exact `category` filter.
- `upsert_digital_activity_rules` (requires explicitly granted `digital:settings`): atomically creates or updates rules by kind and pattern. Input is `{"rules":[{"kind":"domain","pattern":"chatgpt.com","category":"AI Interaction"}]}`. App, exact domain and domain suffix rules are supported. A new category label is created by assigning it to a rule; there is no separate category table. Supplied rules move to the front in input order; unrelated rules retain their order. Exact matches take precedence over suffix matches. A batch accepts up to 100 rules and an account up to 1000; duplicate input keys and larger totals are rejected. The response contains only the supplied rules, the account's `total` and all category labels. Historical reports use the current rules without rewriting observations.

For Notion, enable **Manage category rules** in the account's Command Inbox permissions. Existing read-only and legacy grants do not authorize writes. For native MCP, reconnect with `digital:settings` consent.


## Physical activity (PR #27 implementation candidate)

Existing Activity access is still the compatibility grant named boostcamp; an actual connected Boostcamp account is not required. New scopes are explicit and not added to legacy grants:

| Scope | Tools |
| --- | --- |
| `physical-activity:read` | `list_activity_sessions`, `get_ski_activity` |
| `physical-activity:write` | `create_activity_session` |

A manual activity requires sport, local day and a UUID requestId. Optional durationSeconds, start/end with IANA timezone, location, notes and RPE (0–10). Unknown durations remain null. Ski records contain provider estimates and graph evidence; multiple records can describe one canonical session. Do not treat them as GPS or sum overlapping records. Skiline connection and file import are browser-only. See [roadmap 13](roadmap/13-provider-adapters-and-physical-activity.md) for pending verification.

## Account, device workspace and configuration tools

New settings permissions are explicitly opt-in for both native MCP and Notion. Existing grants are not widened. Reconnect or select the new permission in the private Command Inbox settings.

| Scope | Tools |
| --- | --- |
| `physical-activity:settings` (Places and Activity modules required) | `list_place_activity_rules`, `upsert_place_activity_rule`, `delete_place_activity_rule`, `list_activity_suggestions`, `decide_activity_suggestion` |
| `places:settings` | `list_place_zones`, `list_place_categories`, `save_place_category`, `create_place_zone`, `update_place_zone`, `delete_place_zone`, `get_places_settings`, `update_places_settings` |
| `digital:settings` | Existing list/upsert tools plus `delete_digital_activity_rules`, `rename_digital_activity_category` |
| `occupancy:settings` | `get_occupancy_preferences`, `set_occupancy_preferences`, `set_preferred_bedtime` |
| `training:settings` | `get_boostcamp_schedule`, `set_boostcamp_schedule` |
| `account:settings` | `get_account_preferences`, `update_account_preferences` |
| `integrations:read` | `list_integrations` (non-secret, module-filtered statuses) |
| `integrations:sync` | `start_skiline_sync` |
| `workspace:settings` | `list_workspace_devices`, `get_home_layout`, `update_home_layout`, `rename_workspace_device` |

Read the current device ID and revision before modifying a layout. Every browser installation registers a random account-scoped ID when Home is opened; a desktop and a phone have independent dashboards even on the same account. Resizing does not switch profiles. Initial local layout is imported once, later changes synchronize to PostgreSQL. The browser retains local cache/drafts and checks server revisions before writes. Conflicting edits require an explicit reload. The account calendar and tracker data are shared, appearance remains local to the device. Never treat a device ID as an authentication credential.

Places rules generate suggestions after a closed visit, not an automatic activity. Confirm only an explicit suggestion key, with the user's approval. Zone deletion requires confirmation, and retention/deletion, credential management, pairing and permission changes remain browser workflows. Read-only Places summaries continue to omit coordinates; `places:settings` explicitly allows configured zone coordinates, not raw GPS history.

### Unified Timeline

`get_timeline` returns paginated timed and date-only events for an inclusive range of at most seven days. `get_daily_context` returns a compact one-day summary. Both derive source permissions from existing detail/read scopes; no universal scope bypasses domain access. Training and physical-activity scopes are evaluated separately. Source failures are explicit and unknown timestamps remain unknown. No raw device identifiers or coordinates are returned. The `sleep` source needs `activity:read`; the `body` source returns weight measurements without their notes and needs `body:read`.

## Widget Studio (development channel)

Administrators can edit Nutrition source in Settings → Integrations → iOS Widgets → Widget Studio. Drafts are immutable snapshots with SHA-256 digests and optimistic channel revisions. Syntax validation compiles an async function body without executing it; never put tokens or secrets in source. Publishing an exact saved version updates only that account's opted-in development devices. Normal stable downloads remain bundled in the release. A separate Development loader requires device-token opt-in and explicit local consent; it fetches and verifies published source on each run, never executes cached remote code after failure or revocation, and shows an explicit failure state. Restore bundled stable by publishing a null versionId, or load and republish a prior immutable version. The hash detects corruption, not untrusted authorship.

Optional explicit admin-only OAuth and Notion permissions: `widgets:studio` (get_widget_studio, get_widget_version, validate_widget_source, save_widget_draft) and `widgets:publish` (publish_widget_development). Discover schemas, use exact expectedRevision and versionId, and obtain explicit approval before publication because code executes with local Scriptable privileges. Server never executes scripts. Legacy grants do not inherit these scopes. Physical Scriptable runtime acceptance remains open until tested.
