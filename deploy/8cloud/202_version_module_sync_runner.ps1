# 202_version_module_sync_runner.ps1
# Run on 8cloud only. Applies 202_version_module_sync.sql to the main DB,
# the tenant template DB, and every active tenant DB. Never run on 121.
# ASCII-only (Windows PowerShell 5.1).
param(
    [string]$PgBin = 'C:\Program Files\PostgreSQL\16\bin',
    [string]$DbHost = 'localhost',
    [int]$Port = 5432,
    [string]$DbUser = 'erp_user',
    [string]$AdminDb = 'erp_platform',
    [string]$MainDb = 'erp_db',
    [string]$TemplateDb = 'erp_tenant_template',
    [string]$SqlFile = 'C:\smart-erp-update\202_version_module_sync.sql'
)

$ErrorActionPreference = 'Stop'
if (-not $env:ERP_DB_PASSWORD) {
    throw 'ERP_DB_PASSWORD is not set. Set it in the shell before running this script.'
}
$env:PGPASSWORD = $env:ERP_DB_PASSWORD
$env:PGCLIENTENCODING = 'UTF8'

$psql = Join-Path $PgBin 'psql.exe'
if (-not (Test-Path $psql)) { throw "psql not found: $psql" }
if (-not (Test-Path $SqlFile)) { throw "SQL file not found: $SqlFile" }

function Invoke-SqlText([string]$db, [string]$sql) {
    $out = & $psql -h $DbHost -p $Port -U $DbUser -d $db -t -A -v ON_ERROR_STOP=1 -c $sql
    if ($LASTEXITCODE -ne 0) { throw "psql failed on $db" }
    return $out
}

# Active tenants + main + template, distinct.
$tenantDbs = Invoke-SqlText $AdminDb "SELECT db_name FROM sys_tenant WHERE status='active' AND db_name IS NOT NULL"
$targets = @($MainDb, $TemplateDb) + @($tenantDbs | Where-Object { $_ -and $_.Trim() -ne '' })
$targets = $targets | Select-Object -Unique

Write-Host "Targets: $($targets -join ', ')"

foreach ($db in $targets) {
    Write-Host "== $db =="
    $before = Invoke-SqlText $db "SELECT COALESCE(version,'(null)') || '=' || count(*) FROM sys_menu WHERE route_path IS NOT NULL AND route_path NOT LIKE '%:%' GROUP BY version ORDER BY version"
    Write-Host ("before: " + ($before -join '; '))
    & $psql -h $DbHost -p $Port -U $DbUser -d $db -v ON_ERROR_STOP=1 -f $SqlFile
    if ($LASTEXITCODE -ne 0) { throw "version sync failed on $db" }
    $after = Invoke-SqlText $db "SELECT COALESCE(version,'(null)') || '=' || count(*) FROM sys_menu WHERE route_path IS NOT NULL AND route_path NOT LIKE '%:%' GROUP BY version ORDER BY version"
    Write-Host ("after:  " + ($after -join '; '))
}

Write-Host 'DONE. 121 was not touched.'
