# Copyright (c) 2026 Mehmet Emin Sezgin (szgn_emin) <m.e.sezgin04@gmail.com>. Lisans: PolyForm Noncommercial 1.0.0 — Kaynak kod açıktır; yazılı izin olmadan satılamaz, ticari amaçla kullanılamaz veya ücretli bir sisteme dahil edilemez.

param(
    [switch]$Force
)

$ErrorActionPreference = 'Stop'
$swTotal = [System.Diagnostics.Stopwatch]::StartNew()

# İşlemci ve bellek yükünü düşük tut (alt git / npm / node süreçleri bu önceliği miras alır)
try {
    [System.Diagnostics.Process]::GetCurrentProcess().PriorityClass = [System.Diagnostics.ProcessPriorityClass]::BelowNormal
    $priorityLabel = 'BelowNormal (Düşük CPU Önceliği)'
} catch {
    $priorityLabel = 'Varsayılan'
}

$env:UV_THREADPOOL_SIZE = '2'
$env:NODE_OPTIONS = '--max-old-space-size=1024'
$env:NODE_SKIP_PLATFORM_CHECK = '1'

Write-Host '================================================================' -ForegroundColor Cyan
Write-Host '  OSGB 3 SISTEM SIRALI KURULUM VE GUNCELLEME ARACI' -ForegroundColor Cyan
Write-Host "  CPU Onceligi : $priorityLabel" -ForegroundColor DarkCyan
Write-Host "  Thread/Bellek: UV=2 | Heap=1024MB | MaxSockets=3 | Mod=$(if ($Force) {'FORCE'} else {'AKILLI'})" -ForegroundColor DarkCyan
Write-Host '================================================================' -ForegroundColor Cyan

# Ön kontrol: git, node, npm
foreach ($cmd in @('git', 'node', 'npm')) {
    if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) {
        Write-Host "[HATA] '$cmd' bulunamadi. Lutfen once $cmd kurun ve yeniden deneyin." -ForegroundColor Red
        exit 1
    }
}

$faturaDir = $PSScriptRoot
$tetkikDir = Join-Path $faturaDir 'osgb-tetkik-takip'
$parentDir = Split-Path $faturaDir -Parent
$sertifikaDir = Join-Path $parentDir 'sertifika'

$systems = @(
    @{
        Name      = '1/3 OSGB Fatura & Cari Takip'
        Dir       = $faturaDir
        RepoUrl   = 'https://github.com/szgnemin1/osgb-fatura-takip-sistemi.git'
        BuildFile = 'build\index.html'
    },
    @{
        Name      = '2/3 OSGB Tetkik & Sevk Takip'
        Dir       = $tetkikDir
        RepoUrl   = 'https://github.com/szgnemin1/osgb-tetkik-takip-sistemi.git'
        BuildFile = 'dist\server.cjs'
    },
    @{
        Name      = '3/3 ProCertify Sertifika'
        Dir       = $sertifikaDir
        RepoUrl   = 'https://github.com/szgnemin1/ProCertify.git'
        BuildFile = 'dist\server.cjs'
    }
)

$summary = @()
$npmFlags = @('--no-audit', '--no-fund', '--prefer-offline', '--maxsockets=3')
$hasFatalError = $false

for ($i = 0; $i -lt $systems.Count; $i++) {
    $sys = $systems[$i]
    $name = $sys.Name
    $dir = $sys.Dir
    $repo = $sys.RepoUrl
    $buildCheck = Join-Path $dir $sys.BuildFile
    $swSys = [System.Diagnostics.Stopwatch]::StartNew()

    Write-Host ''
    Write-Host ">>> [$name]" -ForegroundColor Yellow
    Write-Host "    Dizin: $dir" -ForegroundColor DarkGray

    $status = 'Güncel'
    $didClone = $false
    $didPull = $false
    $needInstall = $false
    $needBuild = $false
    $lockChanged = $false

    try {
        # 1) Klasör veya .git yoksa klonla
        if (-not (Test-Path $dir) -or -not (Test-Path (Join-Path $dir '.git'))) {
            Write-Host '    [Kurulum] Repo klonlaniyor...' -ForegroundColor Cyan
            $targetParent = Split-Path $dir -Parent
            if (-not (Test-Path $targetParent)) {
                New-Item -ItemType Directory -Path $targetParent -Force | Out-Null
            }
            if ((Test-Path $dir) -and -not (Test-Path (Join-Path $dir '.git'))) {
                Write-Host "    [UYARI] Klasor mevcut ancak Git reposu degil: $dir" -ForegroundColor DarkYellow
                throw "Mevcut klasor Git reposu degil; canli veriyi korumak icin ustune klonlanmadi."
            }
            & git clone $repo $dir
            if ($LASTEXITCODE -ne 0) { throw "git clone basarisiz (kod: $LASTEXITCODE)" }
            $didClone = $true
            $needInstall = $true
            $needBuild = $true
            $status = 'Kuruldu'
        } else {
            # 2) Fetch ve güvenli fast-forward güncelleme
            Write-Host '    [Kontrol] GitHub guncellemeleri denetleniyor...' -ForegroundColor DarkGray
            & git -C $dir fetch origin main --quiet
            if ($LASTEXITCODE -ne 0) {
                throw "git fetch basarisiz (kod: $LASTEXITCODE). Internet baglantisini kontrol edin."
            }

            $localHead = (& git -C $dir rev-parse HEAD).Trim()
            $remoteHead = (& git -C $dir rev-parse origin/main).Trim()

            if ($localHead -ne $remoteHead) {
                $changedFiles = & git -C $dir diff --name-only "$localHead..$remoteHead"
                if ($changedFiles -match '(^|/)package(-lock)?\.json$') {
                    $lockChanged = $true
                }
                Write-Host "    [Guncelleme] Yeni surum bulundu ($($localHead.Substring(0,7)) -> $($remoteHead.Substring(0,7))). Cekiliyor..." -ForegroundColor Cyan
                & git -C $dir pull --ff-only origin main
                if ($LASTEXITCODE -ne 0) {
                    Write-Host '    [UYARI] Yerel degisiklik cakismasi nedeniyle otomatik cekme durduruldu (canli veri korundu).' -ForegroundColor DarkYellow
                    throw 'git pull --ff-only basarisiz (yerel degisiklik veya dal farki).'
                }
                $didPull = $true
                $needBuild = $true
                if ($lockChanged) { $needInstall = $true }
                $status = 'Güncellendi'
            } else {
                Write-Host "    [OK] Kod zaten guncel ($($localHead.Substring(0,7)))." -ForegroundColor Green
            }
        }

        # 3) .env yoksa .env.example kopyala (var olan .env'e asla dokunma)
        $envFile = Join-Path $dir '.env'
        $envExample = Join-Path $dir '.env.example'
        if (-not (Test-Path $envFile) -and (Test-Path $envExample)) {
            Copy-Item -Path $envExample -Destination $envFile
            Write-Host '    [Ayar] .env.example dosyasindan .env olusturuldu.' -ForegroundColor Cyan
        }

        # 4) Bağımlılık kontrolü
        $nodeModules = Join-Path $dir 'node_modules'
        $lockFile = Join-Path $dir 'package-lock.json'
        if ($Force -or -not (Test-Path $nodeModules) -or $lockChanged) {
            $needInstall = $true
        }

        if ($needInstall) {
            Push-Location $dir
            try {
                if (Test-Path $lockFile) {
                    Write-Host '    [Paket] npm ci calisiyor (dusuk yuk)...' -ForegroundColor Cyan
                    & npm ci @npmFlags
                } else {
                    Write-Host '    [Paket] npm install calisiyor (dusuk yuk)...' -ForegroundColor Cyan
                    & npm install @npmFlags
                }
                if ($LASTEXITCODE -ne 0) { throw "npm kurulumu basarisiz (kod: $LASTEXITCODE)" }
            } finally {
                Pop-Location
            }
            if ($status -eq 'Güncel') { $status = 'Yenilendi' }
        } else {
            Write-Host '    [OK] Bagimliliklar guncel (npm atlandi).' -ForegroundColor DarkGreen
        }

        # 5) Build kontrolü
        if ($Force -or -not (Test-Path $buildCheck) -or $didClone -or $didPull) {
            $needBuild = $true
        }

        if ($needBuild) {
            Push-Location $dir
            try {
                Write-Host '    [Build] npm run build calisiyor (dusuk yuk)...' -ForegroundColor Cyan
                & npm run build
                if ($LASTEXITCODE -ne 0) { throw "npm run build basarisiz (kod: $LASTEXITCODE)" }
            } finally {
                Pop-Location
            }
            if ($status -eq 'Güncel') { $status = 'Derlendi' }
        } else {
            Write-Host "    [OK] Build hazir ($($sys.BuildFile) mevcut, build atlandi)." -ForegroundColor DarkGreen
        }

        $swSys.Stop()
        $sec = [math]::Round($swSys.Elapsed.TotalSeconds, 1)
        $summary += [PSCustomObject]@{
            Sistem  = $name
            Durum   = $status
            Sure    = "${sec}s"
            Sonuc   = 'OK'
        }
    } catch {
        $swSys.Stop()
        $sec = [math]::Round($swSys.Elapsed.TotalSeconds, 1)
        $hasFatalError = $true
        Write-Host "    [HATA] $($_.Exception.Message)" -ForegroundColor Red
        $summary += [PSCustomObject]@{
            Sistem  = $name
            Durum   = $_.Exception.Message
            Sure    = "${sec}s"
            Sonuc   = 'HATA'
        }
    }

    # Sistemler arası işlemci dinlenme aralığı
    if ($i -lt ($systems.Count - 1)) {
        Write-Host '    [Dinlenme] Sonraki sistem oncesi 3 sn bekleniyor...' -ForegroundColor DarkGray
        Start-Sleep -Seconds 3
    }
}

$swTotal.Stop()
$totalSec = [math]::Round($swTotal.Elapsed.TotalSeconds, 1)

Write-Host ''
Write-Host '================================================================' -ForegroundColor Cyan
Write-Host '  OZET RAPOR' -ForegroundColor Cyan
Write-Host '================================================================' -ForegroundColor Cyan
$summary | Format-Table -AutoSize
Write-Host "Toplam Sure: ${totalSec}s" -ForegroundColor Cyan

if ($hasFatalError) {
    Write-Host 'Bazi sistemlerde hata olustu. Yukaridaki ayrintilari kontrol edin.' -ForegroundColor Red
    exit 1
}

Write-Host 'Tum 3 sistem basariyla kontrol edildi / hazir.' -ForegroundColor Green
exit 0
