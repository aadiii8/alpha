@echo off
setlocal
cd /d "%~dp0"

echo Stopping Alpha Demo Server...
if exist "demo-server.pid" (
  powershell -NoProfile -Command "$pidVal = Get-Content '%CD%\demo-server.pid' -ErrorAction SilentlyContinue; if ($pidVal) { Stop-Process -Id ([int]$pidVal) -Force -ErrorAction SilentlyContinue }"
  del /q "demo-server.pid" >nul 2>&1
)

powershell -NoProfile -Command "$conns = Get-NetTCPConnection -LocalPort 5000 -State Listen -ErrorAction SilentlyContinue; foreach ($c in $conns) { Stop-Process -Id $c.OwningProcess -Force -ErrorAction SilentlyContinue }"

node --env-file=server\.env -e "const u = new URL(process.env.DATABASE_URL); const h = u.hostname.replace(/^\[|\]$/g,'').toLowerCase(); process.exit(['localhost','127.0.0.1','::1'].includes(h) ? 0 : 2);" >nul 2>&1
if %ERRORLEVEL%==0 (
  where docker >nul 2>&1
  if %ERRORLEVEL%==0 (
    echo Stopping local PostgreSQL container ^(data volume preserved^)...
    docker compose --env-file server\.env stop
  )
)

echo Alpha demo stopped cleanly.
exit /b 0
