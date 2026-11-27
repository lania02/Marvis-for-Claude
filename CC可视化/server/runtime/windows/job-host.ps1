$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$ownedJob = $null
$launchId = $null
$requestId = 'startup'
function Emit-Record($record) { [Console]::Out.WriteLine(($record | ConvertTo-Json -Depth 8 -Compress)); [Console]::Out.Flush() }
try {
  $first = [Console]::ReadLine()
  if ($null -eq $first -or $first.Length -gt 64000) { throw 'Missing bounded launch configuration' }
  $config = $first | ConvertFrom-Json
  $launchId = [string]$config.launchId
  if ($config.version -ne 1 -or $launchId -notmatch '^[a-f0-9-]{36}$') { throw 'Invalid launch identity' }
  Add-Type -Path (Join-Path $PSScriptRoot 'OwnedJob.cs')
  $ownedJob = New-Object AgentHubRuntime.OwnedJob([string]$config.executable, [string[]]$config.args, [string]$config.cwd)
  Emit-Record @{ version = 1; launchId = $launchId; id = 'startup'; kind = 'ready'; snapshot = $ownedJob.Observe() }
  while ($null -ne ($line = [Console]::ReadLine())) {
    if ($line.Length -gt 4096) { throw 'Oversized control request' }
    $request = $line | ConvertFrom-Json
    $requestId = [string]$request.id
    if ($request.launchId -ne $launchId -or $requestId -notmatch '^[a-f0-9-]{36}$') { throw 'Control identity mismatch' }
    switch ($request.action) {
      'observe' { $observation = $ownedJob.Observe() }
      'stop' { $observation = $ownedJob.Stop() }
      default { throw 'Unknown control action' }
    }
    Emit-Record @{ version = 1; launchId = $launchId; id = $requestId; kind = 'observation'; snapshot = $observation }
  }
} catch {
  $baseError = $_.Exception.GetBaseException()
  Emit-Record @{ version = 1; launchId = $launchId; id = $requestId; kind = 'error'; error = $baseError.Message }
  exit 1
} finally {
  if ($null -ne $ownedJob) { $ownedJob.Dispose() }
}
