@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0"

echo ====================================================
echo   Alpha RAG Knowledge Assistant - Demo Launcher
echo ====================================================

if not exist "server\.env" (
  echo [ERROR] server\.env not found. Copy server\.env.example to server\.env first.
  pause
  exit /b 1
)

node --env-file=server\.env -e "const u = new URL(process.env.DATABASE_URL); const h = u.hostname.replace(/^\[|\]$/g,'').toLowerCase(); process.exit(['localhost','127.0.0.1','::1'].includes(h) ? 0 : 2);" >nul 2>&1
set IS_LOCAL_DB=%ERRORLEVEL%

if "%IS_LOCAL_DB%"=="0" (
  where docker >nul 2>&1
  if !ERRORLEVEL!==0 (
    echo [1/4] Starting local PostgreSQL + pgvector container...
    docker compose --env-file server\.env up -d
    if errorlevel 1 (
      echo [ERROR] Docker failed to start. Make sure Docker Desktop is open and running.
      pause
      exit /b 1
    )
  ) else (
    echo [1/4] Docker not found, checking for local PostgreSQL service...
    powershell -NoProfile -Command "if (Get-Service *postgres* -ErrorAction SilentlyContinue | Where-Object {$_.Status -eq 'Running'}) { exit 0 } else { exit 1 }"
    if errorlevel 1 (
      echo [ERROR] Neither Docker Desktop nor a running PostgreSQL service was found.
      echo         Use Neon DATABASE_URL in server\.env or install Docker Desktop.
      pause
      exit /b 1
    )
  )
) else (
  echo [1/4] Remote DATABASE_URL detected ^(Neon^); skipping local Docker step...
)

echo [2/4] Waiting for database and verifying schema...
set DB_READY=0
for /L %%i in (1,1,15) do (
  call npm --prefix server run db:migrate >nul 2>&1
  if !ERRORLEVEL!==0 (
    set DB_READY=1
    goto :db_ok
  )
  timeout /t 2 /nobreak >nul
)
:db_ok
if "%DB_READY%"=="0" (
  echo [ERROR] Database did not become ready. Check server\.env DATABASE_URL and run: npm --prefix server run db:migrate
  pause
  exit /b 1
)

if not exist "server\node_modules" (
  echo [3/4] Installing backend dependencies...
  call npm --prefix server install || goto :fail
)

if not exist "client\dist\index.html" (
  echo [3/4] Building React frontend bundle...
  if not exist "client\node_modules" call npm --prefix client install || goto :fail
  call npm --prefix client run build || goto :fail
) else (
  echo [3/4] Built frontend bundle found in client\dist.
)

echo [4/4] Starting Alpha server in production mode ^(http://localhost:5000^)...
powershell -NoProfile -Command "$env:NODE_ENV='production'; $env:ACCESS_KEY=''; $p = Start-Process -FilePath 'node' -ArgumentList '--env-file-if-exists=.env','src/index.js' -WorkingDirectory '%CD%\server' -WindowStyle Minimized -PassThru; Set-Content -Path '%CD%\demo-server.pid' -Value $p.Id"

set APP_READY=0
for /L %%i in (1,1,20) do (
  powershell -NoProfile -Command "try { $r = Invoke-WebRequest -UseBasicParsing -Uri 'http://localhost:5000/health' -TimeoutSec 2; if ($r.StatusCode -eq 200) { exit 0 } else { exit 1 } } catch { exit 1 }"
  if !ERRORLEVEL!==0 (
    set APP_READY=1
    goto :app_ok
  )
  timeout /t 1 /nobreak >nul
)
:app_ok
if "%APP_READY%"=="0" (
  echo [ERROR] Server started but http://localhost:5000/health did not respond in time.
  pause
  exit /b 1
)

echo Opening http://localhost:5000 ...
start "" "http://localhost:5000"
echo Alpha demo is running! Run stop-demo.bat when finished.
exit /b 0

:fail
echo [ERROR] Build or dependency install failed.
pause
exit /b 1
