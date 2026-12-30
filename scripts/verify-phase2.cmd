@echo off
rem ---------------------------------------------------------------------------
rem  CodeFlow - run every check and keep the logs.
rem
rem  Usage, from anywhere:   D:\Codefloww\scripts\verify-phase2.cmd
rem
rem  Rebuilds the sandbox images first, because the live Docker tests refuse to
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

echo [1/9] docker info
docker info > "%OUT%\docker-info.txt" 2>&1
>> "%OUT%\summary.txt" echo docker-info      exit %ERRORLEVEL%

echo [2/9] rebuilding the Python sandbox image
docker build -f backend/Dockerfile.sandbox -t codeflow-sandbox:2 . > "%OUT%\docker-build.txt" 2>&1
>> "%OUT%\summary.txt" echo docker-build     exit %ERRORLEVEL%

echo [3/9] building the JavaScript, Java, C and C++ sandbox images
rem  The backend keeps a language disabled until its image exists, and the live
rem  language tests in step 4 skip (and say so) for any image that failed here.
docker build -f backend/Dockerfile.sandbox-javascript -t codeflow-sandbox-javascript:1 . > "%OUT%\docker-build-javascript.txt" 2>&1
>> "%OUT%\summary.txt" echo build-javascript exit %ERRORLEVEL%
docker build -f backend/Dockerfile.sandbox-java -t codeflow-sandbox-java:1 . > "%OUT%\docker-build-java.txt" 2>&1
>> "%OUT%\summary.txt" echo build-java       exit %ERRORLEVEL%
docker build -f backend/Dockerfile.sandbox-c -t codeflow-sandbox-c:3 . > "%OUT%\docker-build-c.txt" 2>&1
>> "%OUT%\summary.txt" echo build-c          exit %ERRORLEVEL%
docker build -f backend/Dockerfile.sandbox-cpp -t codeflow-sandbox-cpp:4 . > "%OUT%\docker-build-cpp.txt" 2>&1
>> "%OUT%\summary.txt" echo build-cpp        exit %ERRORLEVEL%

echo [4/9] backend tests, including the live Docker security tests
pushd "%ROOT%\backend"
"%PY%" -m pytest -v -rs --junitxml="%OUT%\backend-junit.xml" > "%OUT%\backend-tests.txt" 2>&1
>> "%OUT%\summary.txt" echo backend-tests    exit %ERRORLEVEL%
popd

echo [5/9] recorder tests
"%PY%" -m unittest discover -s tools\trace-recorder\tests -v > "%OUT%\recorder-tests.txt" 2>&1
>> "%OUT%\summary.txt" echo recorder-tests   exit %ERRORLEVEL%

echo [6/9] JavaScript, Java, C and C++ tracer tests
rem  These need node, javac and gdb on a POSIX host, so on Windows they report
rem  themselves as skipped. The live checks of the same tracers inside their
rem  sandbox images are part of step 4.
"%PY%" -m unittest discover -s tools\tracers\tests -v > "%OUT%\tracer-tests.txt" 2>&1
>> "%OUT%\summary.txt" echo tracer-tests     exit %ERRORLEVEL%

pushd "%ROOT%\frontend"
echo [7/9] frontend logic tests
call npm test > "%OUT%\frontend-tests.txt" 2>&1
>> "%OUT%\summary.txt" echo frontend-tests   exit %ERRORLEVEL%

echo [8/9] frontend type check
call npm run typecheck > "%OUT%\frontend-typecheck.txt" 2>&1
>> "%OUT%\summary.txt" echo frontend-types   exit %ERRORLEVEL%

echo [9/9] frontend production build
call npm run build > "%OUT%\frontend-build.txt" 2>&1
>> "%OUT%\summary.txt" echo frontend-build   exit %ERRORLEVEL%
popd

>> "%OUT%\summary.txt" echo finished %DATE% %TIME%
echo.
type "%OUT%\summary.txt"
echo.
echo Logs are in %OUT%
endlocal
