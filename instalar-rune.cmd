@echo off
rem RUNE - deixa o comando RUNE funcionando em qualquer pasta do cmd.
rem Uso: clique duas vezes neste arquivo (ou rode de dentro da pasta do RUNE).
setlocal
cd /d "%~dp0"
echo.
echo  Instalando o RUNE...
echo.
where node >nul 2>nul
if errorlevel 1 (
  echo  [erro] Node.js nao encontrado. Instala o Node 20+ em https://nodejs.org e roda de novo.
  pause
  exit /b 1
)
call npm install
if errorlevel 1 goto :falhou
call npm run build
if errorlevel 1 goto :falhou
call npm link
if errorlevel 1 goto :falhou
echo.
echo  Pronto! Agora abre um cmd novo, em qualquer pasta, e digita:
echo.
echo      RUNE
echo.
echo  Ele abre a TUI e pergunta se quer abrir tambem a versao web.
echo  Outros jeitos:  RUNE ui   (so a web)   RUNE --help
echo.
pause
exit /b 0
:falhou
echo.
echo  [erro] Alguma etapa falhou - ve a mensagem acima.
pause
exit /b 1
