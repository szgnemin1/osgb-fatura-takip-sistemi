@echo off
set NODE_SKIP_PLATFORM_CHECK=1
start "Fatura Takip" cmd /k "cd /d ""%~dp0"" && set NODE_SKIP_PLATFORM_CHECK=1 && node server.js"
start "Tetkik Takip" cmd /k "cd /d ""%~dp0osgb-tetkik-takip"" && set NODE_SKIP_PLATFORM_CHECK=1 && node dist/server.cjs"
start "OSGB CRM Portal" cmd /k "cd /d ""%~dp0..\crm"" && set NODE_SKIP_PLATFORM_CHECK=1 && node dist/server.cjs"
