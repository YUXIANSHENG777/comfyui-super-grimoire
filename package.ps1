# Super Grimoire (Rust) - build release package
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File .\package.ps1 [-SkipBuild] [-Offline]
param(
    [switch]$SkipBuild,
    [switch]$Offline
)
$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root

$cargoToml = Get-Content (Join-Path $root "Cargo.toml") -Raw
if ($cargoToml -notmatch '(?m)^version\s*=\s*"([^"]+)"') {
    throw "Cannot read version from Cargo.toml"
}
$ver = $Matches[1]
Write-Host "Version: $ver"

$exe = Join-Path $root "target\release\super-grimoire.exe"
if (-not $SkipBuild) {
    $cargoArgs = @("build", "--release")
    if ($Offline) { $cargoArgs += "--offline" }
    & cargo @cargoArgs
    if ($LASTEXITCODE -ne 0) { throw "cargo build failed ($LASTEXITCODE)" }
}
if (-not (Test-Path $exe)) {
    throw "Missing $exe (run without -SkipBuild first)"
}

$distRoot = Join-Path $root "dist"
$pkgName = "SuperGrimoire-Rust-v$ver"
$stage = Join-Path $distRoot $pkgName
if (Test-Path $stage) { Remove-Item -Recurse -Force $stage }
New-Item -ItemType Directory -Path $stage -Force | Out-Null

Copy-Item $exe (Join-Path $stage "super-grimoire.exe")
Copy-Item (Join-Path $root "start-rs.bat") (Join-Path $stage "start-rs.bat")
foreach ($dir in @("static", "data", "workflows")) {
    Copy-Item -Recurse (Join-Path $root $dir) (Join-Path $stage $dir)
}
foreach ($f in @("CHANGELOG.md", "README.md", "PROJECT_SUMMARY.md")) {
    $p = Join-Path $root $f
    if (Test-Path $p) { Copy-Item $p (Join-Path $stage $f) }
}
Get-ChildItem $root -File -Filter "*.txt" | ForEach-Object {
    Copy-Item $_.FullName (Join-Path $stage $_.Name)
}
# strip stray temp files if any
Get-ChildItem $stage -Recurse -File -ErrorAction SilentlyContinue |
    Where-Object { $_.Extension -in @(".tmp", ".log", ".db") -and $_.FullName -notlike "*\user_data\*" } |
    Remove-Item -Force -ErrorAction SilentlyContinue

$zip = Join-Path $distRoot "$pkgName.zip"
if (Test-Path $zip) { Remove-Item -Force $zip }
Compress-Archive -Path $stage -DestinationPath $zip -CompressionLevel Optimal

$hash = (Get-FileHash $zip -Algorithm SHA256).Hash
$sizeMb = [math]::Round((Get-Item $zip).Length / 1MB, 2)
Write-Host "Package: $zip"
Write-Host "Size   : $sizeMb MB"
Write-Host "SHA256 : $hash"
