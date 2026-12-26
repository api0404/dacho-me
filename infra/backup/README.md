# dacho.me backups

Every night at 03:15 (Vienna) the server writes an encrypted [restic](https://restic.net) backup to `/srv/dacho-backup/repo`. Each backup computer copies new backups from there while it is online. The site stays up.

- **Included:** the PostgreSQL database and roles, `/var/lib/dacho-me` (except its cache), and the dacho.me settings, services and nginx sites. Other apps on the server are not included.
- **Kept:** 14 daily, 8 weekly and 12 monthly backups, on the server and on each computer.
- **Access:** computers sign in as `dacho-backup`, which can only read the repository and write a small status file. The server has no access to the computers.
- **Alerts:** an email goes to `ADMIN_EMAIL` when a backup or restore test fails, or when no computer has a backup from the last 3 days. Nothing can be sent while the server itself is down.
- **Restore test:** on the 2nd of each month the newest server backup is restored into a temporary database and compared with its recorded row counts, checksum and files.

The recovery password is in `/etc/dacho-me-backup/password`. Keep a copy in a password manager: without it no backup can be opened.

## Set up

Server, also for updates: `sudo bash infra/backup/install.sh`

Windows 11 computer, in PowerShell, as a user who can already `ssh` to the server:

```powershell
scp -r USER@SERVER:/usr/local/share/dacho-backup $env:TEMP; powershell -ExecutionPolicy Bypass -File $env:TEMP\dacho-backup\setup.ps1 -Server SERVER -User USER
```

Backups go to `%USERPROFILE%\dacho-backup`. The program, its log (`sync.log`) and its key are in `%LOCALAPPDATA%\dacho-backup`.

To remove a computer, delete its line from `/etc/dacho-me-backup/authorized_keys` and its file from `/srv/dacho-backup/status`, then delete the scheduled task `dacho.me backup` and both folders on the computer.

## Check

`sudo dacho-backup status` lists the backups and what each computer has. `sudo systemctl start dacho-backup-verify.service` runs the restore test now.

## Restore

On a backup computer, restic asks for the recovery password:

```powershell
& $env:LOCALAPPDATA\dacho-backup\restic.exe -r $env:USERPROFILE\dacho-backup snapshots
& $env:LOCALAPPDATA\dacho-backup\restic.exe -r $env:USERPROFILE\dacho-backup restore latest --target C:\dacho-restore
```

On the server, use `sudo restic -r /srv/dacho-backup/repo --password-file /etc/dacho-me-backup/password` instead. Always restore into a new folder first.

The result holds `var/lib/dacho-me` (files), `etc` (settings), and in `var/lib/dacho-me-backup/staging`:

- `manifest.json`: release commit, PostgreSQL version, row counts and checksum
- `roles.sql`: database roles, for a new server
- `database/dacho_me.dump`: load with `pg_restore --exit-on-error --dbname NEW_DATABASE`

For a new server, install PostgreSQL 16 on port 5434, load `roles.sql`, create the database and load the dump, put back the files (owner `dacho`) and settings, then deploy the release named in the manifest. A complete rebuild on a new server has not been rehearsed.
