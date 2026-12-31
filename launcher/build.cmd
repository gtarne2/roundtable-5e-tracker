@echo off
setlocal
set "AURORA_LAUNCHER_DIR=%~dp0"
if defined CARGO_TARGET_DIR (
    for %%I in ("%CARGO_TARGET_DIR%\release") do set "AURORA_RELEASE_DIR=%%~fI"
) else (
    for %%I in ("%AURORA_LAUNCHER_DIR%..\target\release") do set "AURORA_RELEASE_DIR=%%~fI"
)
set "AURORA_OUTPUT_DIR=%AURORA_RELEASE_DIR%"
if not "%~1"=="" set "AURORA_OUTPUT_DIR=%~f1"
if not exist "%AURORA_OUTPUT_DIR%\" mkdir "%AURORA_OUTPUT_DIR%" || exit /b 1
for %%F in (combat-sheet.exe aurora-party.exe) do (
    if not exist "%AURORA_RELEASE_DIR%\%%F" (
        echo Build both helpers with cargo build --release --bins first.
        exit /b 1
    )
    if /I not "%AURORA_OUTPUT_DIR%"=="%AURORA_RELEASE_DIR%" copy /Y "%AURORA_RELEASE_DIR%\%%F" "%AURORA_OUTPUT_DIR%\%%F" >nul || exit /b 1
)
for %%F in (SRD-5.1-NOTICES.txt SRD-5.2.1-NOTICES.txt) do (
    copy /Y "%AURORA_LAUNCHER_DIR%..\content\monster-packs\%%F" "%AURORA_OUTPUT_DIR%\%%F" >nul || exit /b 1
)
copy /Y "%AURORA_LAUNCHER_DIR%..\content\rules\SRD-RULES-NOTICES.txt" "%AURORA_OUTPUT_DIR%\SRD-RULES-NOTICES.txt" >nul || exit /b 1
copy /Y "%AURORA_LAUNCHER_DIR%..\THIRD-PARTY-NOTICES.txt" "%AURORA_OUTPUT_DIR%\THIRD-PARTY-NOTICES.txt" >nul || exit /b 1
copy /Y "%AURORA_LAUNCHER_DIR%..\LICENSE" "%AURORA_OUTPUT_DIR%\LICENSE.txt" >nul || exit /b 1
node "%AURORA_LAUNCHER_DIR%..\tools\build-combat-scenes.cjs" || exit /b 1
"%SystemRoot%\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:winexe /win32icon:"%AURORA_LAUNCHER_DIR%icon\roundtable.ico" /resource:"%AURORA_LAUNCHER_DIR%icon\roundtable.ico",roundtable.ico /resource:"%AURORA_LAUNCHER_DIR%..\target\tmp\combat-scenes.html",combat-scenes.html /optimize+ /out:"%AURORA_OUTPUT_DIR%\Roundtable 5e Tracker.exe" /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:System.Web.Extensions.dll /resource:"%AURORA_LAUNCHER_DIR%..\src\combat\party.js",party.js /resource:"%AURORA_LAUNCHER_DIR%..\src\combat\rule-words.js",rule-words.js /resource:"%AURORA_LAUNCHER_DIR%..\src\combat\table-rules.js",table-rules.js /resource:"%AURORA_LAUNCHER_DIR%..\src\combat\space-key.js",space-key.js /resource:"%AURORA_LAUNCHER_DIR%dm-dashboard.html",dm-dashboard.html /resource:"%AURORA_LAUNCHER_DIR%dm-dashboard.js",dm-dashboard.js /resource:"%AURORA_LAUNCHER_DIR%table-talk.js",table-talk.js /resource:"%AURORA_LAUNCHER_DIR%dm-microphone.js",dm-microphone.js /resource:"%AURORA_LAUNCHER_DIR%dm-recording.js",dm-recording.js /resource:"%AURORA_LAUNCHER_DIR%dm-voice.js",dm-voice.js /resource:"%AURORA_LAUNCHER_DIR%dm-initiative.js",dm-initiative.js /resource:"%AURORA_LAUNCHER_DIR%dm-monsters.js",dm-monsters.js /resource:"%AURORA_LAUNCHER_DIR%dm-monster-assist.js",dm-monster-assist.js /resource:"%AURORA_LAUNCHER_DIR%dm-monster-actions.js",dm-monster-actions.js /resource:"%AURORA_LAUNCHER_DIR%dm-reminders.js",dm-reminders.js /resource:"%AURORA_LAUNCHER_DIR%dm-table.js",dm-table.js /resource:"%AURORA_LAUNCHER_DIR%dm-maps.js",dm-maps.js /resource:"%AURORA_LAUNCHER_DIR%dm-practice.js",dm-practice.js /resource:"%AURORA_LAUNCHER_DIR%dm-rules.js",dm-rules.js /resource:"%AURORA_LAUNCHER_DIR%..\src\combat\rules-search.js",rules-search.js /resource:"%AURORA_LAUNCHER_DIR%..\src\combat\rules-search.css",rules-search.css /resource:"%AURORA_LAUNCHER_DIR%dm-dashboard.css",dm-dashboard.css /resource:"%AURORA_LAUNCHER_DIR%..\src\combat\fonts.css",fonts.css /resource:"%AURORA_LAUNCHER_DIR%..\src\combat\theme.css",theme.css "%AURORA_LAUNCHER_DIR%TrackerLauncher.cs" "%AURORA_LAUNCHER_DIR%RefreshBridge.cs" "%AURORA_LAUNCHER_DIR%PartySession.cs" "%AURORA_LAUNCHER_DIR%CharacterForm.cs"
exit /b %errorlevel%
