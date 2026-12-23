# RUNE - publica este projeto no GitHub usando o login do Git deste PC.
# Uso (dentro da pasta do RUNE extraida):
#   powershell -ExecutionPolicy Bypass -File .\publicar.ps1
# Opcoes: -Tag v0.7.7   -Estrategia force   -Remoto <url>
# Padrao: tag da versao do package.json, merge do commit inicial sem force.
param(
    [string]$Remoto = 'https://github.com/theuslpszbr15/RUNE-harness.git',
    [string]$Tag = '',
    [ValidateSet('pull', 'force')]
    [string]$Estrategia = 'pull'
)

$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot

function Falhar([string]$Mensagem) {
    Write-Host ''
    Write-Host "[erro] $Mensagem" -ForegroundColor Red
    exit 1
}

function Rodar-Git {
    # $args (not a param block): git flags like -A/-m/-u must pass through
    # untouched instead of being parsed as parameters of this function.
    $Argumentos = [string[]]$args
    & git @Argumentos
    if ($LASTEXITCODE -ne 0) {
        Falhar "git $($Argumentos -join ' ') falhou (codigo $LASTEXITCODE). Veja a mensagem acima - se for login/identidade, corrija e rode de novo."
    }
}

function Saida-Git {
    $Argumentos = [string[]]$args
    $saida = & git @Argumentos 2>$null
    if ($LASTEXITCODE -ne 0) { return $null }
    return ($saida | Out-String).Trim()
}

Write-Host ''
Write-Host 'Publicando o RUNE no GitHub...'
Write-Host "Pasta: $PSScriptRoot"
Write-Host ''

if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
    Falhar 'Git nao encontrado. Instala o Git em https://git-scm.com/download/win e roda de novo.'
}
if (-not (Test-Path -LiteralPath 'package.json')) {
    Falhar 'package.json nao encontrado aqui. Roda o script de dentro da pasta do RUNE extraida (a que tem package.json, src e instalar-rune.cmd).'
}
$pacote = Get-Content -LiteralPath 'package.json' -Raw | ConvertFrom-Json
if ($pacote.name -ne 'rune') {
    Falhar "Esta pasta nao parece o RUNE (package.json name = '$($pacote.name)'). Nao publiquei nada."
}
$versao = [string]$pacote.version
if (-not $Tag) { $Tag = "v$versao" }
Write-Host "Versao: $versao  |  Tag: $Tag  |  Remoto: $Remoto"

# .gitignore precisa cobrir o que nunca sobe.
$ignorados = @('node_modules/', 'dist/', '.rune/')
$gitignore = ''
if (Test-Path -LiteralPath '.gitignore') { $gitignore = Get-Content -LiteralPath '.gitignore' -Raw }
$faltando = @($ignorados | Where-Object { $gitignore -notmatch [regex]::Escape($_) })
if ($faltando.Count -gt 0) {
    Add-Content -LiteralPath '.gitignore' -Value (($faltando -join "`n") + "`n")
    Write-Host ".gitignore completado com: $($faltando -join ', ')"
}

# Varredura de segredo: so nomes de arquivo no relatorio, nunca o valor.
$padroes = @(
    'bn-[A-Za-z0-9_-]{16,}',
    'sk-[A-Za-z0-9_-]{20,}',
    'ghp_[A-Za-z0-9]{20,}',
    'github_pat_[A-Za-z0-9_]{20,}',
    'AKIA[0-9A-Z]{16}',
    'BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY'
)
$suspeitos = @()
$arquivos = Get-ChildItem -Recurse -File -Force | Where-Object {
    $_.FullName -notmatch '\\(\.git|node_modules|dist|\.rune)\\' -and $_.Length -lt 2MB
}
foreach ($arquivo in $arquivos) {
    if ($arquivo.Name -match '^\.env(\..+)?$' -or $arquivo.Name -match '\.(pem|key|p12|pfx)$') {
        $suspeitos += $arquivo.FullName.Substring($PSScriptRoot.Length + 1)
        continue
    }
    try { $texto = Get-Content -LiteralPath $arquivo.FullName -Raw -ErrorAction Stop } catch { continue }
    foreach ($padrao in $padroes) {
        foreach ($achado in [regex]::Matches($texto, $padrao)) {
            # Chave falsa obvia de teste/fixture nao e segredo.
            if ($achado.Value -match '(?i)falsa|fake|teste|example|exemplo|placeholder|xxxx') { continue }
            $suspeitos += $arquivo.FullName.Substring($PSScriptRoot.Length + 1)
            break
        }
    }
}
if ($suspeitos.Count -gt 0) {
    Write-Host ''
    Write-Host '[erro] Possivel segredo nestes arquivos - nao publiquei nada:' -ForegroundColor Red
    $suspeitos | Sort-Object -Unique | ForEach-Object { Write-Host "  $_" }
    Write-Host 'Remove a chave do arquivo (chave vai no /connect do RUNE, nao no codigo) e roda de novo.'
    exit 1
}
Write-Host 'Varredura de segredo: limpa.'

if (-not (Test-Path -LiteralPath '.git')) {
    & git init -b main 2>$null
    if ($LASTEXITCODE -ne 0) {
        Rodar-Git init
        Rodar-Git symbolic-ref HEAD refs/heads/main
    }
    Write-Host 'Repositorio git inicializado (branch main).'
}
$branch = Saida-Git branch --show-current
if ($branch -ne 'main') {
    Rodar-Git branch -M main
}

$nome = Saida-Git config user.name
$email = Saida-Git config user.email
if (-not $nome -or -not $email) {
    Falhar 'Identidade do Git nao configurada. Roda: git config --global user.name "Seu Nome" e git config --global user.email "voce@email.com", depois roda o script de novo.'
}

Rodar-Git add -A
$preparados = Saida-Git diff --cached --name-only
if ($preparados -match '(^|/)(node_modules|dist|\.rune)/') {
    Falhar 'node_modules/dist/.rune entraram no commit - confere o .gitignore. Nao publiquei nada.'
}
if ($preparados) {
    Rodar-Git commit -m "RUNE $versao"
    Write-Host "Commit criado: RUNE $versao"
} else {
    Write-Host 'Nada novo pra commitar.'
}

$remotoAtual = Saida-Git remote get-url origin
if (-not $remotoAtual) {
    Rodar-Git remote add origin $Remoto
} elseif ($remotoAtual -ne $Remoto) {
    Rodar-Git remote set-url origin $Remoto
}

Write-Host 'Buscando o remoto...'
Rodar-Git fetch origin
$remotoTemMain = Saida-Git rev-parse --verify --quiet refs/remotes/origin/main

if ($remotoTemMain -and $Estrategia -eq 'pull') {
    $jaContido = Saida-Git merge-base --is-ancestor origin/main HEAD
    if ($LASTEXITCODE -ne 0) {
        Write-Host 'Mesclando o commit inicial do GitHub (sem force push)...'
        & git merge origin/main --allow-unrelated-histories -X ours --no-edit
        if ($LASTEXITCODE -ne 0) {
            & git merge --abort 2>$null
            Falhar 'O merge com o remoto deu conflito e foi cancelado. Me mostra a saida acima (ou roda com -Estrategia force se quiser sobrescrever o remoto).'
        }
    }
}

if ($Estrategia -eq 'force' -and $remotoTemMain) {
    Write-Host ''
    Write-Host 'ATENCAO: force push sobrescreve a main do GitHub com esta pasta.' -ForegroundColor Yellow
    $confirmacao = Read-Host 'Digita SOBRESCREVER pra confirmar'
    if ($confirmacao -ne 'SOBRESCREVER') { Falhar 'Cancelado - nada foi enviado.' }
    Rodar-Git push --force-with-lease -u origin main
} else {
    Rodar-Git push -u origin main
}
Write-Host 'Main publicada.'

$tagLocal = Saida-Git tag --list $Tag
if (-not $tagLocal) {
    Rodar-Git tag $Tag
}
Rodar-Git push origin $Tag
Write-Host "Tag $Tag publicada."

$urlRepo = $Remoto -replace '\.git$', ''
Write-Host ''
Write-Host "Pronto! RUNE $versao publicado:" -ForegroundColor Green
Write-Host "  $urlRepo"
Write-Host "  Tag: $urlRepo/releases/tag/$Tag"
Write-Host ''
