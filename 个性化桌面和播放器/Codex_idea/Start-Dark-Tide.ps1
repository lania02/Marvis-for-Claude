[CmdletBinding()]
param(
    [ValidateRange(1, 65535)]
    [int]$Port = 4319,
    [switch]$NoBrowser
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$projectDirectory = $PSScriptRoot
$serverPath = Join-Path $projectDirectory 'server.mjs'
$baseUrl = "http://127.0.0.1:$Port/"
$healthUrl = "${baseUrl}__dark_tide_health"

function Get-ProjectHealth {
    try {
        return Invoke-RestMethod -Uri $healthUrl -TimeoutSec 1 -ErrorAction Stop
    } catch {
        return $null
    }
}

function Test-ProjectHealth($Health, [string]$ExpectedPath) {
    if ($null -eq $Health) { return $false }
    $properties = $Health.PSObject.Properties.Name
    if ('app' -notin $properties -or 'version' -notin $properties -or 'projectPath' -notin $properties -or 'pid' -notin $properties) {
        return $false
    }
    return $Health.app -ceq 'dark-tide-local-server' -and $Health.version -eq 1 -and
        [string]::Equals([string]$Health.projectPath, $ExpectedPath, [StringComparison]::OrdinalIgnoreCase)
}

function Test-PortInUse {
    $client = New-Object System.Net.Sockets.TcpClient
    try {
        $pending = $client.ConnectAsync('127.0.0.1', $Port)
        if ($pending.Wait(500)) { return $client.Connected }
        return $false
    } catch {
        return $false
    } finally {
        $client.Dispose()
    }
}

try {
    if (-not (Test-Path -LiteralPath $serverPath -PathType Leaf)) {
        throw "Project server is missing: $serverPath"
    }
    $nodeCommand = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($null -eq $nodeCommand) {
        throw 'Node.js was not found on PATH. Install Node.js 20 or newer, then reopen PowerShell.'
    }
    $nodePath = $nodeCommand.Source
    $projectPathJson = & $nodePath $serverPath '--print-project-path'
    if ($LASTEXITCODE -ne 0) { throw 'Could not resolve the project path with Node.js.' }
    $expectedProjectPath = $projectPathJson | ConvertFrom-Json

    $health = Get-ProjectHealth
    if (Test-ProjectHealth $health $expectedProjectPath) {
        Write-Host "Reusing Dark Tide at $baseUrl (PID $($health.pid))."
    } else {
        if (Test-PortInUse) {
            throw "Port $Port belongs to a different or unverified service. No process was changed. Retry with -Port 4320."
        }
        $logDirectory = Join-Path $projectDirectory 'logs'
        New-Item -ItemType Directory -Path $logDirectory -Force | Out-Null
        $runTag = '{0}-{1}-{2}' -f $Port, (Get-Date -Format 'yyyyMMdd-HHmmss'), ([guid]::NewGuid().ToString('N').Substring(0, 6))
        $stdoutLog = Join-Path $logDirectory "server-$runTag.stdout.log"
        $stderrLog = Join-Path $logDirectory "server-$runTag.stderr.log"
        # Start-Process joins ArgumentList into a command line. Quote the full script path explicitly.
        $arguments = '"{0}" --port {1}' -f $serverPath, $Port
        $serverProcess = Start-Process -FilePath $nodePath -ArgumentList $arguments -WorkingDirectory $projectDirectory `
            -WindowStyle Hidden -RedirectStandardOutput $stdoutLog -RedirectStandardError $stderrLog -PassThru
        $deadline = [DateTime]::UtcNow.AddSeconds(10)
        do {
            Start-Sleep -Milliseconds 200
            $health = Get-ProjectHealth
            if (Test-ProjectHealth $health $expectedProjectPath) { break }
            $serverProcess.Refresh()
            if ($serverProcess.HasExited) {
                $details = if (Test-Path -LiteralPath $stderrLog) { Get-Content -LiteralPath $stderrLog -Raw } else { '' }
                throw "Dark Tide could not start. $details Log: $stderrLog"
            }
        } while ([DateTime]::UtcNow -lt $deadline)
        if (-not (Test-ProjectHealth $health $expectedProjectPath)) {
            throw "Dark Tide did not confirm readiness. Inspect $stderrLog. Started PID: $($serverProcess.Id)."
        }
        Write-Host "Dark Tide is ready at $baseUrl (PID $($health.pid))."
        Write-Host "Logs: $logDirectory"
    }
    if (-not $NoBrowser) { Start-Process -FilePath $baseUrl }
    Write-Host 'Closing the browser does not stop the local server. Use npm start for a foreground session that stops with Ctrl+C.'
} catch {
    Write-Error -Message $_.Exception.Message -ErrorAction Continue
    exit 1
}
