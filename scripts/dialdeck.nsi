Unicode true
RequestExecutionLevel user
SetCompressor /SOLID lzma
SetCompressorDictSize 16
!include "MUI2.nsh"
!include "LogicLib.nsh"
Name "DialDeck"
OutFile "..\dist\DialDeck-Setup-0.2.5-x64.exe"
InstallDir "$LOCALAPPDATA\Programs\DialDeck"
!define PRODUCT "Software\Microsoft\Windows\CurrentVersion\Uninstall\DialDeck"
!define MUI_ICON "dialdeck.ico"
!define MUI_UNICON "dialdeck.ico"
!define MUI_FINISHPAGE_RUN "$INSTDIR\dialdeck.exe"
!define MUI_FINISHPAGE_RUN_NOTCHECKED
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "SimpChinese"

LangString busy ${LANG_ENGLISH} "Quit DialDeck from its tray menu before continuing."
LangString busy ${LANG_SIMPCHINESE} "请从系统托盘退出 DialDeck，再继续安装或卸载。"
!macro guard
  FindWindow $0 "" "DialDeck"
  ${If} $0 != 0
    MessageBox MB_OK|MB_ICONEXCLAMATION "$(busy)" /SD IDOK
    SetErrorLevel 2
    Abort
  ${EndIf}
!macroend
Function .onInit
  !insertmacro guard
FunctionEnd
Function un.onInit
  !insertmacro guard
FunctionEnd
Section
  SetShellVarContext current
  SetOutPath "$INSTDIR"
  File "..\dist\v025\dialdeck.exe"
  File "..\dist\v025\WebView2Loader.dll"
  File "..\dist\v025\NOTICES.txt"
  File "..\dist\v025\README.md"
  File "dialdeck.ico"
  SetOutPath "$INSTDIR\docs"
  File "..\dist\v025\docs\API.md"
  File "..\dist\v025\docs\RUST.md"
  SetOutPath "$INSTDIR\examples"
  File "..\examples\portable.json"
  SetOutPath "$INSTDIR"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\DialDeck.lnk" "$INSTDIR\dialdeck.exe" "" "$INSTDIR\dialdeck.ico"
  WriteRegStr HKCU "${PRODUCT}" "DisplayName" "DialDeck"
  WriteRegStr HKCU "${PRODUCT}" "DisplayVersion" "0.2.5"
  WriteRegStr HKCU "${PRODUCT}" "DisplayIcon" "$INSTDIR\dialdeck.ico"
  WriteRegStr HKCU "${PRODUCT}" "UninstallString" '$\"$INSTDIR\Uninstall.exe$\"'
  WriteRegStr HKCU "${PRODUCT}" "URLInfoAbout" "https://github.com/pan2013e/dialdeck"
  WriteRegDWORD HKCU "${PRODUCT}" "NoModify" 1
  WriteRegDWORD HKCU "${PRODUCT}" "NoRepair" 1
SectionEnd
Section "Uninstall"
  SetShellVarContext current
  Delete "$SMPROGRAMS\DialDeck.lnk"
  Delete "$INSTDIR\dialdeck.exe"
  Delete "$INSTDIR\WebView2Loader.dll"
  Delete "$INSTDIR\README.md"
  Delete "$INSTDIR\docs\API.md"
  Delete "$INSTDIR\docs\RUST.md"
  Delete "$INSTDIR\examples\portable.json"
  RMDir "$INSTDIR\docs"
  RMDir "$INSTDIR\examples"
  Delete "$INSTDIR\NOTICES.txt"
  Delete "$INSTDIR\dialdeck.ico"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "${PRODUCT}"
SectionEnd
