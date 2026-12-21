@echo off
REM Copyright (c) 2026 Mehmet Emin Sezgin (szgn_emin) <m.e.sezgin04@gmail.com>. Lisans: PolyForm Noncommercial 1.0.0 - Kaynak kod aciktir; yazili izin olmadan satilamaz, ticari amacla kullanilamaz veya ucretli bir sisteme dahil edilemez.
chcp 65001 >nul
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0OSGB_Kur_ve_Guncelle.ps1" %*
set EXIT_CODE=%ERRORLEVEL%
if "%1"=="" (
    echo.
    pause
)
exit /b %EXIT_CODE%
