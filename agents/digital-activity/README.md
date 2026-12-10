# Digital Activity Windows client

1. Start [ActivityWatch](https://activitywatch.net/) and confirm its window and AFK watchers are active. Keep its local API on loopback.
2. Open **More → Digital Activity** on the Windows computer and select **Download Client for this Device**. Run `DachoActivitySetup.exe`.
3. Select the local sources, review the sanitized preview and choose **Continue to browser**. Compare the short code in the browser with the code in the installer, name the computer and approve. Use a separate name on each computer.

The installer registers autostart for the enrolling Windows account. Open `%LOCALAPPDATA%\dacho-me\digital-activity\DachoActivity.exe` to pause, resume, sync, replace a rotated credential or remove autostart. Revoke a device separately in dacho.me. Removing autostart leaves existing local and remote data intact.

The device secret is generated on the computer and protected with user-scoped Windows DPAPI. The browser handles a one-time approval valid for 10 minutes. Uploads contain app basenames, AFK state and eligible public browser hostnames when enabled. The browser watcher must explicitly establish non-incognito status. ActivityWatch’s local store may retain titles and full URLs. Pausing the bridge leaves ActivityWatch collection running and lets a request already in flight finish.

The Windows workflow bundles the setup, verifies execution and Scheduled Task registration, checks the executable SHA-256, and automatically publishes a versioned GitHub Release from successful main builds. The authenticated Digital Activity download route redirects to the highest published complete Windows build. No installer needs to be copied to the VPS.

Run bridge tests from the repository root with `python -m unittest discover -s agents/digital-activity -v`.

## Desktop client 1.2

The redesigned dark Windows client has four setup steps, a sanitized review, explicit pairing status and a local dashboard showing last acknowledged sync, queue length and pause state. Windows task actions and credential rotation are grouped under Settings. Network operations run outside the GUI event loop. Pairing errors show a safe HTTP status or local error category instead of server bodies or secrets. Download the new executable and open Settings → Install this version to replace an already installed copy without resetting revisions or credentials; use Retry autostart if the task needs repair. The installer will also update an existing copy when completing pending enrollment. The Windows workflow renders synthetic wizard screens and checks task registration; physical layout and live pairing remain separate acceptance checks.

### Publishing and startup troubleshooting

The web download redirects to the newest complete stable Windows release tagged `digital-activity-v<version>-build.<run number>`. Releases are drafted until both verified assets are uploaded; failed builds do not change distribution. Previous versions remain available in GitHub Releases. The server caches successful release discovery for 60 seconds and returns 503 if GitHub is unavailable after the cache expires. The public executable requires no GitHub login; the dacho.me endpoint still requires account access. Deploy the changed backend once to retire the static VPS download path. The old file may be retained temporarily for application rollback. The client header shows its runtime version. Starting the executable elevated is neither required nor recommended. Version 1.2.1 preserves the existing directory owner and avoids rewriting an already private DACL. Startup errors identify the failing stage. If an earlier elevated installation left a directory owned by another identity, inspect its ACL with Windows tools before repairing it; never delete existing credentials or revision state to repair permissions. The Windows CI exercises storage protection twice on a fresh isolated directory, but is not a physical standard-user pilot.

### Pairing HTTP 403 diagnostics

The HTTPS application vhost now has an explicit Digital Activity proxy with a server-derived forwarded scheme. Apply the Nginx config separately from application releases using `sudo bash infra/apply-site-config.sh --app-only`. Do not bypass Cloudflare origin checks or browser authorization. To isolate a rejection, send an intentionally invalid JSON object (no pairing request is created):

```sh
curl -isS -H 'Content-Type: application/json' --data '{}' https://app.dacho.me/api/digital-activity/pairing/start
curl -isS --noproxy '*' --resolve app.dacho.me:443:127.0.0.1 -H 'Content-Type: application/json' --data '{}' https://app.dacho.me/api/digital-activity/pairing/start
```
Both should return HTTP 400. If public access returns 403 but the local HTTPS test returns 400, inspect Cloudflare security events for the matching Ray ID and request path. If both return 403, inspect the active Nginx configuration and backend release. The backend returns `https_required` for explicitly rejected transport. A normal backend deployment does not apply the Nginx config. No change to device credentials or pairing consent is necessary for these tests.
