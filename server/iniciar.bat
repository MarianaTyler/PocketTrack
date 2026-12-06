@echo off
REM Inicia el servidor GraphQL. La primera vez instala las dependencias.
chcp 65001 >nul
cd /d %~dp0
if not exist node_modules (
  echo Instalando dependencias, tarda un momento...
  call npm install
)
if not exist .env copy .env.example .env >nul
call npm start
pause
