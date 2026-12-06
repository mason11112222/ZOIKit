[CmdletBinding()]
param(
    [string]$PythonExe = "",
    [switch]$SkipFrontend,
    [switch]$SkipBackend
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
Push-Location $RepoRoot
try {
    if (-not $PythonExe) {
        $venvPython = Join-Path $RepoRoot ".venv\Scripts\python.exe"
        if (Test-Path $venvPython) {
            $PythonExe = $venvPython
        } else {
            $PythonExe = "python"
        }
    }

    $electronPkg = Get-Content (Join-Path $RepoRoot "electron\package.json") -Raw -Encoding UTF8 | ConvertFrom-Json
    $version = [string]$electronPkg.version
    if (-not $version) {
        throw "Could not read version from electron/package.json"
    }
    Write-Host "==> Building ZOIKit v$version release artifacts" -ForegroundColor Cyan

    if (-not $SkipFrontend) {
        Write-Host "`n[1/4] Building frontend (frontend/dist)..." -ForegroundColor Cyan
        pnpm --dir frontend run build
        if ($LASTEXITCODE -ne 0) { throw "Frontend build failed (exit $LASTEXITCODE)" }
    }

    if (-not $SkipBackend) {
        Write-Host "`n[2/4] Building standalone backend (PyInstaller)..." -ForegroundColor Cyan
        & $PythonExe -m PyInstaller --noconfirm --clean `
            --distpath (Join-Path $RepoRoot "packaging\dist") `
            --workpath (Join-Path $RepoRoot "packaging\build") `
            (Join-Path $RepoRoot "packaging\zoikit-backend.spec")
        if ($LASTEXITCODE -ne 0) { throw "PyInstaller build failed (exit $LASTEXITCODE)" }
    }

    $backendExe = Join-Path $RepoRoot "packaging\dist\zoikit-backend\zoikit-backend.exe"
    if (-not (Test-Path $backendExe)) {
        throw "Expected standalone backend not found at $backendExe"
    }

    Write-Host "`n[3/4] Packaging Electron desktop app (NSIS installer + unpacked dir)..." -ForegroundColor Cyan
    $releaseDir = Join-Path $RepoRoot "release"
    if (Test-Path $releaseDir) {
        Remove-Item $releaseDir -Recurse -Force
    }
    pnpm --dir electron run dist
    if ($LASTEXITCODE -ne 0) { throw "electron-builder failed (exit $LASTEXITCODE)" }

    Write-Host "`n[4/4] Creating Portable ZIP and SHA256SUMS.txt..." -ForegroundColor Cyan
    $unpackedDir = Join-Path $releaseDir "win-unpacked"
    if (-not (Test-Path $unpackedDir)) {
        throw "Expected unpacked directory not found at $unpackedDir"
    }

    $portableFolderName = "ZOIKit-$version-win-x64-Portable"
    $stageRoot = Join-Path $releaseDir "_portable_stage"
    $stageTarget = Join-Path $stageRoot $portableFolderName
    New-Item -ItemType Directory -Path $stageTarget -Force | Out-Null
    Copy-Item -Path (Join-Path $unpackedDir "*") -Destination $stageTarget -Recurse -Force
    Set-Content -Path (Join-Path $stageTarget "portable.flag") -Value "Portable mode enabled: user data and vault are stored in .\ZOIKitData" -Encoding UTF8

    $portableZip = Join-Path $releaseDir "$portableFolderName.zip"
    if (Test-Path $portableZip) { Remove-Item $portableZip -Force }
    Compress-Archive -Path $stageTarget -DestinationPath $portableZip -CompressionLevel Optimal
    Remove-Item $stageRoot -Recurse -Force

    $setupExe = Join-Path $releaseDir "ZOIKit-$version-win-x64-Setup.exe"
    $artifacts = @($setupExe, $portableZip) | Where-Object { Test-Path $_ }
    $checksumLines = foreach ($file in $artifacts) {
        $hash = (Get-FileHash -Path $file -Algorithm SHA256).Hash.ToLowerInvariant()
        "$hash  $(Split-Path $file -Leaf)"
    }
    $checksumPath = Join-Path $releaseDir "SHA256SUMS.txt"
    Set-Content -Path $checksumPath -Value $checksumLines -Encoding ASCII

    Write-Host "`n==> Release build complete:" -ForegroundColor Green
    foreach ($file in ($artifacts + @($checksumPath))) {
        $sizeMb = [math]::Round((Get-Item $file).Length / 1MB, 2)
        Write-Host "  - $(Split-Path $file -Leaf) ($sizeMb MB)"
    }
} finally {
    Pop-Location
}
