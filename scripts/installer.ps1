param([string] $MakeNSIS='makensis.exe', [switch]$RequirePad)
$ErrorActionPreference='Stop'
Push-Location (Split-Path $PSScriptRoot -Parent)
try {
    & "$PSScriptRoot\package.ps1" -RequirePad:$RequirePad
    & $MakeNSIS /INPUTCHARSET UTF8 scripts\dialdeck.nsi
    if ($LASTEXITCODE) {throw 'NSIS failed'}
} finally {
    Pop-Location
}
