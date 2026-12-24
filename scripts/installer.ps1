param([string] $MakeNSIS='makensis.exe')
$ErrorActionPreference='Stop'
Push-Location (Split-Path $PSScriptRoot -Parent)
try {
    & "$PSScriptRoot\package.ps1"
    & $MakeNSIS /INPUTCHARSET UTF8 scripts\dialdeck.nsi
    if ($LASTEXITCODE) {throw 'NSIS failed'}
} finally {
    Pop-Location
}
