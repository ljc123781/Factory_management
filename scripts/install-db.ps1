param(
  [string]$ZipPath = 'D:\tools\postgresql-17.6.zip',
  [string]$InstallDir = 'D:\tools',
  [string]$DataDir = 'D:\data\factory-pg',
  [int]$Port = 55432
)

$ErrorActionPreference = 'Stop'
$PgBin = Join-Path $InstallDir 'pgsql\bin'

# 1. Extract the portable binaries once.
if (-not (Test-Path (Join-Path $PgBin 'initdb.exe'))) {
  if (-not (Test-Path $ZipPath)) {
    throw @"
PostgreSQL 便携包未找到：$ZipPath
请从 https://www.enterprisedb.com/download-postgresql-binaries 下载 Windows x64 binaries，
或用 -ZipPath 指定已下载文件，例如：
  .\scripts\install-db.cmd -ZipPath 'D:\Downloads\postgresql-17.6-1-windows-x64-binaries.zip'
"@
  }
  Write-Host "Extracting $ZipPath -> $InstallDir ..."
  Expand-Archive -Path $ZipPath -DestinationPath $InstallDir -Force
}

# 2. Initialize a local-only cluster (trust auth, 127.0.0.1 only).
if (-not (Test-Path (Join-Path $DataDir 'PG_VERSION'))) {
  New-Item -ItemType Directory -Force -Path (Split-Path $DataDir) | Out-Null
  Write-Host "Initializing cluster at $DataDir ..."
  & (Join-Path $PgBin 'initdb.exe') -D $DataDir -U postgres -A trust -E UTF8 --locale=C
  if ($LASTEXITCODE -ne 0) { throw "initdb failed with exit code $LASTEXITCODE" }
}

# 3. Start if not already running.
& (Join-Path $PgBin 'pg_ctl.exe') -D $DataDir status 2>$null | Out-Null
if ($LASTEXITCODE -ne 0) {
  & (Join-Path $PgBin 'pg_ctl.exe') -D $DataDir -l (Join-Path $DataDir 'server.log') -o "-p $Port -c listen_addresses=127.0.0.1" start
  if ($LASTEXITCODE -ne 0) { throw "pg_ctl start failed with exit code $LASTEXITCODE" }
}

# 4. Wait until the server accepts connections, then create dev/test databases if missing.
$ready = $false
for ($i = 0; $i -lt 20; $i++) {
  & (Join-Path $PgBin 'pg_isready.exe') -h 127.0.0.1 -p $Port 2>$null | Out-Null
  if ($LASTEXITCODE -eq 0) { $ready = $true; break }
  Start-Sleep -Milliseconds 500
}
if (-not $ready) { throw "PostgreSQL did not become ready on 127.0.0.1:$Port" }

foreach ($db in 'factory_dev', 'factory_test') {
  $exists = & (Join-Path $PgBin 'psql.exe') -h 127.0.0.1 -p $Port -U postgres -tAc "SELECT 1 FROM pg_database WHERE datname='$db'"
  if (($exists | Out-String).Trim() -ne '1') {
    & (Join-Path $PgBin 'createdb.exe') -h 127.0.0.1 -p $Port -U postgres $db
    if ($LASTEXITCODE -ne 0) { throw "createdb $db failed" }
  }
}

& (Join-Path $PgBin 'pg_isready.exe') -h 127.0.0.1 -p $Port
Write-Host "Dev  : postgresql://postgres@127.0.0.1:$Port/factory_dev"
Write-Host "Test : postgresql://postgres@127.0.0.1:$Port/factory_test"
