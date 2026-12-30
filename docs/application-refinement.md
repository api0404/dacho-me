# Application refinement

> Historical refinement notes. Notion-era data ownership statements below are superseded by PostgreSQL domain services. Do not treat this file as current architecture; use the [documentation index](README.md), [architecture](architecture-and-integrations.md) and current source. Preserve existing behavior only where it is still supported by the implementation.

The existing monochrome UI, five tabs, module permissions and APIs remain in place.

## Data interpretation

- Shared locale formatters own calendar dates, numbers, integer calorie readouts and weight precision. Stored values remain unchanged. Nutrition completion comes from the explicit Notion status, never from the presence/absence of an uncertainty flag.
- Nutrition's primary history average includes complete and probably-complete days with known calories and reports its sample size. All logged days form a separately labelled secondary average; missing entries/calories never become zeros.
- Home weight sparklines use elapsed calendar time. Home and Body use the existing guarded seven-day mean (daily medians, at least three observed days). Latest individual readings remain separate.
- A known zero-step observation is valid. An unobserved day is unavailable. Home can fall back to the latest observation on or before the selected date, explicitly labelled with its date and completeness; representative averages still use complete days only.
- Body derives its target and milestone context from the same evaluated Notion Goals as the Goals screen. It chooses the nearest unfinished future weight goal, then the most recent overdue goal, then the latest achieved goal. The old Body target is a fallback only when no valid weight goal exists. Linked targets cannot be overwritten through Body. The Goals scheduler persists baselines and achievement dates, and no longer mirrors targets into a second store.
- Goals lead with progress since the baseline, on Home and on the Goals page. Today's expected progress is a mark on the same bar, and the remaining distance is given in kilograms or repetitions. Without a baseline the page says that progress cannot be measured; it never shows 0%. The current value as a share of the target (`proximity`) stands only in the detail view and still sorts the list. Schedule uses a straight-line baseline-to-deadline reference from the later of creation/baseline dates; ±5 percentage points is on track. Missing/stale observations, invalid timelines, same-day goals and zero required changes yield insufficient data. Overdue, unachieved goals are behind schedule. Decreasing weight targets use the same signed change calculation. This is not a forecast. Exact training achievement still requires the prescribed performance.

## Interaction and layout

- Existing Home card spacing/sorting is retained. Macro targets/progress and calorie balance fit into the existing Nutrition card. Card actions align to the bottom.
- Quantity units no longer overlay editable text. Fields accommodate four/six-digit values at 16px with localized decimal input.
- Activity's mobile statistics use the same primary/secondary grid as Nutrition History. History uses page scrolling on mobile, with an expandable seven-day window and progressively disclosed workout links. Timezone stays with hourly detail.
- Activity subtabs remain on one horizontally scrollable row. Native safe areas and bottom scroll clearance remain centralized in mobile.css.
- Achieved goals are collapsed in the full Goals view and omitted from the compact active-goals summary. Existing ascending proximity sorting is unchanged.
- Body uses a compact one-row form where it fits; at 320px the submit action moves to a second row to keep the native date value readable.

## Verification

Existing model, API and browser tests cover changes, including target ownership, trajectory edge cases, complete/probable/partial/missing intake, known-zero versus missing movement, actual-date sparklines, collapsed achievements and quantity clipping. Responsive checks cover 320, 375, 390, 430 CSS pixels and desktop. No destructive schema changes or additional dependencies.

Validated locally with server/client type checks, production builds, 66 backend tests, 24 client model tests and the complete 19-script Chromium browser suite. Screenshots were inspected for Home, Nutrition, Body, Movement and Goals, including narrow/mobile and light/dark layouts. Browser fixtures exercise empty, partial, complete and stale datasets without touching production Notion records.

iOS WebKit standalone/browser checks run in CI because the local machine lacks WebKit's native shared libraries. Physical iPhone checks for keyboard, safe-area and background/resume behavior remain necessary; browser emulation cannot verify those OS interactions fully.

## Activity table and persistent controls

Overview and Movement remain separate subtabs. The combined date/steps/workout table now lives only in Movement, replacing its former stacked daily history. Overview retains its summary, next workout and latest session. Movement retains its date ranges, selection, historical records, hourly charts, heatmap and comparisons. Existing links, view-state keys, APIs, exports and synchronization are unchanged.

`PageToolbar` replaces the date-specific toolbar. Page tabs report their actual height so action/filter bars sit below them in mobile and desktop layouts. The existing Files, Nutrition, Body, Goals, Pages and Admin controls share the same sticky rule, while Sessions and Exercises keep their filters visible. Ordinary form sections do not acquire extra toolbars.

The bottom tab bar uses a transparent, top-anchored dock teleported to the document body. Its height and top offset follow VisualViewport resize/scroll events; no body scroll locking or forced scroll nudges are used. Keyboard dismissal retains the hidden tab state until the viewport recovers. Tests cover viewport offset changes, safe-area clearance and the blur/resize gap. Physical iPhone verification remains necessary for iOS compositor behavior (WebKit issue 312149).
