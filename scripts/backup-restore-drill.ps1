<#
.SYNOPSIS
  تمرين عملي مؤتمت للنسخ الاحتياطي والاستعادة لقاعدة talebstudy_dev
  دون أي مساس بقواعد ERP أو تعديل قاعدة التشغيل الرئيسية.
#>
param(
  [string]$PgBin = "C:\Program Files\PostgreSQL\17\bin",
  [string]$PgHost = "localhost",
  [int]$PgPort = 5433,
  [string]$PgUser = "talebstudy",
  [string]$SourceDb = "talebstudy_dev",
  [string]$TargetDrillDb = "talebstudy_test"
)

$ErrorActionPreference = "Stop"

if ($SourceDb -eq $TargetDrillDb) {
  throw "SourceDb and TargetDrillDb must be different!"
}
if ($TargetDrillDb -notmatch "^talebstudy") {
  throw "Refusing to touch non-talebstudy database: $TargetDrillDb"
}

$envLine = (Select-String -Path ".env" -Pattern "^POSTGRES_DATABASE_URL=").Line
$env:PGPASSWORD = $envLine -replace ".*://[^:]+:([^@]+)@.*", '$1'

$drillDir = Join-Path "backups" "drills"
New-Item -ItemType Directory -Force -Path $drillDir | Out-Null
$stamp = Get-Date -Format "yyyyMMdd_HHmmss"
$dumpFile = Join-Path $drillDir "${SourceDb}_${stamp}.dump"

Write-Host "[1/4] Taking custom-format backup from $SourceDb -> $dumpFile ..."
& "$PgBin\pg_dump.exe" -h $PgHost -p $PgPort -U $PgUser -Fc --no-owner --no-privileges -f $dumpFile $SourceDb
if ($LASTEXITCODE -ne 0) { throw "pg_dump failed" }
$sizeKb = [math]::Round((Get-Item $dumpFile).Length / 1KB, 1)
Write-Host "      Backup created: $dumpFile ($sizeKb KB)"

Write-Host "[2/4] Cleaning drill target schema in $TargetDrillDb ..."
$cleanSql = @'
DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN (SELECT tablename FROM pg_tables WHERE schemaname = 'public') LOOP
    EXECUTE 'DROP TABLE IF EXISTS public.' || quote_ident(r.tablename) || ' CASCADE';
  END LOOP;
  FOR r IN (SELECT proname, oidvectortypes(proargtypes) AS args FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proowner = (SELECT oid FROM pg_roles WHERE rolname = current_user)) LOOP
    EXECUTE 'DROP FUNCTION IF EXISTS public.' || quote_ident(r.proname) || '(' || r.args || ') CASCADE';
  END LOOP;
  FOR r IN (SELECT typname FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public' AND t.typtype = 'e') LOOP
    EXECUTE 'DROP TYPE IF EXISTS public.' || quote_ident(r.typname) || ' CASCADE';
  END LOOP;
END $$;
'@
& "$PgBin\psql.exe" -v ON_ERROR_STOP=1 -h $PgHost -p $PgPort -U $PgUser -d $TargetDrillDb -c $cleanSql | Out-Null
if ($LASTEXITCODE -ne 0) { throw "clean target failed" }

Write-Host "[3/4] Restoring backup into $TargetDrillDb ..."
& "$PgBin\pg_restore.exe" --no-owner --no-privileges --no-comments -h $PgHost -p $PgPort -U $PgUser -d $TargetDrillDb $dumpFile
if ($LASTEXITCODE -ne 0) { throw "pg_restore failed with exit code $LASTEXITCODE" }

Write-Host "[4/4] Verifying exact row-count parity between $SourceDb and $TargetDrillDb ..."
$countSql = "SELECT 'schema_migrations=' || count(*) FROM schema_migrations UNION ALL SELECT 'schools=' || count(*) FROM schools UNION ALL SELECT 'app_users=' || count(*) FROM app_users UNION ALL SELECT 'school_memberships=' || count(*) FROM school_memberships UNION ALL SELECT 'study_tasks=' || count(*) FROM study_tasks UNION ALL SELECT 'live_sessions=' || count(*) FROM live_sessions;"
$srcCounts = (& "$PgBin\psql.exe" -tA -h $PgHost -p $PgPort -U $PgUser -d $SourceDb -c $countSql) -join ", "
$dstCounts = (& "$PgBin\psql.exe" -tA -h $PgHost -p $PgPort -U $PgUser -d $TargetDrillDb -c $countSql) -join ", "

Write-Host "      Source ($SourceDb): $srcCounts"
Write-Host "      Target ($TargetDrillDb): $dstCounts"
if ($srcCounts -ne $dstCounts) {
  throw "DRILL FAILED: Row counts mismatch!"
}
Write-Host "[OK] Backup & Restore Drill PASSED with 100% parity!"
