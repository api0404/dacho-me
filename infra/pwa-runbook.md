# Mobile app and PWA

The mobile shell is part of the existing Vue application. `/` remains the public
profile. `/home` is the authenticated daily overview; `/more` contains Files,
Account, Pages, Admin, appearance and sign out. The primary mobile tabs are Home,
Nutrition, Weight, Training and More, filtered by the existing module grants.
Home reads existing APIs and uses the existing weight-trend and projection rules.
It never invents step totals, completion state, schedules or target dates.

The audit found existing PageHeader, PageTabs, SectionHeading, InlineNotice,
LoadingSkeleton, theme tokens, native dialogs, scoped Notion APIs and idempotent
booking endpoints. Those remain in use. There was no manifest or service worker.
The existing URL helpers now share navigation events rather than requiring a
second router or duplicate mobile pages. Mobile views are retained in a bounded
Vue KeepAlive cache. Desktop navigation and layout remain intact.

## State and data

Tab URLs, scroll positions, last route and non-sensitive view preferences are
stored locally, per signed-in user where applicable. Storage is optional. Auth
routes are never restored as application tabs. Unknown query parameters and
credential-looking hashes are excluded from saved routes. Browser Back and
Forward use real history entries. Explicit deep links take precedence over
last-route restoration; only the manifest's `launch=app` URL triggers it.

Tracker reads have a bounded 15-second memory cache and concurrent-request
deduplication. Confirmed mutations invalidate the corresponding domain; resume
invalidates record snapshots before the active view quietly revalidates. Existing
content remains visible on refresh failure, with an error notice. Account and
authentication responses are excluded from snapshots. Permission or identity
changes discard cached views and records.

Food additions render precise local totals and a visible pending entry. Failed
requests remove the pending state. The API's booking ID is reused on an explicit
retry, including after reload: only an opaque SHA-256 request hash, random booking
UUID and timestamp are retained for up to 48 hours, never the request payload or
credentials. Weight entry uses the same mechanism. No offline mutation queue or
automatic mutation retry is introduced. Native decimal inputs accept both comma
and dot; display rounding does not modify stored values.

Unconfirmed booking identifiers contain no payload or credentials; they are removed
after the API confirms a save and expire after 48 hours. The browser tests also
cover a reload between an ambiguous response and an explicit retry.

## iOS behavior

The shell uses document scrolling, dynamic viewport units and safe-area insets.
VisualViewport is an enhancement for hiding the tab bar while a keyboard reduces
the visible viewport; the layout never sizes itself from screen.height or fixes
the body to the screen. Form typography remains at least 16px on mobile and pinch
zoom stays enabled. Navigation effects respect reduced motion, with an opaque
fallback for reduced transparency and unsupported backdrop filtering.

AppSheet uses native dialog focus and dismissal, restores its opener, locks
background scrolling and consumes a real history entry. Existing native dialogs
receive the same mobile Back and scroll-lock behavior. Destructive actions keep
their existing confirmation and server checks. JSON exports reuse the existing
page-owned export component through a small availability registry.

The manifest launches `/home?launch=app` in standalone mode. New installations
use the cream-on-charcoal Radiant sun artwork in 192px and 512px PNG sizes.
The separate 180px Apple touch icon (`app-icon-radiant-v2-ios-180.png`) uses pure
white on black to improve compatibility with iOS Home Screen tinting. All sizes
derive from `client/app-icon-radiant-v2.svg`; the iOS variant changes only its
fill and stroke colors and is rasterized to an opaque PNG. The manifest artwork
and brand SVG remain unchanged. The PWA smoke test checks the icon URLs, PNG
sizes and Apple touch icon pixel colors. Physical iPhone tinting remains a
device acceptance check. An existing iOS Home Screen installation may retain
the prior artwork until it is re-added. The service worker is versioned from the build. Its registration URL includes the
application chunk and worker-source version to bypass stale CDN script caches. It caches static assets and a clear
offline fallback only, never private HTML, APIs, credentials or uploads. Updates
are offered explicitly and cannot reload the page during a pending tracked save
or file upload. Failed chunk loads offer a reload instead of silently resetting
an edited view.

## Verification and deployment

```sh
npm run check
npm run build
npm --prefix server run test:built
npm --prefix client test
npm --prefix client run test:browser
# With WebKit and its host libraries installed:
PWA_ENGINE=webkit npm --prefix client run test:browser -- pwa-smoke.mjs
PWA_ENGINE=webkit PWA_STANDALONE=false npm --prefix client run test:browser -- pwa-smoke.mjs
```

The PWA test simulates standalone launch and keyboard viewport changes; this is
not a physical-iPhone test. Chromium exercises the real service worker's offline
fallback and private-cache exclusions. WebKit tests use service workers blocked
because mocked API interception is otherwise bypassed by WebKit's worker layer.
Use a physical iPhone to verify installation, status-bar and Dynamic Island
geometry, native keyboard and date picker, landscape safe areas, background
suspension, storage eviction and service-worker update delivery. iOS may suspend
network work in the background; the existing resumable upload protocol remains
the recovery mechanism.

This change also updates `infra/nginx/dacho.me.conf` with authenticated Home and
More routes. Install that reviewed configuration and validate/reload nginx when
deploying; the existing GitHub release promoter only switches application files
and does not install nginx configuration. No production configuration is changed
by a local build or the browser tests.

References: [WebKit Safari 26](https://webkit.org/blog/17333/webkit-features-in-safari-26-0/),
[Apple web app configuration](https://developer.apple.com/library/archive/documentation/AppleApplications/Reference/SafariWebContent/ConfiguringWebApplications/ConfiguringWebApplications.html),
[WebKit home-screen manifests](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/).

## Public/application host split

`dacho.me` serves public profiles and published pages. `app.dacho.me` uses the same
release, APIs, database and existing shared session cookies. Its root opens Home.
Legacy application page URLs redirect with their query strings intact; OAuth and
API integration URLs remain compatible on the public host. Public pages show an
Open app link and unregister the old public-origin service worker.

After creating the app DNS record (DNS-only during initial certificate setup), run:

```sh
sudo bash /home/niki/apps/dacho-me/infra/setup-app-domain.sh
```

The script obtains a separate certificate, backs up both vhosts, validates and
reloads nginx, installs the renewal reload hook, and restores vhosts on failure.
Cloudflare proxying can then be enabled with Full (strict) TLS. Add the new app
host to the iPhone Home Screen; the old installation belongs to a different origin.
