@echo off
chcp 65001 >nul
title Finanzas familiares
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Falta instalar Node.js. Descarga la version LTS desde https://nodejs.org
  echo y vuelve a abrir este archivo.
  pause
  exit /b 1
)
node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>22||(a===22&&b>=13)?0:1)"
if errorlevel 1 (
  echo Tu version de Node.js es antigua. Instala la version LTS desde https://nodejs.org
  pause
  exit /b 1
)
start "" /min cmd /c "timeout /t 2 /nobreak >nul & start http://localhost:8420"
node --disable-warning=ExperimentalWarning server\index.js
pause
