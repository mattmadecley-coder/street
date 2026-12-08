# Database backups: how they work and how to restore one

## What runs
- Every night (`.github/workflows/db-backup.yml`, about 4:15 AM Eastern) GitHub connects to the VPS and runs `scripts/db-backup.sh`.
- The script dumps the `public` schema with `pg_dump`, **encrypts it on the VPS** with the public certificate at `/root/backup-keys/street-backup.crt`, and keeps the newest 14 as `/root/backups/street-auto-*.dump.enc`.
- GitHub copies the encrypted file into the workflow's artifacts for 35 days (`street-db-backup-enc-<run id>`).
- If anything fails, an email goes to the alert address. The alert step itself fails loudly if the alert secrets are missing.

## Who can read a backup
Nobody who only has the file. The **private key lives only on Matthew's PC** (`Documents\street-backup-key\street-backup-private-KEEP-SAFE.pem`) and in his password manager. It is not in GitHub and not on the VPS. If it is lost, existing encrypted backups cannot be opened, so keep two copies.

## Restore (Windows PC or any machine with OpenSSL)
1. Download the `.dump.enc` file (from the server's `/root/backups` or from the workflow artifact).
2. Decrypt. **Keep `-binary` on Windows**, otherwise the file is silently corrupted and `pg_restore` crashes:

```
openssl cms -decrypt -binary -inform DER -in street-auto-XXXX.dump.enc -inkey street-backup-private-KEEP-SAFE.pem -recip street-backup-public.crt -out street.dump
```

3. Check it: `pg_restore --list street.dump` should print a few hundred lines.
4. Restore into a scratch database first: `pg_restore -d <scratch db> --no-owner --no-privileges street.dump`. The error `schema "public" already exists` is harmless.
5. Delete the decrypted `street.dump` when finished; it is not encrypted.

## Proof it works
2026-12-08: a fresh encrypted backup was decrypted, restored into a throwaway database container on the VPS, and the row counts matched the live database (53 tables, 21,460 products, 99 brands, 1 admin user).

## Rotating the key
Make a new certificate and key pair, copy the new `.crt` to `/root/backup-keys/street-backup.crt` on the VPS, and keep the old private key for as long as old backups are needed.
