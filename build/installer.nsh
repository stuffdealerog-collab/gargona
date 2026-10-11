; Gargona Core installer hooks (electron-builder NSIS, one-click, per-user). Included by
; electron-builder.yml (nsis.include). Silent installs come from Gargona-Setup and from auto-updates.
; This file is included before electron-builder's own templates: code in Functions may only use the
; command-line defines (PRODUCT_FILENAME, BUILD_UNINSTALLER, …); macros expand later and may use all.

; ---------------------------------------------------------------------------------------------
; Install folder guard. Gargona only ever goes into a new or empty folder, or the folder of an earlier
; install (it holds the app's exe): updates and the uninstaller replace and remove the install folder's
; files. A folder with other files in it (/D=…\Documents\Gargona, a shared tools folder) gets a
; «${PRODUCT_FILENAME}» subfolder instead. Gargona-Setup applies the same rule (Installer.SafeTarget).
; ---------------------------------------------------------------------------------------------
!macro customInit
  Push $0
  Push $1
  Push $2
  StrCpy $2 0
  gargonaGuard:
    IfFileExists "$INSTDIR\${APP_EXECUTABLE_FILENAME}" gargonaGuardDone
    ClearErrors
    FindFirst $0 $1 "$INSTDIR\*.*"
  gargonaGuardNext:
    StrCmp $1 "" gargonaGuardEmpty
    StrCmp $1 "." gargonaGuardSkip
    StrCmp $1 ".." gargonaGuardSkip
    ; something else lives here
    FindClose $0
    StrCpy $INSTDIR "$INSTDIR\${PRODUCT_FILENAME}"
    IntOp $2 $2 + 1
    IntCmp $2 3 gargonaGuardDone gargonaGuard gargonaGuardDone
  gargonaGuardSkip:
    FindNext $0 $1
    Goto gargonaGuardNext
  gargonaGuardEmpty:
    FindClose $0
  gargonaGuardDone:
  Pop $2
  Pop $1
  Pop $0
!macroend

; ---------------------------------------------------------------------------------------------
; Close a running Gargona before files are replaced or removed (installer and uninstaller):
; build/close-gargona.ps1 sends WM_CLOSE to the windows of THIS install folder (the editor saves the
; open project), then stops what is left after 12 s (Claude's MCP bridges run Gargona.exe in node
; mode and have no window). Other copies of Gargona are never touched.
; The installer is a 32-bit program: the 64-bit PowerShell is reached through Sysnative.
; An interactive uninstall shows «Closing Gargona…» meanwhile (a silent one shows nothing).
; ---------------------------------------------------------------------------------------------
!macro customCheckAppRunning
  InitPluginsDir
  File /oname=$PLUGINSDIR\close-gargona.ps1 "${BUILD_RESOURCES_DIR}\close-gargona.ps1"
  StrCpy $1 "$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe"
  ${IfNot} ${FileExists} "$1"
    StrCpy $1 "$SYSDIR\WindowsPowerShell\v1.0\powershell.exe"
  ${EndIf}
  gargonaCloseApp:
  !ifdef BUILD_UNINSTALLER
    ${IfNot} ${Silent}
      !insertmacro gargonaBannerText $3
      Banner::show "$3"
    ${EndIf}
  !endif
  nsExec::Exec `"$1" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\close-gargona.ps1" -InstallDir "$INSTDIR"`
  Pop $0
  !ifdef BUILD_UNINSTALLER
    ${IfNot} ${Silent}
      Banner::destroy
    ${EndIf}
  !endif
  ${if} $0 == "error"
    ; No PowerShell: ask by name (current user only), then insist.
    nsExec::Exec `"$SYSDIR\cmd.exe" /C taskkill /IM "${APP_EXECUTABLE_FILENAME}" /FI "USERNAME eq %USERNAME%"`
    Pop $0
    Sleep 3000
    nsExec::Exec `"$SYSDIR\cmd.exe" /C taskkill /F /IM "${APP_EXECUTABLE_FILENAME}" /FI "USERNAME eq %USERNAME%"`
    Pop $0
    Sleep 500
  ${elseif} $0 != 0
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(appCannotBeClosed)" /SD IDCANCEL IDRETRY gargonaCloseApp
    SetErrorLevel 2
    Quit
  ${endif}
!macroend

; «Closing Gargona…» in the UI language (ru / uz / en; the uninstaller has no LangStrings of ours).
!macro gargonaBannerText VAR
  ${If} $LANGUAGE == 1049
    StrCpy ${VAR} "Закрываю ${PRODUCT_NAME}…"
  ${ElseIf} $LANGUAGE == 1091
    StrCpy ${VAR} "${PRODUCT_NAME} yopilmoqda…"
  ${Else}
    StrCpy ${VAR} "Closing ${PRODUCT_NAME}…"
  ${EndIf}
!macroend

; ---------------------------------------------------------------------------------------------
; Uninstall (not an update: updates run the old uninstaller with --updated):
;  · take this installation out of Claude Desktop and Claude Code (entries of another copy of Gargona
;    are left alone); when a running Claude Desktop may write the entry back, say so;
;  · an interactive uninstall offers to remove the downloaded tools (FFmpeg, speech engine, models —
;    up to several GB in <data>\components); a silent one keeps them;
;  · the updater's cached installer (%LOCALAPPDATA%\<name>-updater) goes.
; Projects (Documents\Gargona) and settings (~/.gargona) always stay.
; ---------------------------------------------------------------------------------------------
!macro customUnInstall
  ${ifNot} ${isUpdated}
    ; a person uninstalls (no /S on the command line). The one-click uninstaller turns itself silent after
    ; its «Are you sure?», so the questions below are shown without /SD (they would be skipped otherwise)
    ; and only in this case; a silent uninstall asks nothing and keeps the tools.
    ${GetParameters} $2
    ClearErrors
    ${GetOptions} $2 "/S" $3
    ${If} ${Errors}
      StrCpy $5 1
    ${Else}
      StrCpy $5 0
    ${EndIf}
    IfFileExists "$INSTDIR\${APP_EXECUTABLE_FILENAME}" 0 gargonaNoExe
      DetailPrint "Disconnecting Gargona from Claude..."
      ; exit 3: an entry was removed while Claude Desktop runs (it may write it back from memory)
      nsExec::ExecToLog /TIMEOUT=30000 `"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --unregister-claude`
      Pop $0
      ${If} $0 == 3
      ${AndIf} $5 == 1
        ${If} $LANGUAGE == 1049
          StrCpy $1 "Gargona удалена. Перезапустите Claude Desktop, чтобы она пропала из списка подключений."
        ${ElseIf} $LANGUAGE == 1091
          StrCpy $1 "Gargona oʻchirildi. Ulanishlar roʻyxatidan yoʻqolishi uchun Claude Desktopni qayta ishga tushiring."
        ${Else}
          StrCpy $1 "Gargona is removed. Restart Claude Desktop so it disappears from the connections list."
        ${EndIf}
        MessageBox MB_OK|MB_ICONINFORMATION "$1"
      ${EndIf}
      ; downloaded tools: only when a person uninstalls, and only after asking
      ${If} $5 == 1
        ${If} $LANGUAGE == 1049
          StrCpy $1 "Удалить и скачанные инструменты — FFmpeg, распознавание речи, модели (до нескольких ГБ)?$\r$\n$\r$\nПроекты и настройки останутся."
        ${ElseIf} $LANGUAGE == 1091
          StrCpy $1 "Yuklab olingan vositalar — FFmpeg, nutqni aniqlash, modellar (bir necha GB gacha) ham oʻchirilsinmi?$\r$\n$\r$\nLoyihalar va sozlamalar qoladi."
        ${Else}
          StrCpy $1 "Also remove the downloaded tools — FFmpeg, speech recognition, models (up to several GB)?$\r$\n$\r$\nYour projects and settings stay."
        ${EndIf}
        MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON1 "$1" IDNO gargonaKeepTools
          nsExec::ExecToLog /TIMEOUT=120000 `"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --remove-components`
          Pop $0
        gargonaKeepTools:
      ${EndIf}
    gargonaNoExe:
    ; the installer electron-updater cached for the next update (%LOCALAPPDATA%\<name>-updater)
    !ifdef APP_INSTALLER_STORE_FILE
      !ifndef GARGONA_UPDATER_DIR
        !searchparse "${APP_INSTALLER_STORE_FILE}" "" GARGONA_UPDATER_DIR "\"
      !endif
      RMDir /r "$LOCALAPPDATA\${GARGONA_UPDATER_DIR}"
    !endif
  ${endIf}
!macroend

; ---------------------------------------------------------------------------------------------
; Remove (or, for an update, move aside) only the Electron build's own files. electron-builder's default
; is RMDir /r of the whole install folder (and, on update, moving everything in it away): anything a user
; kept there — or a folder picked by mistake — would be lost. Here only the app's files go; the folder
; itself goes only when it is empty afterwards. An update is still atomic: if a file is busy, everything
; moved so far is put back and the update stops (the installer reports it, exit 2).
; ---------------------------------------------------------------------------------------------
!macro customRemoveFiles
  ${if} ${isUpdated}
    CreateDirectory "$PLUGINSDIR\old-install"
    StrCpy $R6 "move"
  ${else}
    StrCpy $R6 "delete"
  ${endif}
  ; two passes: renaming or deleting while a directory is enumerated may skip an entry
  Call un.gargonaRemoveOwn
  ${if} $R3 == 0
    Call un.gargonaRemoveOwn
  ${endif}
  ${if} $R3 != 0
    DetailPrint "File is busy, aborting: $R3"
    Call un.gargonaRestoreOwn
    Abort `Can't move "$R3" out of the way.`
  ${endif}
  SetOutPath $TEMP
  RMDir "$INSTDIR"
!macroend

!ifdef BUILD_UNINSTALLER
; $R2 = a name in $INSTDIR → $R4 = 1 when it belongs to the Electron build (exe, uninstaller, Chromium's
; *.dll / *.pak / *.bin, resources\, locales\ …), 0 for anything else.
Function un.gargonaOwn
  StrCpy $R4 1
  StrCmp $R2 "${PRODUCT_FILENAME}.exe" own
  StrCmp $R2 "Uninstall ${PRODUCT_FILENAME}.exe" own
  StrCmp $R2 "uninstallerIcon.ico" own
  StrCmp $R2 "resources" own
  StrCmp $R2 "locales" own
  StrCmp $R2 "swiftshader" own
  StrCmp $R2 "icudtl.dat" own
  StrCmp $R2 "version" own
  StrCmp $R2 "LICENSE.electron.txt" own
  StrCmp $R2 "LICENSES.chromium.html" own
  StrCmp $R2 "vk_swiftshader_icd.json" own
  StrCmp $R2 "debug.log" own
  StrCpy $R5 $R2 "" -4
  StrCmp $R5 ".dll" own
  StrCmp $R5 ".pak" own
  StrCmp $R5 ".bin" own
  StrCpy $R4 0
  own:
FunctionEnd

; $R6 = "move" (into $PLUGINSDIR\old-install) or "delete". $R3 = 0, or the item that could not be moved.
Function un.gargonaRemoveOwn
  StrCpy $R3 0
  ClearErrors
  FindFirst $R1 $R2 "$INSTDIR\*.*"
  loop:
    StrCmp $R2 "" break
    StrCmp $R2 "." next
    StrCmp $R2 ".." next
    Call un.gargonaOwn
    StrCmp $R4 1 0 next
    StrCmp $R6 "move" move
    IfFileExists "$INSTDIR\$R2\*.*" 0 isFile
      RMDir /r "$INSTDIR\$R2"
      Goto next
    isFile:
      Delete "$INSTDIR\$R2"
      Goto next
  move:
    ClearErrors
    Rename "$INSTDIR\$R2" "$PLUGINSDIR\old-install\$R2"
    IfErrors 0 next
    ; the old uninstaller runs from a copy, but never fail on itself
    StrCmp $R2 "Uninstall ${PRODUCT_FILENAME}.exe" next
    StrCpy $R3 "$INSTDIR\$R2"
    Goto break
  next:
    FindNext $R1 $R2
    Goto loop
  break:
  FindClose $R1
FunctionEnd

Function un.gargonaRestoreOwn
  ClearErrors
  FindFirst $R1 $R2 "$PLUGINSDIR\old-install\*.*"
  loop:
    StrCmp $R2 "" break
    StrCmp $R2 "." next
    StrCmp $R2 ".." next
    Rename "$PLUGINSDIR\old-install\$R2" "$INSTDIR\$R2"
  next:
    FindNext $R1 $R2
    Goto loop
  break:
  FindClose $R1
FunctionEnd
!endif
