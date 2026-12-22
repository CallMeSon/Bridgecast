; Extra NSIS code for the Tauri installer (bundle.windows.nsis.installerHooks in
; tauri.package.conf.json): the same step as build/installer.nsh of the Electron installer.
; Installs the NDI Runtime when it is missing, with build/install-ndi-runtime.ps1 (one script for
; both apps). The runtime is downloaded, never bundled. Exit codes of the script: 0 ok, 2 download
; failed, 3 signature invalid, 4 install failed. For 2-4 the user may continue without NDI; silent
; installs (/S) continue without asking (/SD IDYES).
; CAVEAT: POSTINSTALL runs AFTER the app files are copied, so `Abort` after the user answers No
; does NOT remove them (the user may uninstall). A per-user install runs as a standard user and the
; NDI Runtime installer needs admin, so a UAC prompt appears even under /S.

; Inside a macro ${__FILEDIR__} is the generated script's folder, so keep this one.
!define NDI_HOOK_DIR "${__FILEDIR__}"

!macro NSIS_HOOK_POSTINSTALL
  InitPluginsDir
  File "/oname=$PLUGINSDIR\install-ndi-runtime.ps1" "${NDI_HOOK_DIR}\..\..\..\build\install-ndi-runtime.ps1"
  DetailPrint "Downloading the NDI Runtime..."
  nsExec::ExecToLog '"powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "$PLUGINSDIR\install-ndi-runtime.ps1"'
  Pop $0
  ; "error" (could not start PowerShell) is treated as an install failure.
  StrCmp $0 "error" 0 +2
    StrCpy $0 "4"
  StrCmp $0 "0" ndi_done
  StrCmp $0 "2" ndi_download_failed
  StrCmp $0 "3" ndi_bad_signature
  MessageBox MB_YESNO|MB_ICONEXCLAMATION "The NDI Runtime could not be installed (code $0). Continue installing Bridgecast without NDI? The NDI output will not be available until the runtime is installed." /SD IDYES IDYES ndi_done
  Abort
  ndi_download_failed:
  MessageBox MB_YESNO|MB_ICONEXCLAMATION "The NDI Runtime could not be downloaded. Continue installing Bridgecast without NDI? The NDI output will not be available until the runtime is installed." /SD IDYES IDYES ndi_done
  Abort
  ndi_bad_signature:
  MessageBox MB_YESNO|MB_ICONEXCLAMATION "The downloaded NDI Runtime does not carry a valid Vizrt signature and was not installed. Continue installing Bridgecast without NDI? The NDI output will not be available." /SD IDYES IDYES ndi_done
  Abort
  ndi_done:
!macroend
