param(
  [string]$PgBin = 'D:\tools\pgsql\bin',
  [int]$Port = 55432,
  [switch]$SkipTests,
  [switch]$SkipBuild
)

$ErrorActionPreference = 'Continue'
# pnpm.ps1 writes lifecycle lines to stderr; PowerShell 7.3+ would otherwise turn
# a successful native command into an ErrorRecord and a non-zero script exit.
if (Get-Variable PSNativeCommandUseErrorActionPreference -ErrorAction SilentlyContinue) {
  $PSNativeCommandUseErrorActionPreference = $false
}
$repo = Split-Path -Parent $PSScriptRoot
Set-Location $repo

$results = New-Object System.Collections.ArrayList

function Add-Result {
  param([string]$Name, [string]$Status, [string]$Detail)
  $null = $results.Add([pscustomobject]@{ Check = $Name; Result = $Status; Detail = $Detail })
}

function Invoke-ToolCheck {
  param([string]$Name, [scriptblock]$Block, [int]$Retries = 0)
  $attempts = $Retries + 1
  $output = ''
  $code = 1
  for ($attempt = 1; $attempt -le $attempts; $attempt++) {
    $output = & $Block 2>&1 | Out-String
    $code = $LASTEXITCODE
    if ($code -eq 0) { break }
    if ($attempt -lt $attempts) {
      Write-Host "  $Name failed (attempt $attempt/$attempts); retrying after a short pause..." -ForegroundColor Yellow
      Start-Sleep -Seconds 5
    }
  }
  $tail = (($output.Trim() -split "`r?`n") | Select-Object -Last 2) -join ' | '
  $suffix = if ($code -eq 0 -and $attempts -gt 1 -and $attempt -gt 1) { ' (retried)' } else { '' }
  if ($code -eq 0) {
    Add-Result $Name 'PASS' ("exit=0$suffix " + $tail)
  } else {
    $logDir = Join-Path $repo '.tmp'
    if (-not (Test-Path $logDir)) { New-Item -ItemType Directory -Path $logDir | Out-Null }
    $output | Set-Content -Encoding utf8 (Join-Path $logDir 'verify-fail.log')
    Add-Result $Name 'FAIL' ("exit=$code " + $tail)
  }
}

Write-Host '== Environment ==' -ForegroundColor Cyan
$nodeVersion = (& node -v 2>&1 | Out-String).Trim()
$pnpmVersion = (& pnpm -v 2>&1 | Out-String).Trim()
if ($nodeVersion -match '^v\d+\.') { Add-Result 'Node.js' 'PASS' $nodeVersion } else { Add-Result 'Node.js' 'FAIL' $nodeVersion }
if ($pnpmVersion -match '^\d+\.') { Add-Result 'pnpm' 'PASS' $pnpmVersion } else { Add-Result 'pnpm' 'FAIL' $pnpmVersion }

Write-Host '== Database ==' -ForegroundColor Cyan
$dbReady = $false
if (-not (Test-Path (Join-Path $PgBin 'pg_isready.exe'))) {
  Add-Result 'PostgreSQL binary' 'FAIL' "not found under $PgBin"
} else {
  & (Join-Path $PgBin 'pg_isready.exe') -h 127.0.0.1 -p $Port 2>$null | Out-Null
  if ($LASTEXITCODE -eq 0) { $dbReady = $true }

  if ($dbReady) {
    Add-Result 'PostgreSQL ready' 'PASS' "127.0.0.1:$Port"
  } else {
    Add-Result 'PostgreSQL ready' 'FAIL' 'database is not running; run .\scripts\start-db.cmd, then re-run verify'
  }

  foreach ($db in 'factory_dev', 'factory_test') {
    if (-not $dbReady) {
      Add-Result "Migration ($db)" 'SKIP' 'database is not running'
      continue
    }
    $count = & (Join-Path $PgBin 'psql.exe') -h 127.0.0.1 -p $Port -U postgres -d $db -tAc "SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL" 2>$null
    $countText = ($count | Out-String).Trim()
    if ($countText -match '^\d+$' -and [int]$countText -ge 1) {
      Add-Result "Migration ($db)" 'PASS' "${countText} applied migration(s)"
    } else {
      Add-Result "Migration ($db)" 'FAIL' "no applied migration; output: $countText"
    }
  }
}

Write-Host '== Secrets ==' -ForegroundColor Cyan
& git ls-files --error-unmatch .env 2>$null | Out-Null
if ($LASTEXITCODE -ne 0) {
  if (Test-Path '.env') {
    Add-Result '.env not tracked' 'PASS' 'present locally, absent from git index'
  } else {
    Add-Result '.env not tracked' 'FAIL' '.env is missing; copy .env.example'
  }
} else {
  Add-Result '.env not tracked' 'FAIL' '.env is tracked by git'
}

Write-Host '== Backend ==' -ForegroundColor Cyan
# Run tests before tsc: on this Windows host, invoking the TypeScript compiler
# immediately before Vitest makes several Prisma engines fail to reach the local
# database ("Can't reach database server"). Running tests first is reliable.
if ($SkipTests) {
  Add-Result 'backend tests' 'SKIP' '-SkipTests'
} elseif (-not $dbReady) {
  Add-Result 'backend tests' 'SKIP' 'database is not running; tests would fail to connect'
} else {
  # A checkpoint or a transient loopback refusal can still make one run fail;
  # retry once so it does not mask a real assertion failure.
  Invoke-ToolCheck 'backend tests' { & pnpm --filter '@factory/backend' test } -Retries 1
}
Invoke-ToolCheck 'backend typecheck' { & pnpm --filter '@factory/backend' typecheck }

Write-Host '== Frontend ==' -ForegroundColor Cyan
if (-not $SkipBuild) {
  Invoke-ToolCheck 'frontend build' { & pnpm --filter '@factory/frontend' build }
} else {
  Add-Result 'frontend build' 'SKIP' '-SkipBuild'
}

Write-Host '== HTTP (optional, backend must be running) ==' -ForegroundColor Cyan
foreach ($path in '/api/v1/health', '/api/v1/ready') {
  try {
    $response = Invoke-WebRequest ("http://127.0.0.1:3000" + $path) -UseBasicParsing -TimeoutSec 5
    Add-Result ("GET " + $path) 'PASS' ("HTTP " + $response.StatusCode + " " + $response.Content)
  } catch {
    Add-Result ("GET " + $path) 'SKIP' 'backend not running (start with: pnpm dev:api)'
  }
}
try {
  $response = Invoke-WebRequest 'http://127.0.0.1:5173/api/v1/health' -UseBasicParsing -TimeoutSec 5
  Add-Result 'Vite proxy /api' 'PASS' ("HTTP " + $response.StatusCode)
} catch {
  Add-Result 'Vite proxy /api' 'SKIP' 'frontend dev server not running (start with: pnpm dev:web)'
}

Write-Host ''
$results | Format-Table -AutoSize

$failed = @($results | Where-Object { $_.Result -eq 'FAIL' }).Count
$passed = @($results | Where-Object { $_.Result -eq 'PASS' }).Count
$skipped = @($results | Where-Object { $_.Result -eq 'SKIP' }).Count
Write-Host ("SUMMARY PASS=$passed FAIL=$failed SKIP=$skipped") -ForegroundColor $(if ($failed -gt 0) { 'Red' } else { 'Green' })

if ($failed -gt 0) { exit 1 }
exit 0
