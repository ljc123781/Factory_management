param(
  [Parameter(Mandatory = $true)][string]$Database,
  [string]$UploadDir = '',
  [string]$OutRoot = 'D:\data\factory-backups',
  [string]$PgBin = 'D:\tools\pgsql\bin',
  [string]$DbHost = '127.0.0.1',
  [int]$Port = 55432,
  [string]$User = 'postgres'
)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
Set-Location $repo

if ($Database -notmatch '^[a-z][a-z0-9_]{0,62}$') {
  throw "Unsafe database name: $Database"
}
if ($Database -in @('postgres', 'template0', 'template1')) {
  throw "Refusing to back up a PostgreSQL system database: $Database"
}
if (-not $UploadDir) {
  $UploadDir = Join-Path $repo 'backend\uploads'
}
if (-not (Test-Path -LiteralPath $UploadDir)) {
  throw "Upload directory not found: $UploadDir"
}

$pgDump = Join-Path $PgBin 'pg_dump.exe'
$psql = Join-Path $PgBin 'psql.exe'
if (-not (Test-Path $pgDump)) { throw "pg_dump.exe not found under $PgBin" }

$uploadRoot = (Resolve-Path -LiteralPath $UploadDir).Path.TrimEnd('\')
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$target = Join-Path $OutRoot ("$Database-$stamp")
if (Test-Path -LiteralPath $target) { throw "Backup directory already exists: $target" }
New-Item -ItemType Directory -Path $target | Out-Null

Write-Host "Backing up database '$Database' and attachments from $uploadRoot" -ForegroundColor Cyan
Write-Host "Target: $target"

# A custom-format dump is restored with pg_restore and preserves schema/data together.
$dumpPath = Join-Path $target 'database.dump'
& $pgDump --host $DbHost --port $Port --username $User --format=custom --file $dumpPath $Database
if ($LASTEXITCODE -ne 0) { throw "pg_dump failed with exit code $LASTEXITCODE" }

$copyPath = Join-Path $target 'uploads'
New-Item -ItemType Directory -Path $copyPath | Out-Null
$uploadFiles = @(Get-ChildItem -LiteralPath $uploadRoot -Recurse -File | Sort-Object FullName)
foreach ($file in $uploadFiles) {
  $relative = $file.FullName.Substring($uploadRoot.Length).TrimStart('\')
  $destination = Join-Path $copyPath $relative
  $destinationDir = Split-Path -Parent $destination
  if (-not (Test-Path -LiteralPath $destinationDir)) {
    New-Item -ItemType Directory -Path $destinationDir -Force | Out-Null
  }
  Copy-Item -LiteralPath $file.FullName -Destination $destination -Force
}

function Get-Sha256([string]$Path) {
  return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}

$uploadEntries = @()
$uploadBytes = 0
foreach ($file in $uploadFiles) {
  $relative = $file.FullName.Substring($uploadRoot.Length).TrimStart('\')
  $copy = Join-Path $copyPath $relative
  $uploadBytes += $file.Length
  $uploadEntries += [pscustomobject]@{
    path = $relative.Replace('\', '/')
    bytes = $file.Length
    sha256 = Get-Sha256 $copy
  }
}

$gitCommit = ''
$gitDirty = $true
try {
  $gitCommit = (& git rev-parse HEAD 2>$null | Out-String).Trim()
  $gitDirty = [bool]((& git status --porcelain 2>$null | Out-String).Trim())
} catch {
  $gitCommit = 'unknown'
}

$manifest = [pscustomobject]@{
  formatVersion = 1
  database = $Database
  createdAt = (Get-Date).ToString('o')
  sourceHost = $DbHost
  sourcePort = $Port
  appGitCommit = $gitCommit
  appGitDirty = $gitDirty
  pgDumpVersion = ((& $pgDump --version | Out-String).Trim())
  databaseDump = [pscustomobject]@{
    file = 'database.dump'
    bytes = (Get-Item -LiteralPath $dumpPath).Length
    sha256 = Get-Sha256 $dumpPath
  }
  uploads = [pscustomobject]@{
    root = $uploadRoot
    fileCount = $uploadEntries.Count
    totalBytes = $uploadBytes
    files = $uploadEntries
  }
  note = 'Stop application writes before taking a backup so database rows and attachment files describe the same point in time.'
}

$manifestPath = Join-Path $target 'manifest.json'
$json = $manifest | ConvertTo-Json -Depth 8
[System.IO.File]::WriteAllText($manifestPath, $json, (New-Object System.Text.UTF8Encoding($false)))

Write-Host ''
Write-Host "Database dump: $([math]::Round($manifest.databaseDump.bytes / 1KB, 1)) KiB"
Write-Host "Attachments: $($uploadEntries.Count) file(s), $uploadBytes byte(s)"
Write-Host "Manifest: $manifestPath"
Write-Host "BACKUP_DIR=$target"
