!include "FileFunc.nsh"

!macro customInit
  SetSilent silent
!macroend

!macro customCheckAppRunning
  !ifdef BUILD_UNINSTALLER
    ; The brand window handles a running app when users open it manually.
    ${GetParameters} $R0
    ${GetOptions} $R0 "/S" $R1
    ${If} ${Errors}
      Return
    ${EndIf}
  !endif
  StrCpy $1 0
  !ifndef BUILD_UNINSTALLER
    ; The desktop hands off an update as it exits after saving its state.
    ${If} ${isUpdated}
      StrCpy $1 100
    ${EndIf}
  !endif
  ${Do}
    ${nsProcess::FindProcess} "${APP_EXECUTABLE_FILENAME}" $0
    ${If} $0 != 0
      ${ExitDo}
    ${EndIf}
    ${If} $1 == 0
      SetErrorLevel 10
      Quit
    ${EndIf}
    Sleep 200
    IntOp $1 $1 - 1
  ${Loop}
  !ifndef BUILD_UNINSTALLER
    Call TopolumiaCheckDestination
  !endif
!macroend

!macro customInstall
  ${StdUtils.GetParameter} $0 "desktop-shortcut" ""
  ${If} ${isNoDesktopShortcut}
    ${If} $registeredDirectory != ""
      WinShell::UninstShortcut "$newDesktopLink"
      Delete "$newDesktopLink"
    ${EndIf}
  ${ElseIf} $0 == "1"
  ${OrIf} $registeredDirectory == ""
    CreateShortCut "$newDesktopLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
    WinShell::SetLnkAUMI "$newDesktopLink" "${APP_ID}"
  ${EndIf}
!macroend

!macro customUnInstall
  ${IfNot} ${isKeepShortcuts}
    WinShell::UninstShortcut "$oldDesktopLink"
    Delete "$oldDesktopLink"
  ${EndIf}
!macroend

!macro customUnInit
  Call un.TopolumiaValidateInstallPath
  ${GetParameters} $R0
  ${GetOptions} $R0 "/S" $R1
  ${If} ${Errors}
    ; Use the same mutex as the installer while the interactive window is open.
    System::Call 'kernel32::CreateMutexW(p 0, i 1, w "${APP_GUID}")p.r0 ?e'
    Pop $1
    ${If} $0 == 0
    ${OrIf} $1 == 183
      SetErrorLevel 18
      Quit
    ${EndIf}
    InitPluginsDir
    SetOutPath "$PLUGINSDIR"
    File "/oname=topolumia-uninstall-ui.exe" "${BUILD_RESOURCES_DIR}\topolumia-uninstall-ui.exe"
    ClearErrors
    ExecWait '"$PLUGINSDIR\topolumia-uninstall-ui.exe" --uninstall' $0
    ${If} ${Errors}
      StrCpy $0 18
    ${EndIf}
    SetErrorLevel $0
    Quit
  ${EndIf}
!macroend

!macro customRemoveFiles
  SetOutPath $TEMP
  !insertmacro TopolumiaCheckPayloadDirectories
  ClearErrors
  !insertmacro TopolumiaDeletePayloadFiles
  ${If} ${Errors}
    SetErrorLevel 17
    Quit
  ${EndIf}
  Delete "$INSTDIR\\${UNINSTALL_FILENAME}"
  ${If} ${Errors}
    SetErrorLevel 17
    Quit
  ${EndIf}
  !insertmacro TopolumiaPrunePayloadDirectories
  RMDir "$INSTDIR"
  ClearErrors
!macroend

!macro customHeader
  !ifdef BUILD_UNINSTALLER
    SilentUnInstall silent
    !include "${BUILD_RESOURCES_DIR}\uninstall-files.nsh"

    Function un.TopolumiaCheckDirectory
      Pop $R0
      System::Call 'kernel32::GetFileAttributesW(w "$R0")i.r0'
      ${If} $0 != -1
        IntOp $0 $0 & 1040
        ${If} $0 != 16
          SetErrorLevel 17
          Quit
        ${EndIf}
      ${EndIf}
    FunctionEnd

    Function un.TopolumiaValidateInstallPath
      ReadRegStr $R1 HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
      StrCpy $0 "$INSTDIR" 2 1
      StrLen $1 "$INSTDIR"
      ${If} $R1 != $INSTDIR
      ${OrIf} $0 != ":\"
      ${OrIf} $1 <= 3
        SetErrorLevel 18
        Quit
      ${EndIf}
      System::Call 'kernel32::GetFullPathNameW(w "$INSTDIR", i ${NSIS_MAX_STRLEN}, w.r0, p 0)i.r1'
      ${If} $1 == 0
      ${OrIf} $1 >= ${NSIS_MAX_STRLEN}
      ${OrIf} $0 != $INSTDIR
        SetErrorLevel 18
        Quit
      ${EndIf}

      StrCpy $R1 "$INSTDIR"
      ${DoWhile} $R1 != ""
        Push $R1
        Call un.TopolumiaCheckDirectory
        ${GetParent} "$R1" $R1
        StrLen $0 $R1
        ${If} $0 <= 3
          ${ExitDo}
        ${EndIf}
      ${Loop}
    FunctionEnd
  !else
    Var registeredDirectory

    ; These checks also apply when an update runs the core directly.
    Function TopolumiaCheckDestination
      StrCpy $0 "$INSTDIR" 2 1
      ${If} $0 != ":\"
        SetErrorLevel 11
        Quit
      ${EndIf}
      System::Call 'kernel32::GetFullPathNameW(w "$INSTDIR", i ${NSIS_MAX_STRLEN}, w.r0, p 0)i.r1'
      ${If} $1 == 0
      ${OrIf} $1 >= ${NSIS_MAX_STRLEN}
        SetErrorLevel 11
        Quit
      ${EndIf}
      StrCpy $INSTDIR "$0"
      ${GetRoot} "$INSTDIR" $R0
      StrCpy $R0 "$R0\"
      System::Call 'kernel32::GetDriveTypeW(w "$R0")i.r0'
      ${If} $0 != 2
      ${AndIf} $0 != 3
        SetErrorLevel 11
        Quit
      ${EndIf}
      ${If} $INSTDIR == $R0
        SetErrorLevel 11
        Quit
      ${EndIf}
      StrCpy $0 "$PROFILE\.topolumia\"
      StrLen $1 "$0"
      StrCpy $2 "$INSTDIR\" $1
      ${If} $0 == $2
        SetErrorLevel 11
        Quit
      ${EndIf}
      StrCpy $0 "$APPDATA\topolumia\"
      StrLen $1 "$0"
      StrCpy $2 "$INSTDIR\" $1
      ${If} $0 == $2
        SetErrorLevel 11
        Quit
      ${EndIf}

      ReadRegStr $registeredDirectory HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
      ${If} ${isUpdated}
      ${AndIf} $registeredDirectory == ""
        SetErrorLevel 14
        Quit
      ${EndIf}
      ${If} $registeredDirectory != ""
      ${AndIf} $INSTDIR != $registeredDirectory
        SetErrorLevel 14
        Quit
      ${EndIf}

      System::Call 'kernel32::GetFileAttributesW(w "$INSTDIR")i.r0'
      ${If} $0 != -1
        IntOp $1 $0 & 16
        ${If} $1 == 0
          SetErrorLevel 11
          Quit
        ${EndIf}
        ${If} $registeredDirectory == ""
          FindFirst $0 $1 "$INSTDIR\*"
          ${DoWhile} $1 != ""
            ${If} $1 != "."
            ${AndIf} $1 != ".."
              FindClose $0
              SetErrorLevel 11
              Quit
            ${EndIf}
            FindNext $0 $1
          ${Loop}
          FindClose $0
        ${EndIf}
      ${EndIf}

      ; Reject directory junctions and symbolic links in the install tree's path.
      StrCpy $R1 "$INSTDIR"
      StrCpy $R2 ""
      ${DoWhile} $R1 != ""
        ${If} $R1 == $R0
          ${ExitDo}
        ${EndIf}
        System::Call 'kernel32::GetFileAttributesW(w "$R1")i.r0'
        ${If} $0 != -1
          IntOp $1 $0 & 1040
          ${If} $1 != 16
            SetErrorLevel 11
            Quit
          ${EndIf}
          ${If} $R2 == ""
            StrCpy $R2 "$R1"
          ${EndIf}
        ${EndIf}
        ${GetParent} "$R1" $R1
        StrLen $1 "$R1"
        ${If} $1 <= 3
          ${ExitDo}
        ${EndIf}
      ${Loop}
      ${If} $R2 == ""
        StrCpy $R2 "$R0"
      ${EndIf}
      System::Call 'kernel32::GetDiskFreeSpaceExW(w "$R2", *l.r1, p 0, p 0)i.r2'
      ${If} $2 == 0
        SetErrorLevel 12
        Quit
      ${EndIf}
      System::Int64Op $1 / 1024
      Pop $1
      System::Int64Op $1 < ${APP_64_UNPACKED_SIZE}
      Pop $0
      ${If} $0 != 0
        SetErrorLevel 13
        Quit
      ${EndIf}
      ClearErrors
      GetTempFileName $0 "$R2"
      ${If} ${Errors}
        SetErrorLevel 12
        Quit
      ${EndIf}
      Delete "$0"
    FunctionEnd
  !endif
!macroend
