#!/usr/bin/env python3
"""Create a local, private logical backup of Kanrad's production ERP schemas.

This is read-only for business data. It captures the temporary database login
from Supabase CLI's dry-run output in memory and never prints it.
"""

import hashlib
import os
import shlex
import shutil
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path


PROJECT_REF = "bdskmkfubdmmzvntzzgu"
ROOT = Path(__file__).resolve().parents[2]
BACKUP_DIR = ROOT / ".private-backups"


def database_environment() -> dict[str, str]:
    result = subprocess.run(
        ["supabase", "db", "dump", "--linked", "--schema", "public,cooker", "--dry-run"],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=False,
    )
    if result.returncode:
        raise RuntimeError("Supabase CLI could not prepare a production database login")

    values: dict[str, str] = {}
    for line in result.stdout.splitlines():
        if not line.startswith("export PG"):
            continue
        parts = shlex.split(line)
        if len(parts) != 2 or "=" not in parts[1]:
            continue
        key, value = parts[1].split("=", 1)
        if key in {"PGHOST", "PGPORT", "PGUSER", "PGPASSWORD", "PGDATABASE"}:
            values[key] = value

    required = {"PGHOST", "PGPORT", "PGUSER", "PGPASSWORD", "PGDATABASE"}
    if not required.issubset(values) or values["PGHOST"] != f"db.{PROJECT_REF}.supabase.co":
        raise RuntimeError("Refusing backup: the resolved database is not Kanrad production")
    return {**os.environ, **values, "PGSSLMODE": "require"}


def main() -> int:
    os.umask(0o077)
    pg_dump = shutil.which("pg_dump") or "/opt/homebrew/Cellar/libpq/18.4/bin/pg_dump"
    pg_restore = shutil.which("pg_restore") or "/opt/homebrew/Cellar/libpq/18.4/bin/pg_restore"
    if not Path(pg_dump).is_file() or not Path(pg_restore).is_file():
        raise RuntimeError("Local PostgreSQL dump and restore tools are required")

    BACKUP_DIR.mkdir(mode=0o700, exist_ok=True)
    BACKUP_DIR.chmod(0o700)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    output = BACKUP_DIR / f"kanrad-production-preclear-{stamp}.dump"
    if output.exists():
        raise RuntimeError("Refusing to overwrite an existing backup")

    env = database_environment()
    result = subprocess.run(
        [pg_dump, "--format=custom", "--role=postgres", "--no-owner", "--no-acl", "--schema=public", "--schema=cooker", f"--file={output}"],
        cwd=ROOT,
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )
    if result.returncode:
        output.unlink(missing_ok=True)
        detail = result.stderr.replace(env["PGPASSWORD"], "[redacted]").strip()[:500]
        raise RuntimeError(f"pg_dump failed with exit code {result.returncode}: {detail}; no reset is safe")

    output.chmod(0o600)
    listing = subprocess.run([pg_restore, "--list", str(output)], capture_output=True, text=True, check=False)
    if listing.returncode or "TABLE DATA" not in listing.stdout:
        raise RuntimeError("Backup file failed the pg_restore catalog check; no reset is safe")
    for table in ("material_categories", "materials", "profiles", "stock_transactions"):
        if table not in listing.stdout:
            raise RuntimeError(f"Backup catalog lacks {table}; no reset is safe")

    digest = hashlib.sha256(output.read_bytes()).hexdigest()
    print(f"Verified private production backup: {output}")
    print(f"Bytes: {output.stat().st_size}; SHA-256: {digest}")
    print("Public and cooker schema/data included. Auth users and Storage objects are not included.")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as exc:
        print(f"Backup failed: {exc}", file=sys.stderr)
        sys.exit(1)
