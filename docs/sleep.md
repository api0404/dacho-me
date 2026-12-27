# Sleep without a wearable

Sleep times are estimated from iPhone use and confirmed in the morning. There is no motion, sound or Health data involved.

## Signals

Personal automations in Apple Shortcuts call `POST https://dacho.me/api/activity/sleep/signals` with an Activity key in `x-api-key` and the JSON body `{"event":"closed"}`. The event is `closed` or `opened` for the chosen apps, or `alarm` when an alarm is stopped. The server uses its receipt time, so the Shortcut needs no date formatting, and app names are never sent. Settings → Integrations → Sleep lists the setup steps.

Three prepared Shortcuts, one per event, are public files under `/api/activity-shortcuts/sleep/`. They contain no address and no key: on import, the iPhone asks for a setup code (`<address>|<key>`) that Settings creates. [`build_sleep.py`](../infra/shortcuts/build_sleep.py) builds them unsigned; the [Shortcut notes](../infra/shortcuts/README.md) cover signing. The automations that run them have to be added by hand, because Apple does not allow importing those.

Signals between 18:00 and 14:00 in the account calendar are stored in `activity.sleep_signals`. Later ones only update `activity.sleep_status`, so setup can be tested during the day.

## Estimate

[`sleep-model.ts`](../server/src/domains/activity/sleep-model.ts) is a pure function of the stored signals. A night belongs to the date of its wake-up.

- The estimate is the quiet stretch of at least three hours that overlaps 23:00–09:00 the most. It starts at the last signal before it and ends at the next signal or alarm.
- Using the phone for up to 30 minutes between 23:00 and 05:00 does not end the night. A stopped alarm always does.
- A side without a signal stays unknown and is never filled in.
- Estimates are recalculated on every read, so they can be compared with confirmed times after a change to the rules.

Known limits: reading in bed without the phone counts as sleep, apps without an automation are invisible, and a signal sent while the phone is offline is lost.

## Morning check

The Home card is contextual. It uses the `sleep-check` data condition and is shown first from 05:00 to 18:00 while last night has an estimate that is not confirmed. Confirming stores the times and an optional quality from 1 to 5 in `activity.sleep_nights`, and the card disappears.

## Reading sleep

Activity → Sleep (`/training#sleep`) shows the last 7, 30 or 90 nights: average duration, usual times, how much the bedtime varies (mean absolute deviation, from three nights on) and quality. Each night is a bar on a shared clock axis, solid when confirmed and outlined when only estimated. Any of the last 90 nights can be confirmed, corrected or added there. Weekly averages appear once there are confirmed nights in more than one week.

Averages and the Analytics metrics `sleep.duration` and `sleep.quality` use confirmed nights only, by wake-up date. The account export includes signals and confirmed nights.

## MCP

`get_sleep` (`activity:read`) returns up to 90 recent nights with local times, estimates kept apart from confirmed nights, and averages over confirmed nights. `get_data_inventory` counts confirmed nights as the source `sleep`.

`confirm_sleep` confirms, corrects or adds one of the last 90 nights under the same rules as the browser. It needs the separate `sleep:write` permission, so existing connections have to be reconnected and the Notion inbox needs it switched on. A call without a quality keeps the saved rating.
