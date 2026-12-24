; Prompt 175 (spec Rev 277 FA-2) - BlotStudio in Windows' `Open with` list, NEVER as the default, for the ordinary images it imports and the raw types that
; are also other programs' types. electron-builder's own `fileAssociations` (electron-builder.yml) is used ONLY for the types BlotStudio becomes the default
; for: its NSIS macro APP_ASSOCIATE writes `Software\Classes\.<ext>` (default value) = the app's class, which makes the app the default handler.
; Here: one class (BlotStudio.OpenWith) and, per extension, a value under `Software\Classes\.<ext>\OpenWithProgids` - the `.<ext>` default value (the
; current default program) is never read or written. `.inf` and `.g2i` are never registered. The list must match src/shared/fileAssociations.ts
; (OPEN_WITH_ONLY_EXTENSIONS; checked by scripts/verify-open-from-windows.ts). SHELL_CONTEXT = per user or per machine, as the user installed.

!macro bsOpenWith EXT
  WriteRegStr SHELL_CONTEXT "Software\Classes\.${EXT}\OpenWithProgids" "BlotStudio.OpenWith" ""
!macroend

!macro bsNotOpenWith EXT
  DeleteRegValue SHELL_CONTEXT "Software\Classes\.${EXT}\OpenWithProgids" "BlotStudio.OpenWith"
!macroend

!macro customInstall
  WriteRegStr SHELL_CONTEXT "Software\Classes\BlotStudio.OpenWith" "" "BlotStudio image"
  WriteRegStr SHELL_CONTEXT "Software\Classes\BlotStudio.OpenWith\DefaultIcon" "" "$appExe,0"
  WriteRegStr SHELL_CONTEXT "Software\Classes\BlotStudio.OpenWith\shell\open" "" "Open with BlotStudio"
  WriteRegStr SHELL_CONTEXT "Software\Classes\BlotStudio.OpenWith\shell\open\command" "" '"$appExe" "%1"'
  !insertmacro bsOpenWith "tif"
  !insertmacro bsOpenWith "tiff"
  !insertmacro bsOpenWith "png"
  !insertmacro bsOpenWith "jpg"
  !insertmacro bsOpenWith "jpeg"
  !insertmacro bsOpenWith "svg"
  !insertmacro bsOpenWith "img"
  !insertmacro bsOpenWith "set"
  !insertmacro bsOpenWith "zip"
  System::Call 'shell32::SHChangeNotify(i, i, i, i) v (0x08000000, 0, 0, 0)'
!macroend

!macro customUnInstall
  !insertmacro bsNotOpenWith "tif"
  !insertmacro bsNotOpenWith "tiff"
  !insertmacro bsNotOpenWith "png"
  !insertmacro bsNotOpenWith "jpg"
  !insertmacro bsNotOpenWith "jpeg"
  !insertmacro bsNotOpenWith "svg"
  !insertmacro bsNotOpenWith "img"
  !insertmacro bsNotOpenWith "set"
  !insertmacro bsNotOpenWith "zip"
  DeleteRegKey SHELL_CONTEXT "Software\Classes\BlotStudio.OpenWith"
  System::Call 'shell32::SHChangeNotify(i, i, i, i) v (0x08000000, 0, 0, 0)'
!macroend
