# Digital Activity Windows bridge

This is an opt-in candidate, not an installed agent. Use only a computer and Windows account you own. ActivityWatch's local store is separate and may retain titles and full URLs; the bridge does not upload those fields.

1. Install ActivityWatch and confirm its window and AFK watchers are active. Optional browser extension: disable incognito tracking. Local API must remain loopback-only.
2. Open dacho.me → More → Digital Activity. Create a device and retain its one-time token temporarily. Enable browser hostname uploads only if desired.
3. Build on Windows with Python 3.12: run `./build.ps1` from this directory. The resulting executable is `dist/bridge.exe`. No Python installation is needed on machines running the packaged executable.
4. Run `./install.ps1 -Executable ./dist/bridge.exe` interactively. Select one window and AFK bucket, optionally a browser bucket, configure local app/domain filters, inspect the sanitized preview, choose an initial history range and type UPLOAD. Paste the token into the hidden prompt. The installer restricts the local directory ACL; the token is protected by user-scoped DPAPI.
5. The per-user task runs on login without elevation. Use the installed executable with `status`, `pause`, `resume`, `sync-now` or `purge-pending` (requires pause). No task wake or background remote command channel. A pause does not stop ActivityWatch itself; an already in-flight request may finish.
6. Run `./uninstall.ps1` to remove autostart, optionally `-RemoveLocalState` to remove the local queue. Revoke the device separately. Re-enrollment requires a new server device; do not reset revisions.

Privacy: only sanitized basenames, AFK state and explicitly non-incognito public hostname are eligible. Missing incognito evidence means no browser domain. Browser labels must match the selected foreground executable. Blocklist/allowlist are configured at enrollment; changing policy requires pause, purge and fresh enrollment to avoid old pending data. No arbitrary URLs, paths, titles, query strings, screenshots, clipboard or keyboard content are uploaded. Server-side deletion tombstones prevent future replay; local ActivityWatch history is unaffected.

The overlap probe is a required check against actual installed ActivityWatch before enrollment, and repeats on version changes. It is not proof of all API behaviors. The source/API is not yet validated on the owner's PCs. The bridge re-reads current/recent hours plus bounded catch-up and rolling seven-day reconciliation; it fails closed on missing source identity, malformed input or incomplete query. The server may reject older retained history. Device-time is not productivity. Retry and revision counters persist locally. The bridge sends batches on a roughly five-minute cycle, not a guaranteed schedule; no live data is transmitted before enrollment.

Run tests with `python -m unittest discover -s agents/digital-activity -v` from repository root (or `python -m unittest -v` here). Actual Windows packaging, scheduled task, DPAPI, source reconciliation and two-device pilot remain acceptance gates.
