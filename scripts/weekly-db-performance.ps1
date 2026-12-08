[CmdletBinding()]
param(
  [string]$Container = "marwan-postgres",
  [string]$Database = "marwan_test_db",
  [string]$DbUser = "sham_test_user",
  [string]$OutputDirectory = ""
)

$ErrorActionPreference = "Stop"

if ([string]::IsNullOrWhiteSpace($OutputDirectory)) {
  $OutputDirectory = Join-Path (Split-Path -Parent $PSScriptRoot) "reports\db-performance"
}

New-Item -ItemType Directory -Force -Path $OutputDirectory | Out-Null
$timestamp = Get-Date -Format "yyyy-MM-dd_HH-mm-ss"
$reportPath = Join-Path $OutputDirectory "db-performance-$timestamp.md"

function Invoke-PostgresQuery {
  param([Parameter(Mandatory = $true)][string]$Sql)

  $output = & docker exec $Container psql `
    -U $DbUser `
    -d $Database `
    -X `
    -P pager=off `
    -v ON_ERROR_STOP=1 `
    -c $Sql 2>&1

  if ($LASTEXITCODE -ne 0) {
    throw "PostgreSQL query failed: $($output -join [Environment]::NewLine)"
  }

  return ($output -join [Environment]::NewLine)
}

$containerState = & docker inspect -f "{{.State.Running}}" $Container 2>$null
if ($LASTEXITCODE -ne 0 -or $containerState.Trim() -ne "true") {
  throw "Docker container '$Container' is not running. Start Docker Desktop and run: docker start $Container"
}

$databaseInfo = Invoke-PostgresQuery "SELECT current_database() AS database_name, current_user AS connected_user, version();"

Invoke-PostgresQuery "ANALYZE app_users, school_memberships, teaching_assignments, study_tasks, task_progress;" | Out-Null

$schoolMembershipPlan = Invoke-PostgresQuery @"
EXPLAIN (ANALYZE, BUFFERS, FORMAT TEXT)
SELECT *
FROM school_memberships
WHERE school_id = (SELECT id FROM schools WHERE code = 'phase6-test-school')
  AND active = true;
"@

$teachingAssignmentPlan = Invoke-PostgresQuery @"
EXPLAIN (ANALYZE, BUFFERS, FORMAT TEXT)
SELECT *
FROM teaching_assignments
WHERE teacher_id = (SELECT id FROM app_users WHERE open_id = 'phase6-teacher')
  AND active = true;
"@

$studyTasksPlan = Invoke-PostgresQuery @"
EXPLAIN (ANALYZE, BUFFERS, FORMAT TEXT)
SELECT *
FROM study_tasks
WHERE school_id = (SELECT id FROM schools WHERE code = 'phase6-test-school')
ORDER BY created_at DESC;
"@

$taskProgressPlan = Invoke-PostgresQuery @"
EXPLAIN (ANALYZE, BUFFERS, FORMAT TEXT)
SELECT *
FROM task_progress
WHERE student_id = (SELECT id FROM app_users WHERE open_id = 'phase6-student')
ORDER BY updated_at DESC;
"@

$counts = Invoke-PostgresQuery @"
SELECT 'school_memberships' AS table_name, count(*) AS row_count FROM school_memberships
UNION ALL SELECT 'teaching_assignments', count(*) FROM teaching_assignments
UNION ALL SELECT 'study_tasks', count(*) FROM study_tasks
UNION ALL SELECT 'task_progress', count(*) FROM task_progress
ORDER BY table_name;
"@

$report = @"
# تقرير أداء PostgreSQL

- تاريخ التنفيذ: $(Get-Date -Format "yyyy-MM-dd HH:mm:ss zzz")
- الحاوية: `$Container
- قاعدة البيانات: `$Database
- المستخدم: `$DbUser

## معلومات الاتصال

````text
$databaseInfo
````

## أحجام الجداول

````text
$counts
````

## خطة school_memberships

````text
$schoolMembershipPlan
````

## خطة teaching_assignments

````text
$teachingAssignmentPlan
````

## خطة study_tasks

````text
$studyTasksPlan
````

## خطة task_progress

````text
$taskProgressPlan
````

## قراءة التقرير

راقب `Execution Time` و`Buffers` ونوع المسح (`Seq Scan` أو `Index Scan`). وجود `Seq Scan` في جداول صغيرة ليس مشكلة بحد ذاته؛ قارن الاتجاه بين التقارير الأسبوعية بعد نمو البيانات.
"@

Set-Content -Path $reportPath -Value $report -Encoding UTF8
Write-Output "Performance report written to $reportPath"
