param(
  [string]$PostgresBin = 'C:\Program Files\PostgreSQL\18\bin',
  [string]$MemuraiExe = 'C:\Program Files\Memurai\memurai.exe',
  [switch]$InfrastructureOnly,
  [switch]$SkipStorage
)
$ErrorActionPreference = 'Stop'
$backendRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
Set-Location -LiteralPath $backendRoot
$runtimeRoot = Join-Path $backendRoot 'tmp\runtime'
New-Item -ItemType Directory -Path $runtimeRoot -Force | Out-Null
if (!(Test-Path -LiteralPath '.env')) { node scripts/init-env.cjs; if ($LASTEXITCODE -ne 0) { throw 'Environment creation failed' } }
$settings = @{}
Get-Content -LiteralPath '.env' | ForEach-Object {
  if ($_ -match '^([A-Z0-9_]+)=(.*)$') { $settings[$Matches[1]] = $Matches[2] }
}
foreach ($name in @('POSTGRES_PASSWORD','REDIS_PASSWORD','S3_ACCESS_KEY','S3_SECRET_KEY')) {
  if (!$settings[$name] -or $settings[$name] -notmatch '^[a-zA-Z0-9_-]+$') { throw "Unsafe or missing local setting: $name" }
}
function Assert-FreePort([int]$Port) {
  $listener = New-Object Net.Sockets.TcpListener([Net.IPAddress]::Loopback, $Port)
  try { $listener.Start() } catch { throw "Academy port $Port is in use; existing services will not be changed" } finally { $listener.Stop() }
}
function Start-Hidden([string]$Exe, [string[]]$Arguments, [string]$Name, [switch]$Wait) {
  $process = Start-Process -FilePath $Exe -ArgumentList $Arguments -WorkingDirectory $backendRoot -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $runtimeRoot "$Name.stdout.log") -RedirectStandardError (Join-Path $runtimeRoot "$Name.stderr.log")
  if ($Wait) {
    # Cache the process handle before pg_ctl exits. -Wait also waits for its
    # long-running postgres child; WaitForExit waits only for pg_ctl itself.
    $processHandle = $process.Handle
    $process.WaitForExit()
    $process.Refresh()
  }
  if ($Wait -and $process.ExitCode -ne 0) { throw "$Name failed; inspect its local runtime logs" }
  if (!$Wait) { $process.Id | Set-Content -LiteralPath (Join-Path $runtimeRoot "$Name.pid") }
}
function Test-OwnedProcess([string]$Name, [string]$Exe) {
  $pidFile = Join-Path $runtimeRoot "$Name.pid"
  if (!(Test-Path -LiteralPath $pidFile)) { return $false }
  $recordedProcess = Get-Process -Id ([int](Get-Content -LiteralPath $pidFile)) -ErrorAction SilentlyContinue
  if (!$recordedProcess) { return $false }
  if ($recordedProcess.Path -ne $Exe) { throw "Recorded $Name PID belongs to another process; refusing to use it" }
  return $true
}
$pgData = Join-Path $runtimeRoot 'postgres'
$pgControl = Join-Path $PostgresBin 'pg_ctl.exe'
$pgRunning = $false
if (Test-Path -LiteralPath (Join-Path $pgData 'PG_VERSION')) {
  & $pgControl status -D $pgData *> $null
  $pgRunning = $LASTEXITCODE -eq 0
}
if (!$pgRunning) {
  Assert-FreePort 15432
  if (!(Test-Path -LiteralPath (Join-Path $pgData 'PG_VERSION'))) {
    $passwordFile = Join-Path $runtimeRoot 'initdb-password'
    [IO.File]::WriteAllText($passwordFile, $settings.POSTGRES_PASSWORD, (New-Object Text.UTF8Encoding($false)))
    try {
      & (Join-Path $PostgresBin 'initdb.exe') -D $pgData -U academy -A scram-sha-256 --pwfile=$passwordFile --encoding=UTF8 --locale=C *> (Join-Path $runtimeRoot 'initdb.log')
      if ($LASTEXITCODE -ne 0) { throw 'Academy initdb failed; existing databases were not changed' }
    } finally { Remove-Item -LiteralPath $passwordFile -Force }
  }
  Start-Hidden $pgControl @('start','-D',"`"$pgData`"",'-l',"`"$(Join-Path $runtimeRoot 'postgres.log')`"",'-o','"-p 15432 -c listen_addresses=127.0.0.1"','-w') 'pg-start' -Wait
}
$redisDirectory = Join-Path $runtimeRoot 'redis'
New-Item -ItemType Directory -Path $redisDirectory -Force | Out-Null
$redisPid = Join-Path $runtimeRoot 'redis.pid'
if (!(Test-OwnedProcess 'redis' $MemuraiExe)) {
  Assert-FreePort 16379
  $redisConfig = Join-Path $runtimeRoot 'redis.conf'
  @('bind 127.0.0.1','port 16379','protected-mode yes','appendonly yes','maxmemory-policy noeviction',"requirepass $($settings.REDIS_PASSWORD)","dir `"$($redisDirectory.Replace('\','/'))`"",'dbfilename academy.rdb',"logfile `"$((Join-Path $runtimeRoot 'redis.log').Replace('\','/'))`"") | Set-Content -LiteralPath $redisConfig -Encoding ASCII
  Start-Hidden $MemuraiExe @("`"$redisConfig`"") 'redis'
}
if (!$SkipStorage) {
$minioExe = Join-Path $backendRoot 'tmp\tools\minio.exe'
$minioDirectory = Join-Path $runtimeRoot 'minio'
New-Item -ItemType Directory -Path $minioDirectory -Force | Out-Null
$minioPid = Join-Path $runtimeRoot 'minio.pid'
if (!(Test-OwnedProcess 'minio' $minioExe)) {
  if (!(Test-Path -LiteralPath $minioExe)) { throw 'Build MinIO into backend/tmp/tools/minio.exe before starting storage' }
  Assert-FreePort 19000
  Assert-FreePort 19001
  $env:MINIO_ROOT_USER = $settings.S3_ACCESS_KEY
  $env:MINIO_ROOT_PASSWORD = $settings.S3_SECRET_KEY
  $env:MINIO_API_CORS_ALLOW_ORIGIN = $settings.CORS_ORIGINS
  $env:MINIO_API_STALE_UPLOADS_EXPIRY = '48h'
  $env:MINIO_API_STALE_UPLOADS_CLEANUP_INTERVAL = '1h'
  try { Start-Hidden $minioExe @('server',"`"$minioDirectory`"",'--address','127.0.0.1:19000','--console-address','127.0.0.1:19001') 'minio' }
  finally { Remove-Item Env:MINIO_ROOT_USER,Env:MINIO_ROOT_PASSWORD,Env:MINIO_API_CORS_ALLOW_ORIGIN,Env:MINIO_API_STALE_UPLOADS_EXPIRY,Env:MINIO_API_STALE_UPLOADS_CLEANUP_INTERVAL }
}
}
if (!$InfrastructureOnly) {
  $nodeExe = (Get-Command node.exe).Source
  if (!(Test-OwnedProcess 'api' $nodeExe)) {
    Assert-FreePort ([int]$settings.PORT)
    Start-Hidden $nodeExe @('--env-file=.env','dist/src/main.js') 'api'
  }
  if (!(Test-OwnedProcess 'worker' $nodeExe)) {
    Start-Hidden $nodeExe @('--env-file=.env','dist/src/workers/video-processing/main.js') 'worker'
  }
}
Write-Output 'Academy processes started in backend/tmp/runtime; existing Windows services were not modified.'
