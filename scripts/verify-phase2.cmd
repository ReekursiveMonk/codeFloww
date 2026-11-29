@echo off
rem ---------------------------------------------------------------------------
rem  CodeFlow - run every check and keep the logs.
rem
rem  Usage, from anywhere:   D:\Codefloww\scripts\verify-phase2.cmd
rem
rem  Rebuilds the sandbox image first, because the live Docker tests refuse to
rem  run against an image built from older code. Each step's full output goes to
rem  test-results\<step>.txt and its exit code to test-results\summary.txt.
rem  A non-zero exit code means that step failed; read its log.
rem ---------------------------------------------------------------------------
setlocal
cd /d "%~dp0.."
set "ROOT=%CD%"
set "OUT=%ROOT%\test-results"
if not exist "%OUT%" mkdir "%OUT%"
set PYTHONUTF8=1
set "PY=python"
if exist "%ROOT%\backend\.venv\Scripts\python.exe" set "PY=%ROOT%\backend\.venv\Scripts\python.exe"

> "%OUT%\summary.txt" echo CodeFlow verification  %DATE% %TIME%
>> "%OUT%\summary.txt" echo python: %PY%

echo [1/7] docker info
docker info > "%OUT%\docker-info.txt" 2>&1
>> "%OUT%\summary.txt" echo docker-info      exit %ERRORLEVEL%

echo [2/7] rebuilding the sandbox image
docker build -f backend/Dockerfile.sandbox -t codeflow-sandbox:1 . > "%OUT%\docker-build.txt" 2>&1
>> "%OUT%\summary.txt" echo docker-build     exit %ERRORLEVEL%

echo [3/7] backend tests, including the live Docker security tests
pushd "%ROOT%\backend"
"%PY%" -m pytest -v -rs --junitxml="%OUT%\backend-junit.xml" > "%OUT%\backend-tests.txt" 2>&1
>> "%OUT%\summary.txt" echo backend-tests    exit %ERRORLEVEL%
popd

echo [4/7] recorder tests
"%PY%" -m unittest discover -s tools\trace-recorder\tests -v > "%OUT%\recorder-tests.txt" 2>&1
>> "%OUT%\summary.txt" echo recorder-tests   exit %ERRORLEVEL%

pushd "%ROOT%\frontend"
echo [5/7] frontend logic tests
call npm test > "%OUT%\frontend-tests.txt" 2>&1
>> "%OUT%\summary.txt" echo frontend-tests   exit %ERRORLEVEL%

echo [6/7] frontend type check
call npm run typecheck > "%OUT%\frontend-typecheck.txt" 2>&1
>> "%OUT%\summary.txt" echo frontend-types   exit %ERRORLEVEL%

echo [7/7] frontend production build
call npm run build > "%OUT%\frontend-build.txt" 2>&1
>> "%OUT%\summary.txt" echo frontend-build   exit %ERRORLEVEL%
popd

>> "%OUT%\summary.txt" echo finished %DATE% %TIME%
echo.
type "%OUT%\summary.txt"
echo.
echo Logs are in %OUT%
endlocal
