# Windows x64. Keep the native loader beside GNU binaries.
param([string]$Destination, [switch]$RequirePad)
$ErrorActionPreference='Stop'
Push-Location (Split-Path $PSScriptRoot -Parent)
try {
    if (-not $Destination) { $Destination = Join-Path $PWD 'dist\v028' }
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
    $loaderTarget = Join-Path $release 'WebView2Loader.dll'
    if (!(Test-Path -LiteralPath $loaderTarget) -or (Get-FileHash -LiteralPath $loaderTarget).Hash -ne (Get-FileHash -LiteralPath $dll).Hash) {
        Copy-Item -LiteralPath $dll -Destination $release -Force
    }
    New-Item -ItemType Directory -Force -Path $Destination | Out-Null
    Copy-Item -LiteralPath "$release\dialdeck.exe","$release\WebView2Loader.dll",'ui\NOTICES.txt' -Destination $Destination -Force
    New-Item -ItemType Directory -Force -Path "$Destination\docs","$Destination\examples" | Out-Null
    # Link to screenshots so the text manual stays available without embedding image assets.
    foreach ($file in 'README.md', 'docs/API.md') {
        $text = Get-Content -Raw -Encoding UTF8 -LiteralPath $file
        $text = $text -replace '!\[([^\]]+)\]\((?:docs/)?screenshots/([^)]+)\)', '[$1 ↗](https://github.com/pan2013e/dialdeck/blob/main/docs/screenshots/$2)'
        $text = $text.Replace('](.agents/', '](https://github.com/pan2013e/dialdeck/blob/main/.agents/')
        Set-Content -Encoding utf8NoBOM -LiteralPath (Join-Path $Destination $file) -Value $text
    }
    $notes = (Get-Content -Raw -Encoding UTF8 docs\RUST.md).Replace('](../src/', '](https://github.com/pan2013e/dialdeck/blob/main/src/')
    Set-Content -Encoding utf8NoBOM -LiteralPath "$Destination\docs\RUST.md" -Value $notes
    Copy-Item -LiteralPath 'examples\portable.json' -Destination "$Destination\examples" -Force
    foreach ($width in 1080, 840) {
        $options = if ($width -eq 840) { '--smoke-test --compact' } else { '--smoke-test' }
        $test = Start-Process -FilePath "$Destination\dialdeck.exe" -ArgumentList $options -WorkingDirectory $PWD -WindowStyle Hidden -PassThru -Wait
        if ($test.ExitCode) {throw "App smoke test failed with exit code $($test.ExitCode)"}
        $result = Get-Content -Raw -Encoding UTF8 target\selftest\smoke.txt | ConvertFrom-Json
        if ($RequirePad -and ($result.slots -ne 25 -or $result.error)) {
            throw "USB probe failed at width $width. $($result.error)"
        }
        if ([Math]::Abs($result.width - $width) -gt 1 -or $result.actions -ne 6 -or
            $result.editorHeight -lt 110 -or $result.selectable -ne 'none' -or
            $result.overflow -or $result.alignmentError -gt 0.5 -or $result.templates -ne 16 -or !$result.autosaved -or $result.docs -lt 17 -or
            $result.preview.steps[0].value -ne 'Ctrl+Shift+G') {
            throw "App smoke test failed at width $width"
        }
        $result | ConvertTo-Json -Depth 5
    }
} finally {
    Pop-Location
}
