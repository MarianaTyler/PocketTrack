@echo off
REM Inicia el servicio del mapa (leafmap). La primera vez instala todo.
chcp 65001 >nul
set PYTHONUTF8=1
cd /d %~dp0
if not exist .venv (
  echo Creando entorno virtual e instalando dependencias, tarda unos minutos...
  python -m venv .venv
  call .venv\Scripts\activate
  python -m pip install --upgrade pip
  pip install -r requirements.txt
) else (
  call .venv\Scripts\activate
)
python map_server.py
pause
