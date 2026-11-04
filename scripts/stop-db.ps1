param(
  [string]$DataDir = 'D:\data\factory-pg',
  [string]$PgBin = 'D:\tools\pgsql\bin'
)

$ErrorActionPreference = 'Stop'

if (-not (Test-Path (Join-Path $PgBin 'pg_ctl.exe'))) {
  throw "pg_ctl.exe not found under $PgBin."
}

& (Join-Path $PgBin 'pg_ctl.exe') -D $DataDir stop -m fast
