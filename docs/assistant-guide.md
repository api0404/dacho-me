# Assistant guide

One text per account (`core.assistant_guides`, up to 8,000 characters) in which the owner tells AI assistants how to answer, log and interpret their data. It is edited in Settings → Integrations → Assistant guide. Saving an empty text removes it.

## How assistants get it

- **When connecting.** The guide follows the fixed server instructions in the `initialize` response. Clients can keep these instructions for a long time or shorten them, so the text first points to the tool and states when its values were read.
- **On request.** `get_assistant_guide` returns the full text with current values, or `null` without a guide.

Every connection can read the text itself, whatever its scopes. Do not put anything in it that a connected assistant should not see. If the guide cannot be read while connecting, the connection works without it. The Notion command inbox does not offer the tool.

There is no tool for changing the guide. Assistants also read content from other people, and a changed guide would affect every later conversation.

## Live values

`{{name}}` is replaced when the guide is read. Names ignore case and surrounding spaces. Saving rejects an unknown name. The list lives in `server/src/domains/assistant-guide/values.ts`.

| Name | Shows | Required scope |
| --- | --- | --- |
| `today`, `timezone` | Local date with weekday; account time zone | None |
| `weight` | Latest daily median of the past year with its date | `body:read` |
| `weight.week` | Mean of the daily medians, last 7 days including today | `body:read` |
| `targets` | Current calorie and macro targets | `nutrition:read` |
| `calories.week`, `protein.week` | Daily average, 7 days up to yesterday | `nutrition:read` |
| `steps.week` | Daily average, 7 days up to yesterday | `activity:read` |
| `sleep.week` | Average of confirmed nights, last 7 days including today | `activity:read` |
| `workout.last` | Name and date of the latest workout in the past year | `training:read` |
| `goals` | Open goals with target, deadline and current value | `goals:read` |

- A value is filled in only if the connection has the scope and the module is enabled. Otherwise the text shows `[Latest weight: not shared with this connection]`.
- Averages name the number of recorded days. Days known to be incomplete are left out. Without any record the text shows `nothing recorded`, never zero.
- Values are reduced to one line, limited in length and never expanded again, because goal and workout names can come from imports.

The preview in Settings uses the owner's own access, so it can show more than a connection with fewer permissions receives.
