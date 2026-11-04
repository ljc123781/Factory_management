param(
  [int]$Port = 55432,
  [string]$DataDir = 'D:\data\factory-pg',
  [string]$PgBin = 'D:\tools\pgsql\bin'
)

$ErrorActionPreference = 'Stop'

if (-not (Test-Path (Join-Path $PgBin 'pg_ctl.exe'))) {
  throw "pg_ctl.exe not found under $PgBin. Run scripts/install-db.ps1 first."
}

& (Join-Path $PgBin 'pg_ctl.exe') -D $DataDir status 2>$null | Out-Null
if ($LASTEXITCODE -eq 0) {
  Write-Host "PostgreSQL is already running (data dir: $DataDir)."
} else {
  & (Join-Path $PgBin 'pg_ctl.exe') -D $DataDir -l (Join-Path $DataDir 'server.log') -o "-p $Port -c listen_addresses=127.0.0.1" start
  if ($LASTEXITCODE -ne 0) { throw "pg_ctl start failed with exit code $LASTEXITCODE" }
}

& (Join-Path $PgBin 'pg_isready.exe') -h 127.0.0.1 -p $Port
