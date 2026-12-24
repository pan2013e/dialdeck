# Windows x64. Keep the native loader beside GNU binaries.
param([string]$Destination)
$ErrorActionPreference='Stop'
Push-Location (Split-Path $PSScriptRoot -Parent)
try {
    if (-not $Destination) { $Destination = Join-Path $PWD 'dist\v020' }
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
    Copy-Item -LiteralPath "$release\dialdeck.exe","$release\WebView2Loader.dll",'README.md','ui\NOTICES.txt' -Destination $Destination -Force
    New-Item -ItemType Directory -Force -Path "$Destination\docs","$Destination\examples" | Out-Null
    Copy-Item -LiteralPath 'docs\API.md' -Destination "$Destination\docs" -Force
    Copy-Item -LiteralPath 'examples\portable.json' -Destination "$Destination\examples" -Force
    $test = Start-Process -FilePath "$Destination\dialdeck.exe" -ArgumentList '--smoke-test' -WorkingDirectory $PWD -WindowStyle Hidden -PassThru -Wait
    if ($test.ExitCode) {throw "App smoke test failed with exit code $($test.ExitCode)"}
    $result = Get-Content -Raw -Encoding UTF8 target\selftest\smoke.txt | ConvertFrom-Json
    if ($result.actions -ne 6 -or $result.editorHeight -lt 110 -or $result.selectable -ne 'none' -or $result.overflow -or $result.templates -lt 19 -or $result.docs -lt 15 -or $result.preview.steps[0].value -ne 'Ctrl+Shift+G') {throw 'App smoke test failed'}
    $result | ConvertTo-Json -Depth 5
} finally {
    Pop-Location
}
