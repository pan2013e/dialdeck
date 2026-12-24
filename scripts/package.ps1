# Windows x64. Keep the native loader beside GNU binaries.
param([string]$Destination)
$ErrorActionPreference='Stop'
Push-Location (Split-Path $PSScriptRoot -Parent)
try {
    if (-not $Destination) { $Destination = Join-Path $PWD 'dist\DialDeck' }
    cargo build --release --locked
    if ($LASTEXITCODE) {throw 'Build failed'}
    $meta = cargo metadata --format-version 1 --locked --filter-platform x86_64-pc-windows-gnu | ConvertFrom-Json
    if ($LASTEXITCODE) {throw 'Metadata unavailable'}
    $release = Join-Path $meta.target_directory 'release'
    $loader = $meta.packages | Where-Object name -eq 'webview2-com-sys' | Select-Object -First 1
    $dll = Join-Path (Split-Path $loader.manifest_path -Parent) 'x64\WebView2Loader.dll'
    $signature = Get-AuthenticodeSignature -LiteralPath $dll
    if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'Microsoft Corporation') {
        throw 'WebView2 loader signature check failed'
    }
    Copy-Item -LiteralPath $dll -Destination $release -Force
    New-Item -ItemType Directory -Force -Path $Destination | Out-Null
    Copy-Item -LiteralPath "$release\dialdeck.exe","$release\WebView2Loader.dll",'README.md' -Destination $Destination -Force
    $test = Start-Process -FilePath "$Destination\dialdeck.exe" -ArgumentList '--smoke-test' -WorkingDirectory $PWD -WindowStyle Hidden -PassThru -Wait
    if ($test.ExitCode) {throw "App smoke test failed with exit code $($test.ExitCode)"}
    $result = Get-Content -Raw -Encoding UTF8 target\selftest\smoke.txt | ConvertFrom-Json
    if ($result.actions -ne 6 -or $result.profiles -ne 4 -or $result.preview.keys[0] -ne 'Ctrl+Shift+G') {throw 'App smoke test failed'}
    $result | ConvertTo-Json -Depth 5
} finally {
    Pop-Location
}
