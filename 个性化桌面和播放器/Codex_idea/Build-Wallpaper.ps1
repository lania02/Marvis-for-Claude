[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$projectRoot = $PSScriptRoot
$node = (Get-Command node -ErrorAction Stop).Source
& $node (Join-Path $projectRoot 'build.mjs')
if ($LASTEXITCODE -ne 0) { throw 'The JavaScript bundle could not be built.' }
$outputDirectory = Join-Path $projectRoot 'dist'
New-Item -ItemType Directory -Path $outputDirectory -Force | Out-Null
$assets = @('index.html','styles.css','app.bundle.js','src','LivelyInfo.json','LivelyProperties.json') |
    ForEach-Object { Join-Path $projectRoot $_ }
$archive = Join-Path $outputDirectory 'Dark-Tide-Lively.zip'
Compress-Archive -LiteralPath $assets -DestinationPath $archive -Force
Write-Output "Wallpaper package: $archive"
