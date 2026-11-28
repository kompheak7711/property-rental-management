"""Make the cloud server's missing secrets in /etc/prm (deploy/cloud, DL-275).

Run as root by deploy/cloud/server-setup.sh; a file that is already there is kept as it is, so
running it again never changes a password or the key. It prints nothing secret. The same files as
the Mac test app (scripts/local/make-secrets.sh) and the V1 installer, in host folders that
deploy/cloud/compose.yaml mounts read-only:

- /etc/prm/db-passwords: the eight database passwords, 0440 with the group of the database
  container's postgres user (999 in the postgres image), so only root and that user can read
  them (the folder is mounted only into the database container);
- /etc/prm/app-secrets: the four database addresses, owned by the app user 10001 with mode 0400;
- /etc/prm/key/totp_protection_key: the sign-in code protection key, root-owned 0600 in a
  root-only folder. It is never replaced: a new key would lock every account out.

For the timed jobs (DL-285):

- /etc/prm/restore-test-db-passwords: eight other passwords for the restore test's throwaway
  database server, so the jobs never hold a password of the live database's administrator;
- /etc/prm/jobs-secrets: the read-only backup login's address, the backup key and the throwaway
  server's address, owned by the app user 10001 with mode 0400 (the folder is mounted only into
  the jobs container). The backup key is never replaced: the copies made with it open only with
  it. jobs-setup.sh adds the Spaces key and the alert bot there.
"""

import base64
import os
import secrets
import sys
from urllib.parse import quote

BASE = "/etc/prm"
PASSWORDS = os.path.join(BASE, "db-passwords")
ADDRESSES = os.path.join(BASE, "app-secrets")
KEY_FOLDER = os.path.join(BASE, "key")
KEY_FILE = os.path.join(KEY_FOLDER, "totp_protection_key")
RESTORE_PASSWORDS = os.path.join(BASE, "restore-test-db-passwords")
JOBS = os.path.join(BASE, "jobs-secrets")
BACKUP_KEY_FILE = os.path.join(JOBS, "prm_production_backup_encryption_key")
APP_UID = APP_GID = 10001
POSTGRES_GID = 999
NAMES = (
    "admin",
    "migration",
    "runtime",
    "financial",
    "backup",
    "restore",
    "human_admin",
    "bootstrap",
)
ADDRESS_FILES = {
    "migration_database_url": ("prm_migrator", "migration"),
    "runtime_database_url": ("prm_runtime", "runtime"),
    "financial_database_url": ("prm_financial", "financial"),
    "bootstrap_database_url": ("prm_bootstrap", "bootstrap"),
}


def write_new(path: str, text: str, mode: int) -> None:
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, mode)
    with os.fdopen(descriptor, "w", encoding="utf-8") as target:
        target.write(text + "\n")


def main() -> int:
    if os.geteuid() != 0:
        sys.exit("make-secrets must run as root")
    os.umask(0o077)
    os.makedirs(BASE, exist_ok=True)
    os.chmod(BASE, 0o755)
    for folder, group, mode in (
        (PASSWORDS, POSTGRES_GID, 0o750),
        (ADDRESSES, 0, 0o755),
        (KEY_FOLDER, 0, 0o700),
        (RESTORE_PASSWORDS, POSTGRES_GID, 0o750),
        (JOBS, 0, 0o755),
    ):
        os.makedirs(folder, exist_ok=True)
        os.chown(folder, 0, group)
        os.chmod(folder, mode)

    made = 0
    for folder in (PASSWORDS, RESTORE_PASSWORDS):
        for name in NAMES:
            path = os.path.join(folder, f"postgres_{name}_password")
            if not os.path.exists(path):
                write_new(path, secrets.token_hex(24), 0o440)
                made += 1
            os.chown(path, 0, POSTGRES_GID)
            os.chmod(path, 0o440)

    for file_name, (role, password_name) in ADDRESS_FILES.items():
        path = os.path.join(ADDRESSES, file_name)
        if not os.path.exists(path):
            with open(
                os.path.join(PASSWORDS, f"postgres_{password_name}_password"), encoding="utf-8"
            ) as source:
                password = source.read().strip()
            if not password:
                sys.exit(f"the {password_name} password file is empty")
            write_new(
                path, f"postgresql://{role}:{quote(password, safe='')}@postgres:5432/prm", 0o400
            )
        os.chown(path, APP_UID, APP_GID)
        os.chmod(path, 0o400)

    if not os.path.exists(KEY_FILE):
        write_new(KEY_FILE, secrets.token_hex(32), 0o600)
    os.chown(KEY_FILE, 0, 0)
    os.chmod(KEY_FILE, 0o600)

    # The timed jobs (DL-285): the backup login on the live database, the throwaway server's
    # administrator for the restore test, and the backup key (32 random bytes, base64).
    for file_name, address in (
        (
            "prm_production_backup_database_url",
            ("prm_backup", PASSWORDS, "backup", "postgres", "prm"),
        ),
        (
            "prm_production_restore_test_database_url",
            ("prm_admin", RESTORE_PASSWORDS, "admin", "restore-test-db", "prm_restore_test"),
        ),
    ):
        path = os.path.join(JOBS, file_name)
        if not os.path.exists(path):
            role, folder, password_name, host, database = address
            with open(
                os.path.join(folder, f"postgres_{password_name}_password"), encoding="utf-8"
            ) as source:
                password = source.read().strip()
            if not password:
                sys.exit(f"the {password_name} password file is empty")
            write_new(
                path,
                f"postgresql://{role}:{quote(password, safe='')}@{host}:5432/{database}",
                0o400,
            )
        os.chown(path, APP_UID, APP_GID)
        os.chmod(path, 0o400)
    if not os.path.exists(BACKUP_KEY_FILE):
        write_new(BACKUP_KEY_FILE, base64.b64encode(secrets.token_bytes(32)).decode("ascii"), 0o400)
    os.chown(BACKUP_KEY_FILE, APP_UID, APP_GID)
    os.chmod(BACKUP_KEY_FILE, 0o400)

    print(f"Secrets ready ({made} new database passwords; the others were already there).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
