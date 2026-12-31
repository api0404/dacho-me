// Reviewed summaries of changes on main. Dates describe the Git history.
type Change = readonly [area: string, title: string, description: string];
type Period = { from: string; to: string; changes: readonly Change[] };

export const changelog: readonly Period[] = [
  {
    from: "2026-12-31",
    to: "2026-12-31",
    changes: [
      [
        "Account",
        "Accounts with logged food can be deleted",
        "Deleting an account failed as soon as it had logged a food from its own catalog. It now works, and removes that data with the account.",
      ],
      [
        "Nutrition",
        "Better snacks and two meals in one suggestion",
        "Each snack now has its own portion, which you set in the food editor. A suggestion uses up to three snacks, at most one of them a drink, and no more than it needs. If one meal is not enough for what is left of the day, two are suggested together, and each keeps its own entries when you log them. When no calories are left, the card says so. Your assistant can plan around foods and amounts you name.",
      ],
      [
        "Nutrition",
        "What should I eat?",
        "Today now suggests up to three of your saved meals for what is left of the day. Amounts change only a little, and foods you mark as snack fill the rest. Before logging you can change, lock, swap, add or remove foods and adjust the rest, without changing the saved meal. Under Options, say how many meals are still to come, what is already planned or how many calories you want. “Don’t have it” leaves a food out for today. Logged meals stay together in the list, and Quick add finds your meals too.",
      ],
      [
        "Nutrition",
        "Save foods you eat together as a meal",
        "The new Meals tab keeps combinations of foods with their amounts and effort. For each ingredient you decide whether its amount is fixed, may move between two limits, or scales with another one. Filter by effort or by what a meal is high in. Save as meal in Today turns logged food into a meal. Your assistant can suggest and log meals as well.",
      ],
      [
        "Settings",
        "Your widget devices at a glance",
        "Under iOS Widgets, every widget on a device now takes one line with its name and whether it uses the stable or the development version. Copy ID, switching the version and Remove are behind the three dots. A widget that waits for your approval stands first with its button. Disconnect is at the end of the device.",
      ],
      [
        "App",
        "Times follow your account time zone",
        "Sync times, notices and manual activity times now use the time zone of your account, also when your device is set to another one. This also applies to goals and training programs for accounts outside Vienna. A start or end that is skipped by the clock change is refused.",
      ],
      [
        "App",
        "Search ignores accents",
        'Search in Sessions, Places and the changelog finds words with or without accents, so "ubungen" finds "Übungen". In Files, short messages now look the same as in the rest of the app.',
      ],
      [
        "Nutrition",
        "The amount scale uses the width on a computer",
        "On wide cards the ticks of the amount scale stand further apart, so the scale fills more of the card and is easier to hit with a mouse. On a phone it stays as it was.",
      ],
      [
        "Nutrition",
        "Own nutrient values for a food",
        "A food can have its own vitamin and mineral values, for example from the label of a fortified product or supplement. Your assistant sets them per 100 g or ml with a source. They are used instead of the BLS value for past and new entries, also for foods without components. Open the food in Foods to see both values side by side and to return to BLS.",
      ],
      [
        "Training",
        "An exercise starts with its chart",
        "The chart now follows the exercise filters directly. Below it you see how the latest workout of that exercise compares with the time before, also when it went down. Recent top sets is gone from there: the exercises that improved in your latest workout are listed under Performance in Training, and each one opens its chart. Links to an exercise now open that exercise instead of always the same one.",
      ],
      [
        "App",
        "Date and time fields line up on iPhone",
        "The value in a date or time field is meant to sit in the middle of the field again. Dates in Training are written like everywhere else.",
      ],
    ],
  },
  {
    from: "2026-12-30",
    to: "2026-12-30",
    changes: [
      [
        "Nutrition",
        "See what a food is made of",
        "Open a food in Foods to see its components: the BLS name and code, the grams per 100 g or ml, and whether they were estimated or verified. The vitamins, minerals and fatty acids under Nutrients come from these. You also see when a food is not counted yet, when its unit changed, and when the components do not match its calories or macros.",
      ],
      [
        "Body",
        "Weight starts with your average and trend",
        "The Weight page leads with your 7-day average, the change per week and the trend. All three are the same as on the Weight card on Home; there is no second rate any more. What is left to your goal, the expected date and the deadline stand together below the chart. A projection is dashed and starts at a line marked Today. The plus at the top takes you straight to the input.",
      ],
      [
        "Nutrition",
        "A compact list of your foods",
        "Every row under Foods now shows calories, protein, carbs and fat per 100 g or ml. Search and filters take less room. Tap a row to open the food on top of the list; when you close it, you are where you were.",
      ],
      [
        "Goals",
        "Goals show the same progress as Home",
        "The Goals page now leads with your progress since the start, like Home, instead of how close your current value is to the target. A mark on the same bar shows where you would be today on a straight line to the deadline. What is left is given in kilograms or repetitions. A goal without a starting point says so instead of showing a percentage. The share of the target is still in the details of each goal.",
      ],
      [
        "Activity",
        "Training starts with your next workout",
        "The next workout and its exercises lead the Training page. The other days of your program, your recent strength gains, how closely you followed the plan, and Gym occupancy stand below it as cards. Tap a day for its exercises and targets. Your steps on the Sessions page now have a card as well.",
      ],
      [
        "Workspace",
        "Less to scroll in measurements, history and analytics",
        "Under Body, Measurements, each value appears once, and what you have not measured yet is one line. In the nutrition history, days without entries take one short line. In Analytics, results come right after the settings, with your saved queries below.",
      ],
      [
        "Nutrition",
        "See your vitamins and minerals",
        "The new Nutrients tab shows what you get on an average complete day over 7, 30 or 90 days, compared with the values of DGE/ÖGE, EFSA or NASEM for your age and sex. What is low or close to an upper limit comes first, with the foods behind it. Tap a nutrient for the last five weeks, its biggest sources and where the target comes from. For vitamin D and omega-3 you can try out what more fish or eggs would change. Enter your date of birth and sex in Settings under Account, and choose the source under Tracking preferences. Without date of birth and sex you see the amounts without a rating. A connected assistant gets the same ratings, but not your date of birth.",
      ],
      [
        "Nutrition",
        "Vitamins and minerals through an assistant",
        "Connected assistants can now link each of your foods once to the German BLS food database, with several ingredients for a dish. From then on they can read vitamins, minerals, fiber and omega-3 for any period, including food you logged earlier, with the biggest sources and the foods that still need a link. You see how much of your calories the numbers cover and how much rests on estimates. Unknown values stay unknown and do not count as zero. Your calories, macros and entries do not change.",
      ],
      [
        "Nutrition",
        "Food you add today gets the current time",
        "Every food you add for today is saved with the time you added it, from Nutrition, Home and the search. Under Quick add, tap Eaten now to choose another time. Food you add to an earlier day has no time unless you set one, and earlier entries do not change.",
      ],
      [
        "Nutrition",
        "The same daily intake on Home and Nutrition",
        "The top of the Nutrition page now looks like the Nutrition card on Home: the calories you have left come first, then what you ate, your goal and the macros. Today is no longer marked as incomplete, because the day is still running.",
      ],
      [
        "Nutrition",
        "Quick add with the amount scale",
        "Every food shows the amount you usually log. The plus logs exactly that with one tap, and Undo is available for ten seconds. Tap the name to open the food in place, then slide the scale or type another amount, count pieces, and set the time or mark it as estimated. Time and estimate now belong to the food you are adding, not to all foods after it.",
      ],
      [
        "Home",
        "Shorter cards that say more",
        "Every card has a one-line header with its button at the top right. Nutrition starts with the calories you have left. Next workout lists all exercises, Plan adherence names what you skipped or swapped, and Goals show your progress since the start instead of how close the number is. Movement shows the last seven days as bars, Strength the change over the whole chart, and Current place your day so far.",
      ],
      [
        "Home",
        "One Weight card",
        "Weight velocity is now part of Weight: your 7-day average, the change per week, the distance to your goal and the last five weeks. If you had both cards, Weight takes the full width.",
      ],
      [
        "Home",
        "One number for the gym",
        "The Gym card shows how many people are there, corrected by your own headcounts, and the bars of the day use the same scale. Until you have counted once, it shows the occupancy your gym reports. Empty hours at night are left out.",
      ],
      [
        "Home",
        "Cards with little data",
        "Weight shows your last weight when the week has too few entries for an average. Screen time no longer compares a day that is still running with whole days, and Nutrition no longer calls today's food log partial.",
      ],
      [
        "Home",
        "Quick add shows what you eat most",
        "The card lists the foods you logged most in the last 30 days. Favorites fill places that are left. Tap a food, then slide a scale to the amount or type it. The amounts you log most often are marked on the scale. You see the calories, macros and share of your daily goal before you log. In the widget settings you choose how many foods are shown, or set up a fixed list of up to twelve in your own order. Undo is available for ten seconds, and unusually large amounts show a warning.",
      ],
      [
        "Home",
        "No empty Insight card",
        "Insight only counts as available when an association could be ranked. Before, the card could appear without a value and with 0 paired observations.",
      ],
    ],
  },
  {
    from: "2026-12-29",
    to: "2026-12-29",
    changes: [
      [
        "Files",
        "Upload files from an assistant",
        "Connected assistants can now add files of up to 10 MB to your Files. They stay private, and location data is removed from photos and videos. Reconnect and allow the new upload permission to use it.",
      ],
      [
        "Pages",
        "Use images from Files",
        "Pick an image that is already in Files for the top of a page or for its image blocks. Connected assistants can do the same. The page keeps its own copy, so the file can stay private or be deleted.",
      ],
      [
        "Body",
        "Log your weight from the search",
        "Type weight 77.65kg, gewicht 77,65 or only 77.65 kg into the search. You see the change since your last entry before you save it, a value more than 3 kg away needs an extra confirmation, and you can undo it for ten seconds.",
      ],
      [
        "Nutrition",
        "Log a food from the search",
        "The search now finds your foods as well, and the ones you eat most often are there before you type. Pick a food, tap one of your usual amounts or enter your own, check the calories and log it. You can enter pieces or grams. If the weight of a piece is missing, you are asked for it once. Undo is available for ten seconds, and unusually large amounts need an extra confirmation. A food you do not have yet opens the form with its name filled in.",
      ],
      [
        "App",
        "Search pages and days",
        "Press Ctrl or ⌘ + K, or tap the search button above the tab bar, to jump to any page or section. German and English words both work, and a date such as 21.12 or yesterday opens that day in Nutrition, Activity or Places. An empty search shows the pages you visited last, which are remembered only on this device.",
      ],
      [
        "Places",
        "Rough locations count for something",
        "When your phone only sends a few inaccurate locations, History now shows where you probably were instead of an empty day. If they do not fit a saved place, you still see your last known place. Probable time is marked and stays out of your visits and totals.",
      ],
      [
        "Body",
        "Weights get a time by themselves",
        "A weight or body measurement for today is saved with the current time unless you enter another one. Earlier manual entries made on the day itself now show when you added them. Entries added for a past day stay without a time.",
      ],
      [
        "Timeline",
        "Newest entries first",
        "Timeline now runs from newest to oldest like Places and the other histories, in the day and the week view.",
      ],
      [
        "Training",
        "Single gym readings for assistants",
        "Connected assistants that may read gym occupancy can now get every five-minute reading, not only hourly averages.",
      ],
      [
        "Training",
        "Workouts at the right time",
        "Boostcamp workouts were shown as ending when they had just started. They now begin at that time and end after the recorded duration, including past workouts. The seated row is one exercise again, so its records compare with your earlier sessions.",
      ],
    ],
  },
  {
    from: "2026-12-28",
    to: "2026-12-28",
    changes: [
      [
        "Integrations",
        "A guide for your AI assistants",
        "Write once how assistants should answer and log for you, and every connected assistant can read it. Insert live values such as {{weight.week}} or {{targets}} and they show your current data. An assistant only sees values it has permission to read. Set it up in Settings → Integrations → Assistant guide.",
      ],
      [
        "Places",
        "A clearer History",
        "Each day has its own block with a 24-hour overview, and the newest entry comes first. Places stand out, short trips are the line between them, and nights stay together instead of being cut at midnight. Tap an entry for the route and details.",
      ],
      [
        "Places",
        "Nights by place",
        "Connected assistants and iOS widgets can see how many nights you spent at each place. A night counts for the place where you were for most of the time between midnight and 6:00.",
      ],
      [
        "Places",
        "More honest travel times",
        "When a trip took far longer than its distance explains, the time in between is shown as unclear instead of counting as travel.",
      ],
      [
        "Activity",
        "The plus button works everywhere",
        "Add activity opens its form from Training, Sleep and Home too, not only when Sessions was already on screen.",
      ],
    ],
  },
  {
    from: "2026-12-27",
    to: "2026-12-27",
    changes: [
      [
        "Activity",
        "Sleep times without a wearable",
        "Your iPhone can note when you last close and first open the apps you choose, and when you stop an alarm. In the morning, Home shows the estimated times so you can confirm or correct them and rate the night. Activity → Sleep shows your averages and every night, and Analytics can compare sleep with your other data. Set it up in Settings → Integrations → Sleep.",
      ],
      [
        "Integrations",
        "Sleep in your AI assistant",
        "Connected assistants with activity access can read your bedtimes, wake-up times and unconfirmed estimates. Reconnect and allow the new sleep permission to confirm or correct nights from a chat.",
      ],
      [
        "Nutrition",
        "Correct what you logged",
        "Open an entry to change its food, amount, day or the time you ate it, and mark amounts as estimated until you confirm them. Foods with a piece weight can be logged in pieces. History compares each day with the target that applied then.",
      ],
      [
        "Home",
        "Compact activity suggestions",
        "Suggested activities from your places fit in one card. Confirm them one by one or all at once.",
      ],
      [
        "Timeline",
        "Sleep and weight in your day",
        "Timeline shows your nights and weight measurements next to places, food and activities.",
      ],
      [
        "Activity",
        "Sessions by week",
        "Sessions are grouped by week with their number and total time. Activities you add yourself can have a title.",
      ],
      [
        "Settings",
        "Rules and reminders in plain sentences",
        "Activity rules, app categories and Journal reminders read as sentences, and you can pause, edit or rename them from the menu of each row. Weight, Measurements and Journal use the same menus for editing and deleting.",
      ],
      [
        "Goals",
        "Choose where a goal starts",
        "Use your recorded results as the starting point or enter your own. A goal also shows its earlier versions.",
      ],
      [
        "Body",
        "Notes on weight measurements",
        "Add a short note when you log or edit a weight, such as after a long run.",
      ],
      [
        "Places",
        "Rename and delete categories",
        "Categories you added can be renamed or deleted. Places in a deleted category move to Other.",
      ],
      [
        "Files",
        "Order files in a collection",
        "Choose Reorder to change the order in which a collection shows its files.",
      ],
      [
        "Files",
        "Uploads no longer wait for each other",
        "A slow upload no longer holds up the rest of the workspace, and other files can finish while a long video is being converted.",
      ],
      [
        "Files",
        "Clearer results when managing files",
        "Files now tells you when a change to a file, collection or short link fails, and confirms finished uploads. Custom short link slugs are checked before you create the link.",
      ],
      [
        "Settings",
        "More time zones",
        "Choose any time zone the calendar supports, including Asia/Kolkata, even when your browser reports it under an older name.",
      ],
      [
        "Integrations",
        "Private notes in Notion commands",
        "Results in the Notion Command Inbox leave out private notes for every command except logging food, which repeats the notes you just sent.",
      ],
      [
        "Phone layout",
        "Easier to read and tap on phones",
        "Long food names, headings and settings fit narrow screens, small links have larger tap areas, and iPhones no longer zoom in when you tap a field. Food and measurement lists scroll with the page.",
      ],
      [
        "Activity",
        "Newest weeks first in view",
        "The steps chart opens at the most recent weeks and labels each bar with its date. Gym history shows the quietest hours as a time range.",
      ],
      [
        "Workspace",
        "Clearer messages when data cannot load",
        "Nutrition, Journal and Files say when something could not be loaded and offer a retry, instead of showing default targets or an empty page.",
      ],
      [
        "Workspace",
        "Consistent durations and colors",
        "Durations read the same everywhere, such as 1h 38m. Red accents in the light theme have more contrast, and each Digital Activity category has its own color.",
      ],
      [
        "Analytics",
        "Plainer analysis settings",
        "Analysis fields have more room and simpler names, such as Summarize as, Rolling window and Shift back.",
      ],
      [
        "Settings",
        "Confirmation before signing out everywhere",
        "Signing out on every device now asks first. Places, OwnTracks and Data & privacy settings use the same layout as the other settings pages.",
      ],
      [
        "Workspace",
        "Matching Next workout and Gym Occupancy cards",
        "Both Home cards now share the same header and line up side by side. Next workout shows more exercises when there is room, and tapping the Gym Occupancy title opens its details.",
      ],
    ],
  },
  {
    from: "2026-12-26",
    to: "2026-12-26",
    changes: [
      [
        "Integrations",
        "Room for more Digital Activity rules",
        "Save up to 1,000 category rules instead of 100. Connected assistants can page through rules or filter them by category, and get a shorter response after adding rules.",
      ],
      [
        "Integrations",
        "School calendar",
        "Administrators can connect WebUntis and Moodle in Settings → Integrations and subscribe to the full timetable, exams, homework and deadlines from Google Calendar. Give subjects and teachers your own names, and put exams in a separately colored calendar.",
      ],
      [
        "Workspace",
        "Quieter Next workout and Gym Occupancy cards",
        "Next workout no longer repeats its title above the workout name. Choose the gym shown on Home in Settings → Tracking preferences instead of on the card.",
      ],
      [
        "Activity",
        "Ski activity time intervals",
        "See estimated ski-day times in Activity and Timeline, correct them manually, and restore the Skiline estimate without changing the imported duration.",
      ],
      [
        "Workspace",
        "Reliable return to Timeline",
        "Going back to Timeline from a linked source on desktop no longer occasionally jumps to the top of the day.",
      ],
    ],
  },
  {
    from: "2026-12-25",
    to: "2026-12-25",
    changes: [
      [
        "Integrations",
        "Data inventory and leaner MCP responses",
        "Ask a connected assistant how much data each granted source holds and since when. Long nutrition histories omit untracked days, tracker status is shorter, and tools state their date-range limits.",
      ],
    ],
  },
  {
    from: "2026-12-22",
    to: "2026-12-22",
    changes: [
      [
        "Integrations",
        "OpenCode MCP sign-in",
        "Connect OpenCode to dacho.me using its official OAuth client and local browser callback.",
      ],
      [
        "Integrations",
        "Rolling Places widget data",
        "Use a rolling calendar-day range and choose which named Places zones to compare in widget bindings without changing script code.",
      ],
      [
        "Workspace",
        "Compact Next workout on mobile",
        "Scan the workout name, set total, and first two exercises in a shorter Home card. Open Activity for the full plan.",
      ],
    ],
  },
  {
    from: "2026-12-21",
    to: "2026-12-21",
    changes: [
      [
        "Workspace",
        "Review the day in Timeline",
        "Read the day in order, see timed entries within visits, jump by time of day, and open details before following a source link. Returning from a source restores your place in the day.",
      ],
      [
        "Workspace",
        "Consistent mobile spacing and clearer secondary text",
        "Apply compact workspace spacing across the mobile shell and improve dark-mode contrast for supporting text.",
      ],
      [
        "Pages & Files",
        "Keep draft previews in the editor",
        "Links inside a draft preview stay in the preview when clicked.",
      ],
    ],
  },
  {
    from: "2026-12-20",
    to: "2026-12-20",
    changes: [
      [
        "Workspace",
        "Monochrome iOS Home Screen icon",
        "Use a white Radiant sun on black for the Apple touch icon while retaining the existing brand artwork elsewhere.",
      ],
    ],
  },
  {
    from: "2026-12-18",
    to: "2026-12-18",
    changes: [
      [
        "Platform",
        "Local development in one command",
        "Start the frontend, API and local PostgreSQL with npm run dev. Connect providers and Notion in the sample workspace or alongside an authorized account's synced tracker data.",
      ],
      [
        "Workspace",
        "Radiant Homescreen icon",
        "New installations use the cream sun on a charcoal background.",
      ],
      [
        "Integrations",
        "Clearer RENPHO sync status",
        "Pull down on Weight in the installed app to queue a RENPHO sync. An empty history completes successfully, and failed imports show a more specific message.",
      ],
    ],
  },
  {
    from: "2026-12-17",
    to: "2026-12-17",
    changes: [
      [
        "Integrations",
        "Widget loader diagnostics",
        "Distinguish pairing, network, authorization, integrity and script execution failures; keep device credentials when re-pairing is not needed. Fix Scriptable pairing requests rejected with HTTP 415 by assigning JSON headers in one operation.",
      ],
      [
        "Integrations",
        "Pair iOS widgets once",
        "Use one universal Scriptable loader and a short-lived pairing code for each device. Select widgets by parameter, manage data and development grants separately, and switch between code, data, versions and shared styles in a compact Studio.",
      ],
      [
        "Integrations",
        "Widget credential management",
        "Keep all active device credentials visible, limit new credentials to 100 active devices per account, and preserve access to older draft and published versions in Studio.",
      ],
      [
        "Goals",
        "Legible narrow Home cards",
        "Keep the Goals heading and target percentages intact on narrow layouts.",
      ],
      [
        "Integrations",
        "Data-bound iOS widgets",
        "Create widgets without backend deployments by selecting existing permitted tracker read tools, arguments and result fields. Manage shared styles, refresh intervals and device-specific data consent in Widget Studio or MCP. Nutrition, Gym, Training and Weight share the same gateway.",
      ],
      [
        "Integrations",
        "Shared iOS widget styles",
        "Use a common Scriptable stylesheet for widget typography, spacing, progress bars, refresh actions and empty states. Nutrition uses native progress indicators and a cleaner value hierarchy. Align metric units, unify numeric formatting and dates, refine chart and refresh contrast, and attempt standalone PWA navigation from widgets.",
      ],
      [
        "Integrations",
        "Widget Studio",
        "Browse the iOS widget library, create custom widgets, edit JavaScript with line numbers, validate and save immutable drafts, and publish or roll back individual widget versions on opted-in devices. Library creation and version management are also available through scoped MCP tools; stable Nutrition remains bundled.",
      ],
      [
        "Integrations",
        "iOS Nutrition widget",
        "Download a Scriptable widget for daily calories and macros, with revocable read-only device tokens. Small and medium layouts are available for device testing.",
      ],
    ],
  },
  {
    from: "2026-12-16",
    to: "2026-12-16",
    changes: [
      [
        "Platform",
        "Queue production releases during CI",
        "Submit an exact-main deployment request while the push checks are running. The release workflow waits for the checked package and retains commit, migration, and health safeguards.",
      ],
      [
        "Integrations",
        "RENPHO Wi-Fi scale",
        "Connect an explicitly selected owner account to import scale weight and estimated body composition into existing Body records. The candidate uses encrypted session credentials and deduplicated historical imports; live scale verification is pending.",
      ],
      [
        "Workspace",
        "Unified timeline",
        "Review recorded places, computer activity, workouts, sport sessions, food and reflections on a common daily axis, with a compact weekly overview and explicit unknown timestamps. Group computer activity into usage windows, label visits and journeys, and retain actual active time separately from short gaps. Use same-day creation timestamps as explicitly labeled fallbacks for food and journal entries. Hide empty timeline lanes and unavailable summary metrics by default, with an explicit reveal option. On mobile, prioritize the chronological history with compact day controls, two-column summaries and an expandable time-axis overview; keep the desktop axis visible.",
      ],
      [
        "Workspace",
        "Appearance and shared theme controls",
        "Customize theme, accent colors, density, and surfaces. Shared design tokens keep navigation, inputs, charts, and selected states consistent.",
      ],
      [
        "Workspace",
        "Device-specific dashboards",
        "Keep separate Home layouts for different devices on the same account. Configuration tools expose workspace layouts and preserve device-specific drafts.",
      ],
      [
        "Workspace",
        "Task-oriented settings",
        "Group personal settings, tracking preferences, activity rules, data controls, and integrations by purpose. Reuse scoped editors and keep existing settings links working.",
      ],
      [
        "Integrations",
        "One integration hub and configuration tools",
        "Find Boostcamp, Apple Health, Skiline, Notion, location devices, ActivityWatch, upload access, and AI assistants in one place. Scoped MCP tools support configuration and activity rules.",
      ],
      [
        "Nutrition & Body",
        "Overview-first body measurements",
        "Review latest measurements, changes, and configurable overview values before opening a guided or quick session. Select measurements and same-session ratios in a shared progression chart; browse compact session history.",
      ],
      [
        "Nutrition & Body",
        "Compact nutrition history coverage",
        "Integrate recorded-day coverage with daily averages and distinguish excluded days without a redundant coverage panel.",
      ],
      [
        "Goals",
        "Goals own weight targets",
        "Derive weight targets and intent from active goals instead of maintaining separate weight-target settings.",
      ],
      [
        "Activity",
        "Consistent movement averages",
        "Use the seven calendar days before the selected day for Home movement averages and trends, matching Steps. Show coverage only when completed observations are missing.",
      ],
      [
        "Activity",
        "Full-width workout details",
        "Use the available Activity workspace width for workout details, exercise navigation, and set comparisons while retaining the mobile layout.",
      ],
      [
        "Nutrition & Body",
        "Improved branded food search",
        "Use the dedicated Open Food Facts search index for product names, retain direct barcode lookup, and handle provider failures and rate limits separately.",
      ],
      [
        "Workspace",
        "Consistent browser tab titles",
        "Use centrally resolved, branded titles across workspace pages, settings, detail views, and authentication routes; preserve custom public-page SEO titles.",
      ],
    ],
  },
  {
    from: "2026-12-15",
    to: "2026-12-15",
    changes: [
      [
        "Nutrition & Body",
        "Vitals and measurement profiles",
        "Record paired systolic and diastolic blood pressure and optional pulse using the existing measurement workflow. Review paired history and descriptive averages.",
      ],
      [
        "Workspace",
        "More useful digital activity on Home",
        "Show estimated unique active desktop time, recent recorded-day averages, activity after 22:00, and category distribution. Keep data-quality diagnostics in Digital Activity.",
      ],
      [
        "Places",
        "Adaptive current-place timeline",
        "Show recent recorded visits in Home and let compact timelines fit the height of neighboring cards.",
      ],
      [
        "Workspace",
        "Refined Home charts and theme accents",
        "Simplify sparklines, improve visit timelines, align icon colors, and apply shared theme accents consistently.",
      ],
      [
        "Activity",
        "Consistent activity details",
        "Align imported and manually recorded session detail layouts and allow perceived exertion to be recorded for imported sessions.",
      ],
      [
        "Platform",
        "Account-based tracker calendars",
        "Use account time zone settings consistently for local dates across trackers.",
      ],
    ],
  },
  {
    from: "2026-12-13",
    to: "2026-12-14",
    changes: [
      [
        "Workspace",
        "Configurable Home workspace",
        "Choose from a larger module-based widget catalog, including repeatable measurement and strength cards. Refine card composition, typography, responsive sizes, visibility rules, and refresh isolation.",
      ],
      [
        "Activity",
        "Session-first Activity workspace",
        "Prioritize recent physical activity sessions, workouts, and the complete training plan. Make movement statistics, exercise history, gym occupancy, and media available as focused views.",
      ],
      [
        "Activity",
        "Skiline ski history",
        "Connect Skiline as a read-only provider, discover seasons directly from the API, and import ski days and lift history incrementally. Resume interrupted discovery without requiring JSON uploads.",
      ],
      [
        "Activity",
        "Places-based activity suggestions",
        "Configure zones and visit duration rules to suggest physical activities such as table tennis or volleyball. Review suggestions before recording sessions.",
      ],
      [
        "Activity",
        "Gym attendance observations",
        "Record manual headcounts and compare reported occupancy with estimated attendance. Add experimental self-calibration and context-aware Home access.",
      ],
      [
        "Activity",
        "Training plan and next-workout accuracy",
        "Show the complete active plan, normalize provider rep targets and effort, and resolve the next workout from its actual position in the imported plan.",
      ],
      [
        "Nutrition & Body",
        "Standalone food discovery",
        "Search the BLS reference catalog and explicitly look up Open Food Facts without depending on Notion for food discovery. External search availability depends on the provider.",
      ],
      [
        "Nutrition & Body",
        "Refined measurement illustrations",
        "Improve the anatomical diagrams used during guided body measurement sessions.",
      ],
      [
        "Journal",
        "Writing-first contextual timeline",
        "Use responsive writing and timeline columns, preserve contextual references, and improve editor spacing.",
      ],
      [
        "Digital Activity",
        "Estimated activity and category rules",
        "Handle conflicting AFK evidence, label desktop activity as estimated, and manage categorization rules through shared MCP tools.",
      ],
      [
        "Integrations",
        "Notion OAuth and shared provider lifecycle",
        "Support Notion OAuth onboarding and multi-account webhook handling. Consolidate provider connections, persistent sync runs, retry handling, and adapter orchestration.",
      ],
      [
        "Integrations",
        "Expanded context and deployment tools",
        "Expose more Places and Digital Activity context through MCP and provide owner-only release operations. Isolate failed Notion commands and bound retries.",
      ],
      [
        "Platform",
        "Recoverable deployment and documentation",
        "Rehearse PostgreSQL recovery and maintenance-only migrations, improve health checks and rollout safeguards, and reorganize architecture and integration documentation.",
      ],
    ],
  },
  {
    from: "2026-12-12",
    to: "2026-12-12",
    changes: [
      [
        "Activity",
        "Version-aware workout history",
        "Activity and MCP associate sessions with the relevant Boostcamp program version. Earlier sessions use the first matching imported version as an approximate baseline. Workout details have an exercise pager, set comparisons, plan adherence, Journal links, and recordings.",
      ],
      [
        "Activity",
        "Boostcamp program import",
        "Import the active multi-week plan and show the current week's workouts and targets. Save a major version for a different program and a minor version for a changed prescription. Keep the last successful import on failure. Fixed and ranged effort targets, plans without workout IDs, and accounts without recorded workouts are supported.",
      ],
      [
        "Places",
        "Journeys and geographic context",
        "Distinguish observed location evidence from reconstructed journeys, preserve evidence intervals, and consolidate travel segments. Austrian municipality and Vienna district data add context to mobility analysis.",
      ],
      [
        "Nutrition & Body",
        "Illustrated body measurement wizard",
        "Follow step-by-step measurement diagrams, select presets, and review readings before saving through the existing measurement workflow.",
      ],
      [
        "Analytics",
        "Workflow-first analytics",
        "Put the overview and discovery workflow ahead of secondary controls.",
      ],
      [
        "Journal",
        "Writing-first Journal",
        "Give writing the primary space, move history filters into a sheet, and preserve the sheet's navigation history when applying filters. The mobile shell shows the Journal title and contextual navigation.",
      ],
      [
        "Pages & Files",
        "Content-first page editing",
        "Put content and preview ahead of technical configuration. Select content sections and edit blocks in document order, with search configuration available when needed.",
      ],
      [
        "Workspace",
        "Distinct module icons",
        "Use recognizable icons for Analytics, Digital Activity, Journal, Pages, Places, Files, and Administration across the workspace.",
      ],
      [
        "Platform",
        "Boostcamp sync diagnostics",
        "Authenticated, bounded API discovery reports response shapes and validation failures separately from workout and program imports.",
      ],
      [
        "Platform",
        "Isolated browser reload tests",
        "Stabilize mocked reloads and isolate service workers in the frontend smoke tests.",
      ],
    ],
  },
  {
    from: "2026-12-11",
    to: "2026-12-11",
    changes: [
      [
        "Analytics",
        "Cross-tracker analytics explorer",
        "Explore a shared metric catalog, compare trackers over aligned time windows, save query definitions, and drill into discovered associations. Browser and MCP queries use the same bounded provider windows and interval alignment.",
      ],
      [
        "Pages & Files",
        "Structured public pages and private drafts",
        "Use typed layouts and blocks, preview working drafts in private, and publish with revision checks. Page-owned images have visibility checks and a lightbox. The shared MCP and Notion tools support block edits and asset discovery.",
      ],
      [
        "Integrations",
        "Notion overview, permissions, and diagnostics",
        "Manage permitted tools for each inbox, monitor command outcomes, and opt into retention. Failed result writebacks are isolated so other commands can continue.",
      ],
      [
        "Nutrition & Body",
        "Historical nutrition snapshots",
        "Refresh a historical nutrition snapshot explicitly when you need updated values.",
      ],
      [
        "Places",
        "Visit reconstruction from Shortcut fixes",
        "Repeated fixes inside a saved zone can establish a visit even when the Shortcut reports are sparse.",
      ],
      [
        "Activity",
        "Estimated gym headcount",
        "Choose whether occupancy displays as a percentage or an estimated number of people using a configured capacity.",
      ],
      [
        "Platform",
        "Automatic production database migrations",
        "Validate the live PostgreSQL target and apply pending migrations before switching releases. Keep retired Notion projection tables available for rollback and verify migration sequencing, retention queries, and historical fixtures.",
      ],
    ],
  },
  {
    from: "2026-12-10",
    to: "2026-12-10",
    changes: [
      [
        "Journal",
        "Contextual journal and reminders",
        "Write reflections with workout, nutrition, and calendar references. Use reusable journal metrics, contextual prompts, durable reminders, and shared MCP tools. Rule edits and expired prompts are handled consistently.",
      ],
      [
        "Digital Activity",
        "Private ActivityWatch tracking",
        "Opt in to account-scoped activity ingestion and interval analytics. Review coverage, edit categories inline, and manage device credentials and historical inclusion. Device controls and retention keep data scoped to the connected account.",
      ],
      [
        "Digital Activity",
        "Windows client setup from the app",
        "Install a versioned Windows client, pair it with the workspace, see background task and pairing status, and recover queued events after interruptions. Releases include checksums and installation checks.",
      ],
      [
        "Digital Activity",
        "Timeline and settings",
        "Align Overview, History, and Settings with the Places layout. Improve timeline categories, date ranges, pairing navigation, and accessibility.",
      ],
      [
        "Integrations",
        "Shared MCP tools in the Notion inbox",
        "Use the same typed tracker commands from native MCP and Notion. The inbox replaces the earlier tracker projections and offers in-app setup and a generated assistant guide.",
      ],
      [
        "Integrations",
        "Notion command receipts and signed wakeups",
        "Record saved nutrition entries and day balances in replayable receipts. Signed page events wake up commands directly, with durable polling as a fallback and independent processing from projection work.",
      ],
      [
        "Integrations",
        "Daily tracker commands and account permissions",
        "Create foods and book them atomically through the inbox. Expand tracker corrections and milestone operations, align validation across transports, and expose connected-app permissions in Settings.",
      ],
      [
        "Nutrition & Body",
        "Quantity-adjusted Quick Add",
        "Preview calories and macros for the quantity you enter before logging a food.",
      ],
      [
        "Workspace",
        "Simpler Home and connection settings",
        "Remove the redundant Home quick-actions card. Rework integration settings and OAuth connection management around the account's active connections.",
      ],
      [
        "Platform",
        "PostgreSQL recovery and isolation checks",
        "Verify access, receipt replay, migration ordering, concurrent replay, and isolated recovery. Document follow-up work for recurring off-host backups.",
      ],
    ],
  },
  {
    from: "2026-12-09",
    to: "2026-12-09",
    changes: [
      [
        "Platform",
        "PostgreSQL cutover",
        "Move the live tracker and account runtime to PostgreSQL, preserve Boostcamp set identities and import history, and remove the SQLite runtime dependency. Verify the migration and refresh the architecture and recovery documentation.",
      ],
      [
        "Workspace",
        "Interactive charts and a simpler Home layout",
        "Inspect individual chart points across dashboards, keep goal charts accessible, center shared toolbars, and separate Home goals, trends, and actions.",
      ],
      [
        "Activity",
        "Recorded gym forecast evaluation",
        "Keep occupancy history and forecast performance separate. Archive forecasts for comparison with observed occupancy and export historical data as JSON.",
      ],
      [
        "Goals",
        "Best recorded strength performance",
        "Calculate strength goal progress from the best relevant recorded result.",
      ],
    ],
  },
  {
    from: "2026-12-07",
    to: "2026-12-08",
    changes: [
      [
        "Places",
        "Private location tracking",
        "Connect OwnTracks devices, manage saved zones and geofences, and view visits and mobility. Add address autocomplete, optional OpenStreetMap streets, suggested zone icons and colors, and a Social category.",
      ],
      [
        "Places",
        "Visits, sources, and map usability",
        "Link reports from the same physical device, use geofence exits and Shortcut stay evidence, and bound gaps in sparse journeys. Add a cached lifetime visit ranking, improved map zoom, and persistent tile caching.",
      ],
      [
        "Places",
        "A clearer Places workspace",
        "Redesign the four tabs, prioritize analytics and recent visits, and move raw reports to diagnostics. Improve mobile layout, accessibility, and device settings.",
      ],
      [
        "Pages & Files",
        "Shareable lift recordings and PR cards",
        "Use revocable recording links with optional performance statistics and thumbnails when choosing media from Files. Uploads can continue after closing the editor and recover after interrupted responses.",
      ],
      [
        "Workspace",
        "Shared date controls and simpler navigation",
        "Unify date, range, period, and time controls. Group the More menu, align the desktop Settings entry, and refine mobile navigation and restored views.",
      ],
      [
        "Nutrition & Body",
        "Measurements label",
        "Rename the Body workspace tab to Measurements.",
      ],
      [
        "Activity",
        "Gym occupancy history",
        "Add gym occupancy history and forecast accuracy to Activity.",
      ],
      [
        "Platform",
        "Faster, more reliable release checks",
        "Parallelize browser validation, overlap build preparation, improve dependency caching and CI logging, and skip automatic builds for documentation-only changes. Record the PostgreSQL migration, Journal, iOS widget, and technical-debt plans.",
      ],
    ],
  },
  {
    from: "2026-12-05",
    to: "2026-12-06",
    changes: [
      [
        "Workspace",
        "Customizable Home",
        "Edit cards directly on Home, resize them to fit the available space, and keep macros and paired cards readable on mobile and desktop. The installed app supports pull-to-refresh and restores tracker preferences across restarts.",
      ],
      [
        "Pages & Files",
        "Fitness media in Files",
        "Manage private progress photos and exercise recordings in the Files library. Compare progress photos and attach a recording to a workout or set.",
      ],
      [
        "Activity",
        "Gym forecasts and suggested times",
        "Use recent and live occupancy observations and account for preferred training times and bedtime when suggesting a gym visit.",
      ],
      [
        "Integrations",
        "MCP reporting and booking recovery",
        "Improve tracker reports, workout review, and recovery after an interrupted booking request.",
      ],
    ],
  },
  {
    from: "2026-12-03",
    to: "2026-12-04",
    changes: [
      [
        "Integrations",
        "Expanded MCP connector",
        "Add scoped Nutrition and tracker access, Library content and PDF extraction, and improved workout and reporting tools. Move MCP to the app host and improve OAuth handoff for ChatGPT and Claude.",
      ],
      [
        "Activity",
        "Gym occupancy on Home",
        "Set up GYMPOD studios from the directory in administration, view occupancy from Home and Activity, and manage preferred training times in Settings.",
      ],
      [
        "Activity",
        "Weekly Activity charts and reliable set imports",
        "Add a weekly Activity chart, improve exercise filters and chart layout, and reconcile sets added after the initial Boostcamp import, including repeated provider set IDs.",
      ],
      [
        "Nutrition & Body",
        "Shared intake and denser logging controls",
        "Share the intake design between Home and Nutrition, include logged days by default, compact Quick Add, and unlink deleted entries from the old Notion daily logs.",
      ],
      [
        "Workspace",
        "Mobile layout and feedback",
        "Improve sticky toolbars, the tab dock, date inputs, exercise filters, the Home weight summary, and refresh feedback.",
      ],
      [
        "Platform",
        "Browser release coverage",
        "Stabilize promotion checks and add coverage for shared intake, GYMPOD administration, mobile dates, and late workout sets.",
      ],
    ],
  },
  {
    from: "2026-12-01",
    to: "2026-12-02",
    changes: [
      [
        "Workspace",
        "Weekly health summary and Home shortcuts",
        "Review weekly health and workout activity together. Use Home actions to log entries, trigger workout sync, or open a contextual analysis prompt. Simplify the layout, labels, units, and mobile action spacing.",
      ],
      [
        "Workspace",
        "Centralized Settings and Activity navigation",
        "Group tracker settings, align sidebar and detail layouts, and standardize date toolbars. Improve mobile QR and account navigation.",
      ],
      [
        "Goals",
        "Body and training goals",
        "Add centralized Notion-backed goals and milestones. Keep the Home summary and retained Goals views current when tracker data or settings change, and sort goals by progress.",
      ],
      [
        "Nutrition & Body",
        "Today as the daily intake default",
        "Open daily intake on today's date, with more consistent handling of dates across trackers.",
      ],
      [
        "Pages & Files",
        "Public pages and account administration",
        "Improve public profile and page SEO, initial HTML loading, and the admin user directory with profile pictures and focused management dialogs. Resolve legacy upload settings before opening Files.",
      ],
      [
        "Platform",
        "Workspace and deployment reliability",
        "Clarify routing, refresh, goal-sync, and Files responsibilities. Improve Nginx reload checks, browser navigation fixtures, build diagnostics, and mobile layout coverage.",
      ],
    ],
  },
  {
    from: "2026-11-29",
    to: "2026-11-30",
    changes: [
      [
        "Workspace",
        "Separate app and public website",
        "Move the signed-in workspace to app.dacho.me. Add a daily Home dashboard, persistent light mode, mobile navigation that restores views and scroll, loading skeletons, and refreshed icons.",
      ],
      [
        "Activity",
        "Apple Health step imports and workout durations",
        "Set up a signed Apple Shortcut from Home, show hourly and historical steps, and support year-long backfills while ignoring future buckets. Display recorded Boostcamp workout duration in Training and the existing integration.",
      ],
      [
        "Activity",
        "Recent workout improvements",
        "Highlight and browse ranked set improvements from the latest workout and improve spacing and tabs on smaller screens.",
      ],
      [
        "Pages & Files",
        "Library navigation and public profiles",
        "Move Library navigation into the workspace, align standalone sharing and connection pages, improve copy-link behavior, and preserve uploaded images on custom profiles.",
      ],
      [
        "Integrations",
        "Shared Notion setup and assistant reference",
        "Centralize the Notion integration and publish a reference for analysis assistants. Align tracker exports and refresh data when switching tabs.",
      ],
      [
        "Platform",
        "Repository and checked releases",
        "Import the VPS source into Git, introduce checked release packages and rollback, and parallelize validation. Improve worker installation, SSH bootstrap, service-worker cache handling, and reuse of verified release attempts. Retire Atlas while retaining its archived data.",
      ],
    ],
  },
];
