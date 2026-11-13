param(
  [Parameter(Mandatory = $true)][string]$BackupDir,
  [Parameter(Mandatory = $true)][string]$TargetDatabase,
  [string]$TargetUploadDir = '',
  [string]$PgBin = 'D:\tools\pgsql\bin',
  [string]$DbHost = '127.0.0.1',
  [int]$Port = 55432,
  [string]$User = 'postgres',
  [switch]$Force
)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
Set-Location $repo

if ($TargetDatabase -notmatch '^[a-z][a-z0-9_]{0,62}$') {
  throw "Unsafe target database name: $TargetDatabase"
}
if ($TargetDatabase -in @('postgres', 'template0', 'template1', 'factory_dev', 'factory_test')) {
  throw "Refusing to restore over a protected database: $TargetDatabase"
}
if (-not (Test-Path -LiteralPath $BackupDir)) {
  throw "Backup directory not found: $BackupDir"
}
$backupRoot = (Resolve-Path -LiteralPath $BackupDir).Path.TrimEnd('\')
$manifestPath = Join-Path $backupRoot 'manifest.json'
$dumpPath = Join-Path $backupRoot 'database.dump'
$backupUploads = Join-Path $backupRoot 'uploads'
if (-not (Test-Path -LiteralPath $manifestPath)) { throw "manifest.json not found in $backupRoot" }
if (-not (Test-Path -LiteralPath $dumpPath)) { throw "database.dump not found in $backupRoot" }

$manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
$sourceDatabase = [string]$manifest.database
if ($TargetDatabase -eq $sourceDatabase) {
  throw "Target database must differ from the backup source database ($sourceDatabase)."
}

$pgRestore = Join-Path $PgBin 'pg_restore.exe'
$psql = Join-Path $PgBin 'psql.exe'
if (-not (Test-Path $pgRestore)) { throw "pg_restore.exe not found under $PgBin" }
if (-not (Test-Path $psql)) { throw "psql.exe not found under $PgBin" }
$tempDir = Join-Path $repo '.tmp'
New-Item -ItemType Directory -Path $tempDir -Force | Out-Null

if (-not $TargetUploadDir) {
  $TargetUploadDir = Join-Path (Join-Path $repo 'backend\.tmp') ("restore-$TargetDatabase-uploads")
}
$targetUploadsFull = [System.IO.Path]::GetFullPath($TargetUploadDir)
$backupUploadsFull = [System.IO.Path]::GetFullPath($backupUploads)
if ($targetUploadsFull -eq $backupUploadsFull) {
  throw 'Target upload directory must not be the backup directory.'
}

function Invoke-PsqlFile([string]$DatabaseName, [string]$SqlPath) {
  & $psql --host $DbHost --port $Port --username $User --dbname $DatabaseName --set=ON_ERROR_STOP=1 --file $SqlPath
  if ($LASTEXITCODE -ne 0) { throw "psql failed with exit code $LASTEXITCODE" }
}

function Get-Scalar([string]$DatabaseName, [string]$Sql) {
  $temp = Join-Path $tempDir 't33-restore-query.sql'
  [System.IO.File]::WriteAllText($temp, $Sql, (New-Object System.Text.UTF8Encoding($false)))
  $value = (& $psql --host $DbHost --port $Port --username $User --dbname $DatabaseName --set=ON_ERROR_STOP=1 --tuples-only --no-align --file $temp | Out-String).Trim()
  if ($LASTEXITCODE -ne 0) { throw "psql query failed with exit code $LASTEXITCODE" }
  return $value
}

$exists = Get-Scalar 'postgres' "SELECT 1 FROM pg_database WHERE datname = '$TargetDatabase';"
if ($exists -eq '1') {
  if (-not $Force) {
    throw "Target database '$TargetDatabase' already exists; pass -Force to replace it."
  }
  Write-Host "Dropping existing target database '$TargetDatabase' (forced)." -ForegroundColor Yellow
}

if (Test-Path -LiteralPath $targetUploadsFull) {
  if (-not $Force) {
    throw "Target upload directory already exists: $targetUploadsFull; pass -Force to replace it."
  }
  Write-Host "Removing existing target upload directory $targetUploadsFull (forced)." -ForegroundColor Yellow
  Remove-Item -LiteralPath $targetUploadsFull -Recurse -Force
}

$setup = Join-Path $tempDir 't33-restore-setup.sql'
$setupSql = @"
SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '$TargetDatabase' AND pid <> pg_backend_pid();
DROP DATABASE IF EXISTS "$TargetDatabase";
CREATE DATABASE "$TargetDatabase";
"@
[System.IO.File]::WriteAllText($setup, $setupSql, (New-Object System.Text.UTF8Encoding($false)))
Invoke-PsqlFile 'postgres' $setup

Write-Host "Restoring $sourceDatabase -> $TargetDatabase" -ForegroundColor Cyan
& $pgRestore --host $DbHost --port $Port --username $User --dbname $TargetDatabase --no-owner --no-privileges $dumpPath
if ($LASTEXITCODE -ne 0) { throw "pg_restore failed with exit code $LASTEXITCODE" }

New-Item -ItemType Directory -Path $targetUploadsFull -Force | Out-Null
$sourceUploads = Join-Path $backupRoot 'uploads'
if (Test-Path -LiteralPath $sourceUploads) {
  Get-ChildItem -LiteralPath $sourceUploads -Recurse -File | ForEach-Object {
    $relative = $_.FullName.Substring($sourceUploads.Length).TrimStart('\')
    $destination = Join-Path $targetUploadsFull $relative
    $parent = Split-Path -Parent $destination
    if (-not (Test-Path -LiteralPath $parent)) { New-Item -ItemType Directory -Path $parent -Force | Out-Null }
    Copy-Item -LiteralPath $_.FullName -Destination $destination -Force
  }
}

$orderCount = Get-Scalar $TargetDatabase 'SELECT count(*) FROM "Order";'
$attachmentCount = Get-Scalar $TargetDatabase 'SELECT count(*) FROM "OrderAttachment" WHERE "deletedAt" IS NULL;'
$auditCount = Get-Scalar $TargetDatabase 'SELECT count(*) FROM "AuditLog";'
$revenue = Get-Scalar $TargetDatabase 'SELECT COALESCE(sum(quantity * "unitPriceCents"), 0) FROM "OrderItem";'
$restoredFiles = @(Get-ChildItem -LiteralPath $targetUploadsFull -Recurse -File)

$result = [pscustomobject]@{
  restoredAt = (Get-Date).ToString('o')
  sourceBackup = $backupRoot
  sourceDatabase = $sourceDatabase
  targetDatabase = $TargetDatabase
  targetUploadDir = $targetUploadsFull
  backupCreatedAt = $manifest.createdAt
  appGitCommit = $manifest.appGitCommit
  counts = [pscustomobject]@{
    orders = [int]$orderCount
    activeAttachments = [int]$attachmentCount
    auditLogs = [int]$auditCount
    lineAmountCents = [long]$revenue
  }
  uploads = [pscustomobject]@{
    fileCount = $restoredFiles.Count
    totalBytes = [long](($restoredFiles | Measure-Object -Property Length -Sum).Sum)
  }
  note = 'Restored to an isolated database and upload directory; the source database was not modified.'
}

$resultPath = Join-Path (Join-Path $repo 'tests\reports\evidence') 'T33-restore-result.json'
$json = $result | ConvertTo-Json -Depth 6
[System.IO.File]::WriteAllText($resultPath, $json, (New-Object System.Text.UTF8Encoding($false)))

Write-Host ''
Write-Host "Restored orders=$orderCount attachments=$attachmentCount audit=$auditCount revenueCents=$revenue"
Write-Host "Restored uploads: $($restoredFiles.Count) file(s)"
Write-Host "RESTORE_DB=$TargetDatabase"
Write-Host "RESTORE_UPLOADS=$targetUploadsFull"
Write-Host "RESTORE_RESULT=$resultPath"
