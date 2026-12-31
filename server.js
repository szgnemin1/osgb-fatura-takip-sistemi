/* Copyright (c) 2026 Mehmet Emin Sezgin (szgn_emin) <m.e.sezgin04@gmail.com>. Lisans: PolyForm Noncommercial 1.0.0 — Kaynak kod açıktır; yazılı izin olmadan satılamaz, ticari amaçla kullanılamaz veya ücretli bir sisteme dahil edilemez. */
require('dotenv').config();

// Global Hata Yakalayıcılar - Beklenmedik socket/network kopmalarında sunucunun çökmesini engeller
process.on('uncaughtException', (err) => {
    console.error('[UNCAUGHT EXCEPTION]', err?.message || err);
});
process.on('unhandledRejection', (reason, promise) => {
    console.error('[UNHANDLED REJECTION]', reason?.message || reason);
});

const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const ip = require('ip');
const http = require('http');
const { Server } = require('socket.io');
const bodyParser = require('body-parser');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const zlib = require('zlib');
const sqlite3 = require('sqlite3').verbose();
const { open } = require('sqlite');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const { jsPDF } = require('jspdf');
require('jspdf-autotable');
const nodemailer = require('nodemailer');
const archiver = require('archiver');

const app = express();
app.set('trust proxy', 1);
const server = http.createServer(app);

// Sunucu ortamında domain adları, ters proxy'ler (reverse proxy) ve yerel ağ isteklerine tam izin ver
let lastKnownPublicBaseUrl = null;

const corsOptions = {
    origin: function (origin, callback) {
        callback(null, true);
    },
    credentials: true
};

app.use((req, res, next) => {
    try {
        const proto = req.headers['x-forwarded-proto'] || (req.connection && req.connection.encrypted ? 'https' : 'http');
        const host = req.headers['x-forwarded-host'] || req.get('host');
        if (host && !host.includes('localhost') && !host.includes('127.0.0.1')) {
            lastKnownPublicBaseUrl = `${proto}://${host}`.replace(/\/$/, '');
        }
    } catch (_) {}
    next();
});

const io = new Server(server, { cors: corsOptions });
const PORT = process.env.PORT || 5000;

// --- GÜÇLÜ VE DİNAMİK KRİPTOGRAFİK ANAHTAR YÖNETİMİ ---
let JWT_SECRET = process.env.JWT_SECRET;
let ENCRYPTION_KEY = process.env.ENCRYPTION_KEY;
let WEBHOOK_SECRET = process.env.WEBHOOK_SECRET;

if (!WEBHOOK_SECRET) {
    WEBHOOK_SECRET = crypto.randomBytes(32).toString('hex');
    process.env.WEBHOOK_SECRET = WEBHOOK_SECRET;
}

if (!JWT_SECRET || JWT_SECRET === 'osgb_pro_super_secret_key_2024') {
    JWT_SECRET = crypto.randomBytes(48).toString('hex');
    process.env.JWT_SECRET = JWT_SECRET;
    try {
        const envPath = path.join(__dirname, '.env');
        const envContent = `# OSGB ProFinans & Cari Takip Sistemi Güvenlik Yapılandırması\nPORT=${PORT}\nJWT_SECRET=${JWT_SECRET}\nENCRYPTION_KEY=${crypto.randomBytes(32).toString('hex')}\nWEBHOOK_SECRET=${WEBHOOK_SECRET}\nNODE_ENV=production\n`;
        fs.writeFileSync(envPath, envContent, 'utf-8');
        console.log('[Güvenlik] Güçlü dinamik JWT_SECRET oluşturuldu ve .env dosyasına kaydedildi.');
    } catch (_) {}
}

if (!ENCRYPTION_KEY) {
    ENCRYPTION_KEY = crypto.createHash('sha256').update(JWT_SECRET).digest('hex');
    process.env.ENCRYPTION_KEY = ENCRYPTION_KEY;
}
const KEY_BUFFER = Buffer.from(ENCRYPTION_KEY.padEnd(64, '0').slice(0, 64), 'hex');

// AES-256-GCM ile Gizli Anahtarları (2FA Secret vb.) Diskte Şifreleme (Encryption-at-Rest)
function encryptSecret(plainText) {
    if (!plainText) return plainText;
    if (typeof plainText === 'string' && plainText.startsWith('enc_gcm:')) return plainText;
    try {
        const iv = crypto.randomBytes(12);
        const cipher = crypto.createCipheriv('aes-256-gcm', KEY_BUFFER, iv);
        let encrypted = cipher.update(String(plainText), 'utf8', 'hex');
        encrypted += cipher.final('hex');
        const tag = cipher.getAuthTag().toString('hex');
        return `enc_gcm:${iv.toString('hex')}:${tag}:${encrypted}`;
    } catch (e) {
        console.error('[Kripto] Şifreleme hatası:', e);
        return plainText;
    }
}

function decryptSecret(cipherText) {
    if (!cipherText || typeof cipherText !== 'string') return cipherText;
    if (!cipherText.startsWith('enc_gcm:')) return cipherText;
    try {
        const parts = cipherText.split(':');
        if (parts.length !== 4) return cipherText;
        const iv = Buffer.from(parts[1], 'hex');
        const tag = Buffer.from(parts[2], 'hex');
        const encrypted = parts[3];
        const decipher = crypto.createDecipheriv('aes-256-gcm', KEY_BUFFER, iv);
        decipher.setAuthTag(tag);
        let decrypted = decipher.update(encrypted, 'hex', 'utf8');
        decrypted += decipher.final('utf8');
        return decrypted;
    } catch (e) {
        console.error('[Kripto] Çözme hatası:', e);
        return null;
    }
}

// Güvenlik Başlıkları
app.use(helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false
}));

// Genel API Hız Sınırlaması (DDoS & Flood Koruması)
const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 600,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Çok fazla istek yapıldı. Sistem güvenliği için lütfen 1 dakika bekleyip tekrar deneyiniz.' }
});
app.use('/api/', apiLimiter);

// Kimlik Doğrulama Hız Sınırlaması (Sözlük & Otomasyon Saldırısı Önleme)
const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Çok fazla giriş denemesi yapıldı. Güvenliğiniz için lütfen 15 dakika sonra tekrar deneyiniz.' }
});
app.use('/api/login', authLimiter);

// Mutabakat Portalı Hız Sınırlaması (Token Brute-Force & DoS Önleme)
const reconciliationLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Çok fazla istek yapıldı. Sistem güvenliği için lütfen 15 dakika bekleyiniz.' }
});
app.use('/mutabakat/', reconciliationLimiter);
app.use('/api/mutabakat/', reconciliationLimiter);

// Test E-postası Hız Sınırlaması (Spam & Relay Saldırısı Önleme)
const smtpTestLimiter = rateLimit({
    windowMs: 10 * 60 * 1000,
    max: 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Çok fazla test e-postası gönderildi. Lütfen 10 dakika sonra tekrar deneyiniz.' }
});

app.use(cors(corsOptions));
app.use(bodyParser.json({ limit: '50mb' }));

// Veritabanı Yolları
const dbDir = path.join(__dirname, 'db');
if (!fs.existsSync(dbDir)) fs.mkdirSync(dbDir, { recursive: true });

const usersPath = path.join(dbDir, 'users.json');
const usersExamplePath = path.join(dbDir, 'users.example.json');
if (!fs.existsSync(usersPath)) {
    if (fs.existsSync(usersExamplePath)) {
        try { fs.copyFileSync(usersExamplePath, usersPath); } catch (_) {}
    } else {
        const defaultPasswordHash = bcrypt.hashSync('admin123', 10);
        const defaultUsers = [{ id: 1, username: 'admin', password: defaultPasswordHash, role: 'admin' }];
        try { fs.writeFileSync(usersPath, JSON.stringify(defaultUsers, null, 2)); } catch (_) {}
    }
}
const sqlitePath = path.join(dbDir, 'database.sqlite');
const reconciliationFilesDir = path.join(dbDir, 'reconciliation_files');
if (!fs.existsSync(reconciliationFilesDir)) { try { fs.mkdirSync(reconciliationFilesDir, { recursive: true }); } catch (_) {} }
const bulkQuotePdfsDir = path.join(dbDir, 'bulk_quote_pdfs');
if (!fs.existsSync(bulkQuotePdfsDir)) { try { fs.mkdirSync(bulkQuotePdfsDir, { recursive: true }); } catch (_) {} }

// Arka Plan Toplu Gönderim İşçisi Durumları (Tarayıcı kapansa da devam eder)
const activeBulkJobWorkers = new Set();
const pausedBulkJobs = new Set();

let db;

// Akıllı Şirket İsmi Normalizasyonu (Tetkik Sevk Eşleştirme ve Çakışma Önleme)
function normalizeCompanyName(name) {
    if (!name) return "";
    let cleaned = String(name)
        .replace(/İ/g, 'I').replace(/i/g, 'I').replace(/ı/g, 'I').replace(/I/g, 'I')
        .replace(/Ğ/g, 'G').replace(/ğ/g, 'G').replace(/Ü/g, 'U').replace(/ü/g, 'U')
        .replace(/Ş/g, 'S').replace(/ş/g, 'S').replace(/Ö/g, 'O').replace(/ö/g, 'O')
        .replace(/Ç/g, 'C').replace(/ç/g, 'C')
        .toUpperCase();

    // Noktalı kısaltmaları birleştir: M.B.M. -> MBM
    cleaned = cleaned.replace(/\b([A-Z0-9])\.([A-Z0-9])\.([A-Z0-9])\./g, '$1$2$3')
                     .replace(/\b([A-Z0-9])\.([A-Z0-9])\./g, '$1$2')
                     .replace(/[^A-Z0-9 ]/g, ' ')
                     .replace(/\s+/g, ' ')
                     .trim();

    let withoutSuffix = cleaned.replace(/\b(LTD|STI|SAN|TIC|AS|A S|VE|LIMITED|SIRKETI|TICARET|ANONIM|SANAYI|TAAHHUT|AZ TEHLIKELI|COK TEHLIKELI|TEHLIKELI)\b/g, '')
                               .replace(/\s+/g, ' ')
                               .trim();
    return withoutSuffix.length >= 2 ? withoutSuffix : cleaned;
}

// Yardımcı: Tetkik Takip sevk verilerini dosyadan veya yerel HTTP köprüsünden oku
async function loadTetkikReferrals() {
    const candidatePaths = [
        process.env.TETKIK_DATA_PATH,
        path.join(__dirname, 'osgb-tetkik-takip', 'global_data.json'),
        path.join(__dirname, '..', 'osgb-tetkik-takip', 'global_data.json'),
        'C:\\osgb-tetkik\\extracted\\osgb-tetkik-takip-sistemi-main\\global_data.json',
        'C:\\osgb-tetkik\\app\\global_data.json',
        'C:\\osgb-tetkik\\global_data.json',
        'C:\\Users\\emins\\Downloads\\osgb-tetkik-takip\\global_data.json'
    ].filter(Boolean);

    const tetkikDataPath = candidatePaths.find(p => {
        try { return fs.existsSync(p); } catch (_) { return false; }
    }) || null;

    if (tetkikDataPath) {
        const tetkikRaw = JSON.parse(fs.readFileSync(tetkikDataPath, 'utf8'));
        return Array.isArray(tetkikRaw.referrals) ? tetkikRaw.referrals : [];
    }

    const tetkikUrl = process.env.TETKIK_API_URL || 'http://127.0.0.1:4000';
    try {
        const resp = await fetch(`${tetkikUrl}/api/internal/referrals`, { signal: AbortSignal.timeout(5000) });
        if (resp.ok) {
            const data = await resp.json();
            if (Array.isArray(data.referrals)) {
                return data.referrals;
            }
        }
    } catch (httpErr) {
        console.warn('[Tetkik] HTTP köprüsünden sevk çekilemedi:', httpErr.message);
    }
    return null;
}

// Tetkik Takip Eşitleme (Tarih Aralıklı & Yarı Manuel Seçim Desteği)
async function reconcileWithTetkik(startDateStr = null, endDateStr = null, purgeOtherUnbilled = false) {
    try {
        const referrals = await loadTetkikReferrals();

        if (!referrals) {
            return { success: false, reason: 'Tetkik veri dosyası bulunamadı ve Tetkik sunucusuna ulaşılamadı.' };
        }

        let start = startDateStr ? new Date(startDateStr) : null;
        if (start && !isNaN(start.getTime())) start.setHours(0, 0, 0, 0);
        else start = null;

        let end = endDateStr ? new Date(endDateStr) : null;
        if (end && !isNaN(end.getTime())) end.setHours(23, 59, 59, 999);
        else end = null;

        // Sadece faturalı ve seçilen tarih aralığındaki sevkleri filtrele
        const invoiceReferrals = referrals.filter(r => {
            if (!r || r.paymentMethod !== 'INVOICE' || r.isExternalRecord) return false;
            if (start || end) {
                const rDate = new Date(r.referralDate || Date.now());
                if (start && rDate < start) return false;
                if (end && rDate > end) return false;
            }
            return true;
        });

        // Eğer purgeOtherUnbilled istenmişse (veya tarih aralığı verilmişse), 
        // aralık dışındaki henüz faturalandırılmamış sevk kayıtlarını temizle
        if (purgeOtherUnbilled) {
            const allHealth = await db.all("SELECT id, data FROM external_health");
            for (const row of allHealth) {
                try {
                    const item = JSON.parse(row.data);
                    if (!item.isBilled) {
                        const itemDate = new Date(item.date || Date.now());
                        const inRange = (!start || itemDate >= start) && (!end || itemDate <= end);
                        if (!inRange) {
                            await db.run("DELETE FROM external_health WHERE id = ?", row.id);
                        }
                    }
                } catch (_) {}
            }
        }
        
        // Geçmiş onaylı veya kayıtlı faturaların en son tarihini bul
        const txRows = await db.all("SELECT data FROM transactions WHERE data LIKE '%FATURA%'");
        const firmLastInvoiceMap = new Map();
        for (const tr of txRows) {
            try {
                const t = JSON.parse(tr.data);
                if (t.type === 'FATURA') {
                    const invDate = new Date(t.date);
                    const curr = firmLastInvoiceMap.get(t.firmId);
                    if (!curr || invDate > curr) {
                        firmLastInvoiceMap.set(t.firmId, invDate);
                    }
                }
            } catch (_) {}
        }

        // Firmaları ID ve İsim bazlı eşleme için yükle
        const fRows = await db.all("SELECT id, data FROM firms");
        const firmNameMap = new Map();
        const validFirmIds = new Set();
        const firmsList = [];
        for (const fr of fRows) {
            try {
                const f = JSON.parse(fr.data);
                validFirmIds.add(f.id);
                firmsList.push(f);
                if (f.name) firmNameMap.set(f.name.trim().toLowerCase(), f.id);
            } catch (_) {}
        }

        // Varsa önceden kaydedilmiş özel eşleştirmeler (Kalıcı Eşleştirme Hafızası)
        const mappingRows = await db.all("SELECT tetkik_name, target_firm_id FROM tetkik_firm_mappings");
        const mappingMap = new Map();
        for (const mr of mappingRows) {
            if (mr.target_firm_id && mr.target_firm_id !== 'IGNORE') {
                mappingMap.set(mr.tetkik_name, mr.target_firm_id);
            }
        }

        let syncedCount = 0;
        await db.run('BEGIN IMMEDIATE TRANSACTION');
        const insertStmt = await db.prepare('INSERT INTO external_health (id, data) VALUES (?, ?)');
        const updateStmt = await db.prepare('UPDATE external_health SET data = ? WHERE id = ?');

        for (const ref of invoiceReferrals) {
            const existingRow = await db.get(`SELECT id, data FROM external_health WHERE data LIKE ?`, `%"referralId":"${ref.id}"%`);
            const compName = (ref.employee?.company || '').trim();

            // 1. Önce kayıtlı kalıcı eşleştirme hafızası (mappingMap)
            let matchedFirmId = mappingMap.get(compName);

            // 2. Yoksa birebir unvan eşleşmesi (küçük harf duyarsız)
            if (!matchedFirmId && compName) {
                matchedFirmId = firmNameMap.get(compName.toLowerCase());
            }

            // 3. Yoksa şirket unvan ekleri temizlenerek akıllı eşleşme (Ltd, Şti, A.Ş. vb.)
            if (!matchedFirmId && compName) {
                const cleanComp = compName.toLowerCase().replace(/ltd\.?|şti\.?|a\.?ş\.?|tic\.?|san\.?/gi, '').replace(/[^a-z0-9ğüşıöç]/gi, '').trim();
                for (const f of firmsList) {
                    const cleanFirm = (f.name || '').toLowerCase().replace(/ltd\.?|şti\.?|a\.?ş\.?|tic\.?|san\.?/gi, '').replace(/[^a-z0-9ğüşıöç]/gi, '').trim();
                    if (cleanComp && cleanFirm && (cleanComp === cleanFirm || cleanComp.includes(cleanFirm) || cleanFirm.includes(cleanComp))) {
                        matchedFirmId = f.id;
                        break;
                    }
                }
            }

            // Pasif firma kontrolü: Pasif firmalara yeni sevk bağlanmaz
            if (matchedFirmId) {
                const matchedFirmObj = firmsList.find(f => String(f.id) === String(matchedFirmId));
                if (matchedFirmObj && matchedFirmObj.isPassive) {
                    continue;
                }
            }

            // 4. ref.companyId ancak Fatura Takip sistemindeki geçerli bir firmaya aitse kabul edilir
            if (!matchedFirmId) {
                if (ref.companyId && validFirmIds.has(ref.companyId)) {
                    matchedFirmId = ref.companyId;
                } else if (ref.employee?.companyId && validFirmIds.has(ref.employee.companyId)) {
                    matchedFirmId = ref.employee.companyId;
                }
            }

            if (!existingRow) {
                const newId = 'ext_' + Date.now() + Math.random().toString(36).substr(2, 5);
                const item = {
                    id: newId,
                    sourceCompanyName: compName || 'Bilinmiyor',
                    employeeName: ref.employee?.fullName || 'Bilinmiyor',
                    exams: ref.exams || [],
                    amount: Number(ref.totalPrice) || 0,
                    date: ref.referralDate || new Date().toISOString(),
                    isBilled: false,
                    referralId: ref.id,
                    matchedFirmId: matchedFirmId || undefined
                };
                await insertStmt.run(newId, JSON.stringify(item));
                syncedCount++;
            } else {
                const existingData = JSON.parse(existingRow.data);
                let changed = false;

                if (!existingData.isBilled && Number(existingData.amount) !== Number(ref.totalPrice)) {
                    existingData.amount = Number(ref.totalPrice) || 0;
                    changed = true;
                }
                if (existingData.sourceCompanyName !== compName && compName) {
                    existingData.sourceCompanyName = compName;
                    changed = true;
                }
                // Eşleştirme tablosundaki güncel ID'yi yansıt
                const targetMatched = matchedFirmId || undefined;
                if (existingData.matchedFirmId !== targetMatched) {
                    existingData.matchedFirmId = targetMatched;
                    changed = true;
                }

                if (changed) {
                    await updateStmt.run(JSON.stringify(existingData), existingRow.id);
                    syncedCount++;
                }
            }
        }
        await insertStmt.finalize();
        await updateStmt.finalize();
        await db.run('COMMIT');

        if (syncedCount > 0) {
            console.log(`[Tetkik Eşitleme] ${syncedCount} adet tetkik kaydı Fatura Takip ile güncellendi.`);
        }
        return {
            success: true,
            totalFound: invoiceReferrals.length,
            syncedCount,
            startDate: startDateStr,
            endDate: endDateStr
        };
    } catch (e) {
        try { await db.run('ROLLBACK'); } catch (_) {}
        console.error('[Tetkik Eşitleme] Hata:', e);
        return { success: false, error: e.message };
    }
}

// Güvenli Veritabanı Yedekleme Dizini
const backupDir = path.join(dbDir, 'backups');
if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });

async function createDatabaseBackup() {
    try {
        if (!db) return;
        const now = new Date();
        const ts = now.toISOString().replace(/[:.]/g, '-').slice(0, 19);
        const backupSqlitePath = path.join(backupDir, `database_${ts}.sqlite`);
        await db.run('VACUUM INTO ?', backupSqlitePath);

        // users.json dosyasını da yedekle
        if (fs.existsSync(usersPath)) {
            const backupUsersPath = path.join(backupDir, `users_${ts}.json`);
            fs.copyFileSync(usersPath, backupUsersPath);
        }

        // 10'dan fazla eski yedek varsa en eskileri temizle
        const files = fs.readdirSync(backupDir).filter(f => f.startsWith('database_') && f.endsWith('.sqlite'));
        if (files.length > 10) {
            files.sort();
            const toDelete = files.slice(0, files.length - 10);
            for (const f of toDelete) {
                try {
                    fs.unlinkSync(path.join(backupDir, f));
                    const matchingUser = f.replace('database_', 'users_').replace('.sqlite', '.json');
                    const userPath = path.join(backupDir, matchingUser);
                    if (fs.existsSync(userPath)) fs.unlinkSync(userPath);
                } catch (_) {}
            }
        }
        console.log(`[Yedekleme] Güvenli veritabanı yedeği alındı: database_${ts}.sqlite`);
    } catch (e) {
        console.error('[Yedekleme] Otomatik yedekleme hatası:', e);
    }
}

// SQLite Başlat (Eşzamanlı Çoklu Kullanıcı, WAL Modu & Güvenlik Tabloları)
(async () => {
    db = await open({ filename: sqlitePath, driver: sqlite3.Database });
    await db.run('PRAGMA journal_mode = WAL;');
    await db.run('PRAGMA busy_timeout = 10000;');
    await db.run('PRAGMA synchronous = NORMAL;');
    await db.run('PRAGMA cache_size = -64000;');
    await db.run('CREATE TABLE IF NOT EXISTS invoice_batches (id TEXT PRIMARY KEY, data TEXT);');
    await db.run('CREATE TABLE IF NOT EXISTS tetkik_firm_mappings (id TEXT PRIMARY KEY, tetkik_name TEXT UNIQUE, target_firm_id TEXT, updated_at TEXT);');
    await db.run(`CREATE TABLE IF NOT EXISTS audit_logs (
        id TEXT PRIMARY KEY,
        timestamp TEXT,
        ip TEXT,
        username TEXT,
        action TEXT,
        details TEXT,
        status TEXT
    );`);
    await db.run('CREATE INDEX IF NOT EXISTS idx_audit_timestamp ON audit_logs(timestamp);');
    await db.run(`CREATE TABLE IF NOT EXISTS telegram_config (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        bot_token TEXT,
        is_active INTEGER DEFAULT 0,
        bot_username TEXT,
        updated_at TEXT
    );`);
    await db.run(`CREATE TABLE IF NOT EXISTS telegram_allowed_users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        telegram_id TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        created_at TEXT NOT NULL
    );`);
    await db.run(`CREATE TABLE IF NOT EXISTS reconciliations (
        id TEXT PRIMARY KEY,
        firm_id TEXT NOT NULL,
        period TEXT NOT NULL,
        balance REAL NOT NULL,
        total_billed REAL DEFAULT 0,
        total_paid REAL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'PENDING_SEND',
        phone TEXT,
        token TEXT UNIQUE NOT NULL,
        sent_at TEXT,
        response_at TEXT,
        response_status TEXT,
        response_balance REAL,
        response_note TEXT,
        client_ip TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT
    );`);
    await db.run('CREATE INDEX IF NOT EXISTS idx_rec_period ON reconciliations(period);');
    await db.run('CREATE INDEX IF NOT EXISTS idx_rec_token ON reconciliations(token);');
    await db.run('CREATE INDEX IF NOT EXISTS idx_rec_firm ON reconciliations(firm_id);');

    // SMTP Ayarları Tablosu
    await db.run(`CREATE TABLE IF NOT EXISTS smtp_settings (
        id INTEGER PRIMARY KEY DEFAULT 1,
        host TEXT,
        port INTEGER DEFAULT 587,
        secure INTEGER DEFAULT 0,
        user TEXT,
        pass TEXT,
        from_address TEXT,
        created_at TEXT,
        updated_at TEXT
    );`);

    // Cari Mutabakat Otomasyon Günlükleri Tablosu (Otopilot Takibi)
    await db.run(`CREATE TABLE IF NOT EXISTS reconciliation_automation_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        trigger_key TEXT UNIQUE NOT NULL,
        period TEXT NOT NULL,
        stage TEXT NOT NULL,
        stage_name TEXT,
        target_date TEXT NOT NULL,
        executed_at DATETIME NOT NULL,
        status TEXT NOT NULL,
        sent_count INTEGER DEFAULT 0,
        details TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );`);
    await db.run('CREATE INDEX IF NOT EXISTS idx_rec_auto_trigger ON reconciliation_automation_logs(trigger_key);');

    // Arka Plan Toplu Gönderim Kuyruğu (Teklif & Mutabakat — Kaldığı Yerden Devam Destekli)
    await db.run(`CREATE TABLE IF NOT EXISTS bulk_send_jobs (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        title TEXT,
        status TEXT NOT NULL DEFAULT 'RUNNING',
        period TEXT,
        stage TEXT,
        total_count INTEGER DEFAULT 0,
        sent_count INTEGER DEFAULT 0,
        failed_count INTEGER DEFAULT 0,
        current_label TEXT,
        last_error TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );`);
    await db.run(`CREATE TABLE IF NOT EXISTS bulk_send_job_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        job_id TEXT NOT NULL,
        firm_id TEXT,
        firm_name TEXT,
        rec_id TEXT,
        channel TEXT,
        phone TEXT,
        email TEXT,
        subject TEXT,
        message TEXT,
        pdf_path TEXT,
        file_name TEXT,
        quote_meta TEXT,
        status TEXT NOT NULL DEFAULT 'PENDING',
        error_msg TEXT,
        sent_at DATETIME
    );`);
    await db.run('CREATE INDEX IF NOT EXISTS idx_bulk_items_job_status ON bulk_send_job_items(job_id, status);');

    // WhatsApp Mesajları ve Müşteri Yanıt Takip Tablosu (Inbox)
    await db.run(`CREATE TABLE IF NOT EXISTS whatsapp_messages (
        id TEXT PRIMARY KEY,
        firm_id TEXT,
        firm_name TEXT,
        phone TEXT NOT NULL,
        clean_phone TEXT NOT NULL,
        direction TEXT NOT NULL,
        message_type TEXT NOT NULL DEFAULT 'TEXT',
        content TEXT,
        media_url TEXT,
        media_name TEXT,
        system TEXT NOT NULL DEFAULT 'fatura',
        timestamp TEXT NOT NULL,
        is_read INTEGER DEFAULT 0,
        metadata TEXT
    );`);
    await db.run('CREATE INDEX IF NOT EXISTS idx_wa_msg_clean_phone ON whatsapp_messages(clean_phone);');
    await db.run('CREATE INDEX IF NOT EXISTS idx_wa_msg_firm_id ON whatsapp_messages(firm_id);');
    await db.run('CREATE INDEX IF NOT EXISTS idx_wa_msg_direction ON whatsapp_messages(direction);');
    await db.run('CREATE INDEX IF NOT EXISTS idx_wa_msg_is_read ON whatsapp_messages(is_read);');
    await db.run('CREATE INDEX IF NOT EXISTS idx_wa_msg_timestamp ON whatsapp_messages(timestamp);');
    await db.run('CREATE INDEX IF NOT EXISTS idx_wa_msg_system ON whatsapp_messages(system);');

    // SMTP Parolasını AES-256-GCM ile diskte şifrele (Migration)
    try {
        const currentSmtp = await db.get("SELECT id, pass FROM smtp_settings WHERE id = 1");
        if (currentSmtp && currentSmtp.pass && !currentSmtp.pass.startsWith('enc_gcm:')) {
            const encPass = encryptSecret(currentSmtp.pass.replace(/\s+/g, ''));
            await db.run("UPDATE smtp_settings SET pass = ? WHERE id = 1", [encPass]);
            console.log('[Güvenlik] Mevcut SMTP parolası AES-256-GCM ile diskte şifrelendi.');
        }
    } catch (smtpEncErr) {
        console.error('[Güvenlik] SMTP parola şifreleme migration hatası:', smtpEncErr);
    }

    // Reconciliations Tablosu Migrasyonları (email ve sent_channels)
    try {
        const recCols = await db.all("PRAGMA table_info(reconciliations);");
        const recColNames = recCols.map(c => c.name);
        if (!recColNames.includes('email')) {
            await db.run("ALTER TABLE reconciliations ADD COLUMN email TEXT;");
        }
        if (!recColNames.includes('sent_channels')) {
            await db.run("ALTER TABLE reconciliations ADD COLUMN sent_channels TEXT;");
        }
        if (!recColNames.includes('responder_name')) {
            await db.run("ALTER TABLE reconciliations ADD COLUMN responder_name TEXT;");
        }
        if (!recColNames.includes('responder_title')) {
            await db.run("ALTER TABLE reconciliations ADD COLUMN responder_title TEXT;");
        }
        if (!recColNames.includes('dispute_file_path')) {
            await db.run("ALTER TABLE reconciliations ADD COLUMN dispute_file_path TEXT;");
        }
        if (!recColNames.includes('dispute_file_name')) {
            await db.run("ALTER TABLE reconciliations ADD COLUMN dispute_file_name TEXT;");
        }
        if (!recColNames.includes('reminder_stage')) {
            await db.run("ALTER TABLE reconciliations ADD COLUMN reminder_stage TEXT DEFAULT 'INITIAL';");
        }
        if (!recColNames.includes('reminder_count')) {
            await db.run("ALTER TABLE reconciliations ADD COLUMN reminder_count INTEGER DEFAULT 0;");
        }
    } catch (migErr) {
        console.error("Reconciliations migration hatası:", migErr);
    }

    // Gider Cari & Gelen Fatura Sistemi Migrasyonu (Eski gider kayıtlarını uyarla)
    try {
        const expTable = await db.get("SELECT name FROM sqlite_master WHERE type='table' AND name='expenses'");
        if (expTable) {
            const rows = await db.all("SELECT id, data FROM expenses");
            const toUpdate = [];
            for (const row of rows) {
                try {
                    const item = JSON.parse(row.data);
                    if (item && typeof item === 'object' && !item.entryType) {
                        const fallbackDate = item.date || '';
                        const upgraded = {
                            ...item,
                            entryType: 'INVOICE',
                            invoiceDate: item.invoiceDate || fallbackDate,
                            paymentDate: item.paymentDate || fallbackDate,
                            status: item.status || 'PAID',
                            legacyPaid: true
                        };
                        toUpdate.push({ id: row.id, data: JSON.stringify(upgraded) });
                    }
                } catch (_) {}
            }
            if (toUpdate.length > 0) {
                await db.run('BEGIN IMMEDIATE TRANSACTION');
                try {
                    const updStmt = await db.prepare('UPDATE expenses SET data = ? WHERE id = ?');
                    for (const u of toUpdate) {
                        await updStmt.run(u.data, u.id);
                    }
                    await updStmt.finalize();
                    await db.run('COMMIT');
                    console.log(`[Gider Cari Migrasyonu] ${toUpdate.length} eski gider kaydı gelen fatura/ödeme yapısına uyarlandı.`);
                } catch (txErr) {
                    try { await db.run('ROLLBACK'); } catch (_) {}
                    throw txErr;
                }
            }
        }
    } catch (expMigErr) {
        console.error('[Gider Cari Migrasyonu] Hata:', expMigErr);
    }

    console.log("SQLite Veritabanına Bağlanıldı (Çoklu Kullanıcı WAL Modu & Güvenlik Denetim Tablosu Aktif).");

    // users.json içindeki 2FA gizli anahtarlarını AES-256-GCM ile şifrele (Migration)
    try {
        const currentUsers = readUsers();
        let migrated = false;
        for (const u of currentUsers) {
            if (u.twoFactorSecret && !u.twoFactorSecret.startsWith('enc_gcm:')) {
                u.twoFactorSecret = encryptSecret(u.twoFactorSecret);
                migrated = true;
            }
        }
        if (migrated) {
            writeUsers(currentUsers);
            console.log('[Güvenlik] users.json içindeki 2FA gizli anahtarları AES-256-GCM ile şifrelendi.');
        }
    } catch (_) {}

    // Otomatik ilk yedekleme ve 12 saatlik yedekleme döngüsü
    await createDatabaseBackup();
    setInterval(createDatabaseBackup, 12 * 60 * 60 * 1000);

    // Sunucu başlangıcında cari ayın sevklerini senkronize et (eski aylardan çöp veri çekmez)
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const lastDay = new Date(y, now.getMonth() + 1, 0).getDate();
    const currentMonthStart = `${y}-${m}-01`;
    const currentMonthEnd = `${y}-${m}-${String(lastDay).padStart(2, '0')}`;
    await reconcileWithTetkik(currentMonthStart, currentMonthEnd, true);

    // Otomatik Telegram Bot Başlatma (Aktif yapılandırılmışsa)
    try {
        const tgCfg = await db.get("SELECT * FROM telegram_config WHERE id = 1");
        if (tgCfg && tgCfg.is_active === 1 && tgCfg.bot_token) {
            console.log(`[Telegram Bot] Kayıtlı bot bulundu (@${tgCfg.bot_username || 'Bot'}), servis başlatılıyor...`);
            runTelegramPollLoop(tgCfg.bot_token).catch(err => console.error('[Telegram Bot] Başlatma hatası:', err));
        }
    } catch (err) {
        console.error('[Telegram Bot] Başlangıç hatası:', err);
    }

    // WhatsApp Servisini Arka Planda Başlat (Kayıtlı oturum varsa otomatik bağlanır)
    initWhatsApp().catch(err => console.error('[WhatsApp] Başlatma hatası:', err));
})();

// JWT Middleware
const authenticateToken = (req, res, next) => {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];
    if (!token) return res.status(401).json({ error: 'Erişim reddedildi.' });
    jwt.verify(token, JWT_SECRET, (err, user) => {
        if (err) return res.status(403).json({ error: 'Geçersiz token.' });
        // Özel amaçlı geçici jetonların (2FA giriş öncesi tempToken, OTP kanıt jetonu vb.)
        // normal oturum jetonu olarak kullanılmasını engelle
        if (user && user.purpose) {
            return res.status(403).json({ error: 'Geçersiz oturum jetonu.' });
        }
        req.user = user;
        next();
    });
};

// Rol Tabanlı Erişim Denetimi: Yalnızca Yönetici (Admin) Yetkisi Kontrolü
const requireAdmin = (req, res, next) => {
    if (!req.user || req.user.role !== 'admin') {
        return res.status(403).json({ error: 'Yetkisiz işlem. Bu alan için Yönetici (Admin) yetkisi gerekmektedir.' });
    }
    next();
};

// İstemci Gerçek IP Adresi (Cloudflare Tunnel CF-Connecting-IP Desteğiyle)
function getClientIp(req) {
    if (!req) return '127.0.0.1';
    return req.headers['cf-connecting-ip'] || req.ip || req.connection?.remoteAddress || req.headers['x-forwarded-for'] || '127.0.0.1';
}

// Güvenlik & İşlem Denetim Kaydı (Audit Logging)
async function logAuditEvent(req, action, details, status = 'SUCCESS', usernameOverride = null) {
    try {
        if (!db) return;
        const id = 'aud_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6);
        const ipAddr = req ? getClientIp(req) : 'SYSTEM';
        const username = usernameOverride || req?.user?.username || 'ANONYMOUS';
        const timestamp = new Date().toISOString();
        const detailsStr = typeof details === 'object' ? JSON.stringify(details) : String(details || '');

        await db.run(
            'INSERT INTO audit_logs (id, timestamp, ip, username, action, details, status) VALUES (?, ?, ?, ?, ?, ?, ?)',
            [id, timestamp, String(ipAddr), String(username), String(action), detailsStr, String(status)]
        );
    } catch (e) {
        console.error('[Audit Log] Kayıt hatası:', e);
    }
}

// Yardımcı: Kullanıcı DB Güvenli Okuma & Yazma
function readUsers() {
    if (!fs.existsSync(usersPath)) return [];
    try {
        return JSON.parse(fs.readFileSync(usersPath, 'utf-8'));
    } catch (_) {
        return [];
    }
}

function writeUsers(users) {
    fs.writeFileSync(usersPath, JSON.stringify(users, null, 2), 'utf-8');
}

// --- RFC 6238 TOTP (Google Authenticator) ALTYAPISI ---
const BASE32_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Encode(buffer) {
    let bits = 0;
    let value = 0;
    let output = '';
    for (let i = 0; i < buffer.length; i++) {
        value = (value << 8) | buffer[i];
        bits += 8;
        while (bits >= 5) {
            output += BASE32_CHARS[(value >>> (bits - 5)) & 31];
            bits -= 5;
        }
    }
    if (bits > 0) output += BASE32_CHARS[(value << (5 - bits)) & 31];
    return output;
}

function base32Decode(str) {
    str = String(str || '').replace(/=+$/, '').toUpperCase().replace(/[\s-]/g, '');
    let bits = 0;
    let value = 0;
    const bytes = [];
    for (let i = 0; i < str.length; i++) {
        const val = BASE32_CHARS.indexOf(str[i]);
        if (val === -1) continue;
        value = (value << 5) | val;
        bits += 5;
        if (bits >= 8) {
            bytes.push((value >>> (bits - 8)) & 255);
            bits -= 8;
        }
    }
    return Buffer.from(bytes);
}

function generateTOTPSecret(length = 20) {
    return base32Encode(crypto.randomBytes(length));
}

function generateHOTP(secretBuffer, counter) {
    const buf = Buffer.alloc(8);
    buf.writeBigUInt64BE(BigInt(counter));
    const hmac = crypto.createHmac('sha1', secretBuffer).update(buf).digest();
    const offset = hmac[hmac.length - 1] & 0x0f;
    const code = (
        ((hmac[offset] & 0x7f) << 24) |
        ((hmac[offset + 1] & 0xff) << 16) |
        ((hmac[offset + 2] & 0xff) << 8) |
        (hmac[offset + 3] & 0xff)
    ) % 1000000;
    return code.toString().padStart(6, '0');
}

function verifyTOTP(token, secret, window = 1) {
    if (!token || !secret) return false;
    const cleanToken = String(token).trim().replace(/\s/g, '');
    if (cleanToken.length !== 6 || !/^\d{6}$/.test(cleanToken)) return false;
    const step = 30;
    const currentTime = Math.floor(Date.now() / 1000 / step);
    try {
        const secretBuffer = base32Decode(secret);
        for (let errorWindow = -window; errorWindow <= window; errorWindow++) {
            const calculated = generateHOTP(secretBuffer, currentTime + errorWindow);
            if (calculated === cleanToken) return true;
        }
    } catch (_) {
        return false;
    }
    return false;
}

// --- HATALI GİRİŞ KİLİDİ (BRUTE-FORCE SALDIRI ÖNLEME) ---
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 15 * 60 * 1000; // 15 dakika kilit
const loginAttempts = new Map();

function getAttemptKey(req, username) {
    const ipAddr = getClientIp(req);
    const cleanUser = String(username || '').trim().toLowerCase();
    return `${ipAddr}:::${cleanUser}`;
}

function checkLoginLockout(key) {
    const record = loginAttempts.get(key);
    if (!record) return { isLocked: false, remainingAttempts: MAX_FAILED_ATTEMPTS };

    const now = Date.now();
    if (record.lockedUntil && now < record.lockedUntil) {
        const remainingMinutes = Math.ceil((record.lockedUntil - now) / 60000);
        return { isLocked: true, remainingMinutes };
    }

    if (record.lockedUntil && now >= record.lockedUntil) {
        loginAttempts.delete(key);
        return { isLocked: false, remainingAttempts: MAX_FAILED_ATTEMPTS };
    }

    return { 
        isLocked: false, 
        remainingAttempts: Math.max(0, MAX_FAILED_ATTEMPTS - record.count) 
    };
}

function recordFailedLogin(key) {
    const now = Date.now();
    const record = loginAttempts.get(key) || { count: 0, lockedUntil: null, lastAttempt: now };
    record.count += 1;
    record.lastAttempt = now;

    if (record.count >= MAX_FAILED_ATTEMPTS) {
        record.lockedUntil = now + LOCKOUT_DURATION_MS;
        loginAttempts.set(key, record);
        return { isLocked: true, remainingMinutes: 15 };
    }

    loginAttempts.set(key, record);
    return { 
        isLocked: false, 
        remainingAttempts: Math.max(0, MAX_FAILED_ATTEMPTS - record.count) 
    };
}

function clearFailedLogin(key) {
    loginAttempts.delete(key);
}

// --- FATURA KESİM TERMİNALİ PIN BRUTE-FORCE KORUMASI ---
const terminalAttempts = new Map();
const MAX_TERMINAL_FAILURES = 5;
const TERMINAL_LOCKOUT_MS = 15 * 60 * 1000; // 15 dakika kilit

function checkTerminalLockout(ipAddr) {
    const record = terminalAttempts.get(ipAddr);
    if (!record) return { isLocked: false, remainingAttempts: MAX_TERMINAL_FAILURES };
    const now = Date.now();
    if (record.lockedUntil && now < record.lockedUntil) {
        const remainingMinutes = Math.ceil((record.lockedUntil - now) / 60000);
        return { isLocked: true, remainingMinutes };
    }
    if (record.lockedUntil && now >= record.lockedUntil) {
        terminalAttempts.delete(ipAddr);
        return { isLocked: false, remainingAttempts: MAX_TERMINAL_FAILURES };
    }
    return { isLocked: false, remainingAttempts: Math.max(0, MAX_TERMINAL_FAILURES - record.count) };
}

function recordTerminalFailure(ipAddr) {
    const now = Date.now();
    const record = terminalAttempts.get(ipAddr) || { count: 0, lockedUntil: null };
    record.count += 1;
    if (record.count >= MAX_TERMINAL_FAILURES) {
        record.lockedUntil = now + TERMINAL_LOCKOUT_MS;
        terminalAttempts.set(ipAddr, record);
        return { isLocked: true, remainingMinutes: 15 };
    }
    terminalAttempts.set(ipAddr, record);
    return { isLocked: false, remainingAttempts: Math.max(0, MAX_TERMINAL_FAILURES - record.count) };
}

function clearTerminalFailure(ipAddr) {
    terminalAttempts.delete(ipAddr);
}

// --- WHATSAPP ONAY KODU (GİRİŞ & KRİTİK İŞLEM OTP) YÖNETİMİ ---
const loginOtpStore = new Map();  // userId -> { code, expiresAt, sentAt, phone }
const actionOtpStore = new Map(); // actionId -> { code, actionType, reasonDetail, userId, expiresAt }

function maskPhone(phone) {
    const clean = String(phone || '').replace(/\D/g, '');
    if (clean.length < 7) return clean;
    return clean.slice(0, 4) + '****' + clean.slice(-4);
}

function generateSixDigitOtp() {
    return String(Math.floor(100000 + Math.random() * 900000));
}

async function sendSecurityWhatsAppOtp(targetPhoneRaw, messageText) {
    const formatted = formatPhoneForWhatsApp(targetPhoneRaw);
    if (!formatted) throw new Error('Geçerli bir WhatsApp telefon numarası bulunamadı.');
    if (!isWaConnected || !waSocket) throw new Error('WhatsApp hattı bağlı değil.');
    const jid = `${formatted}@s.whatsapp.net`;
    await waSocket.sendMessage(jid, { text: messageText });
    return formatted;
}

// --- LOGIN ENDPOINT ---
// WhatsApp Giriş Onay Kodu (OTP) Açık/Kapalı Ayarı
async function isWaLoginOtpEnabled() {
    if (!db) return true;
    try {
        const row = await db.get("SELECT data FROM global_settings WHERE id = 1");
        if (!row?.data) return true;
        const parsed = JSON.parse(row.data);
        return parsed.waLoginOtpEnabled !== false;
    } catch (_) {
        return true;
    }
}

app.get('/api/auth/wa-otp-setting', authenticateToken, async (req, res) => {
    try {
        const enabled = await isWaLoginOtpEnabled();
        res.json({ enabled });
    } catch (e) {
        res.status(500).json({ error: 'Ayar okunamadı: ' + e.message });
    }
});

app.post('/api/auth/wa-otp-setting', authenticateToken, async (req, res) => {
    try {
        if (!db) return res.status(500).json({ error: 'Veritabanı hazır değil.' });
        const enabled = req.body?.enabled === true || req.body?.enabled === 'true';
        const row = await db.get("SELECT data FROM global_settings WHERE id = 1");
        let globalSettings = {};
        try { if (row?.data) globalSettings = JSON.parse(row.data); } catch (_) {}
        globalSettings.waLoginOtpEnabled = enabled;
        await db.run("INSERT OR REPLACE INTO global_settings (id, data) VALUES (1, ?)", [JSON.stringify(globalSettings)]);
        await logAuditEvent(req, 'WA_LOGIN_OTP_TOGGLED', { enabled }, 'SUCCESS');
        io.emit('db_updated');
        res.json({
            success: true,
            enabled,
            message: enabled
                ? 'WhatsApp giriş onay kodu aktif edildi.'
                : 'WhatsApp giriş onay kodu kapatıldı. Artık girişte WhatsApp kodu istenmez.'
        });
    } catch (e) {
        res.status(500).json({ error: 'Ayar kaydedilemedi: ' + e.message });
    }
});

app.post('/api/login', async (req, res) => {
    const { username, password } = req.body;
    const cleanUser = (username || '').trim();
    const key = getAttemptKey(req, cleanUser);

    // 1. Kilit Kontrolü
    const lockout = checkLoginLockout(key);
    if (lockout.isLocked) {
        await logAuditEvent(req, 'ACCOUNT_LOCKOUT', { username: cleanUser, remainingMinutes: lockout.remainingMinutes }, 'LOCKED', cleanUser);
        return res.status(429).json({
            error: `Çok fazla hatalı giriş denemesi yapıldı. Hesabınız ${lockout.remainingMinutes} dakika kilitlendi. Lütfen bekleyiniz.`
        });
    }

    const users = readUsers();
    if (!users || users.length === 0) return res.status(500).json({ error: 'Kullanıcı veritabanı bulunamadı.' });

    const user = users.find(u => u.username.toLowerCase() === cleanUser.toLowerCase());
    if (!user || !bcrypt.compareSync(password || '', user.password)) {
        const failStatus = recordFailedLogin(key);
        if (failStatus.isLocked) {
            await logAuditEvent(req, 'ACCOUNT_LOCKOUT', { username: cleanUser, remainingMinutes: failStatus.remainingMinutes }, 'LOCKED', cleanUser);
            return res.status(429).json({
                error: `5 kez hatalı giriş yapıldı. Güvenliğiniz için hesabınız ${failStatus.remainingMinutes} dakika süreyle kilitlendi.`
            });
        }
        await logAuditEvent(req, 'LOGIN_FAILED', { username: cleanUser, remainingAttempts: failStatus.remainingAttempts }, 'FAILURE', cleanUser);
        return res.status(400).json({
            error: `Hatalı kullanıcı adı veya şifre. Kalan deneme hakkı: ${failStatus.remainingAttempts}`
        });
    }

    // 2. Şifre Doğru! WhatsApp Onay Kodu ve/veya Google Authenticator (2FA) Kontrolü:
    const hasGoogle2FA = Boolean(user.twoFactorEnabled && user.twoFactorSecret);
    const userWaPhone = formatPhoneForWhatsApp(user.phone);
    const waLoginOtpEnabled = await isWaLoginOtpEnabled();
    const canSendWaOtp = Boolean(waLoginOtpEnabled && userWaPhone && isWaConnected && waSocket);

    if (canSendWaOtp || hasGoogle2FA) {
        const tempToken = jwt.sign(
            { id: user.id, username: user.username, role: user.role || 'user', purpose: '2fa_login' },
            JWT_SECRET,
            { expiresIn: '5m' }
        );

        let whatsappSent = false;
        let maskedPhone = userWaPhone ? maskPhone(userWaPhone) : '';

        if (canSendWaOtp) {
            const otpCode = generateSixDigitOtp();
            const otpMessage =
                `🔐 *OSGB ProFinans — SİSTEME GİRİŞ ONAY KODU*\n` +
                `━━━━━━━━━━━━━━━━━━━━━\n` +
                `📌 *Sebep:* Sisteme Giriş Doğrulaması\n` +
                `👤 *Kullanıcı:* ${user.username}\n` +
                `🔑 *Onay Kodunuz:* *${otpCode}*\n` +
                `⏰ *Geçerlilik:* 5 Dakika\n` +
                `━━━━━━━━━━━━━━━━━━━━━\n` +
                `Bu giriş işlemini siz yapmadıysanız kodu kimseyle paylaşmayın.`;

            try {
                await sendSecurityWhatsAppOtp(userWaPhone, otpMessage);
                loginOtpStore.set(String(user.id), {
                    code: otpCode,
                    expiresAt: Date.now() + 5 * 60 * 1000,
                    sentAt: Date.now(),
                    phone: userWaPhone
                });
                whatsappSent = true;
            } catch (waErr) {
                console.error('[Login WA OTP] Gönderim hatası:', waErr.message);
            }
        }

        if (whatsappSent || hasGoogle2FA) {
            const twoFactorMethod = whatsappSent && hasGoogle2FA ? 'BOTH' : (whatsappSent ? 'WHATSAPP' : 'GOOGLE');
            await logAuditEvent(req, 'LOGIN_2FA_PROMPT', { username: user.username, method: twoFactorMethod }, 'PENDING', user.username);
            return res.json({
                require2FA: true,
                twoFactorMethod,
                whatsappSent,
                maskedPhone,
                tempToken,
                username: user.username,
                message: whatsappSent && hasGoogle2FA
                    ? `WhatsApp (${maskedPhone}) onay kodunu veya Google Authenticator kodunuzu giriniz.`
                    : (whatsappSent
                        ? `Telefonunuza (${maskedPhone}) WhatsApp ile gönderilen 6 haneli giriş onay kodunu giriniz.`
                        : 'Lütfen Google Authenticator uygulamanızdaki 6 haneli doğrulama kodunu giriniz.')
            });
        }
    }

    // 2FA ve WhatsApp OTP aktif değilse (veya WhatsApp o an bağlı değilse kilitlenmeyi önlemek için) giriş tamamlanır
    clearFailedLogin(key);
    const token = jwt.sign({ id: user.id, username: user.username, role: user.role || 'user' }, JWT_SECRET, { expiresIn: '12h' });
    await logAuditEvent(req, 'LOGIN_SUCCESS', { username: user.username, role: user.role || 'user' }, 'SUCCESS', user.username);
    res.json({ token, username: user.username, role: user.role || 'user', phone: user.phone || '' });
});

// --- GİRİŞ WHATSAPP ONAY KODUNU TEKRAR GÖNDER ---
app.post('/api/login/resend-wa-otp', async (req, res) => {
    try {
        const { tempToken } = req.body;
        if (!tempToken) return res.status(400).json({ error: 'Oturum anahtarı eksik.' });

        let payload;
        try {
            payload = jwt.verify(tempToken, JWT_SECRET);
            if (payload.purpose !== '2fa_login') return res.status(401).json({ error: 'Geçersiz oturum.' });
        } catch (_) {
            return res.status(401).json({ error: 'Oturum süresi doldu. Lütfen tekrar giriş yapınız.' });
        }

        const users = readUsers();
        const user = users.find(u => String(u.id) === String(payload.id));
        if (!user) return res.status(404).json({ error: 'Kullanıcı bulunamadı.' });

        const userWaPhone = formatPhoneForWhatsApp(user.phone);
        if (!userWaPhone) return res.status(400).json({ error: 'Kullanıcıya kayıtlı telefon numarası yok.' });
        if (!isWaConnected || !waSocket) return res.status(503).json({ error: 'WhatsApp hattı şu an bağlı değil.' });

        const prev = loginOtpStore.get(String(user.id));
        if (prev && (Date.now() - prev.sentAt) < 25000) {
            const waitSec = Math.ceil((25000 - (Date.now() - prev.sentAt)) / 1000);
            return res.status(429).json({ error: `Yeni kod istemek için ${waitSec} saniye bekleyiniz.` });
        }

        const otpCode = generateSixDigitOtp();
        const otpMessage =
            `🔐 *OSGB ProFinans — SİSTEME GİRİŞ ONAY KODU*\n` +
            `━━━━━━━━━━━━━━━━━━━━━\n` +
            `📌 *Sebep:* Sisteme Giriş Doğrulaması (Yeniden Gönderim)\n` +
            `👤 *Kullanıcı:* ${user.username}\n` +
            `🔑 *Onay Kodunuz:* *${otpCode}*\n` +
            `⏰ *Geçerlilik:* 5 Dakika\n` +
            `━━━━━━━━━━━━━━━━━━━━━\n` +
            `Bu giriş işlemini siz yapmadıysanız kodu kimseyle paylaşmayın.`;

        await sendSecurityWhatsAppOtp(userWaPhone, otpMessage);
        loginOtpStore.set(String(user.id), {
            code: otpCode,
            expiresAt: Date.now() + 5 * 60 * 1000,
            sentAt: Date.now(),
            phone: userWaPhone
        });

        res.json({ success: true, maskedPhone: maskPhone(userWaPhone), message: 'Yeni giriş onay kodu WhatsApp ile gönderildi.' });
    } catch (e) {
        res.status(500).json({ error: 'Onay kodu gönderilemedi: ' + e.message });
    }
});

// --- 2FA (WHATSAPP OTP / GOOGLE AUTHENTICATOR) İLE GİRİŞİ TAMAMLAMA ENDPOINT'İ ---
app.post('/api/login/2fa', async (req, res) => {
    const { tempToken, code } = req.body;
    if (!tempToken || !code) {
        return res.status(400).json({ error: 'Doğrulama kodu ve oturum anahtarı gereklidir.' });
    }

    let payload;
    try {
        payload = jwt.verify(tempToken, JWT_SECRET);
        if (payload.purpose !== '2fa_login') {
            return res.status(401).json({ error: 'Geçersiz 2FA oturumu.' });
        }
    } catch (_) {
        return res.status(401).json({ error: 'Doğrulama oturumu zaman aşımına uğradı. Lütfen kullanıcı adı ve şifrenizle baştan giriş yapınız.' });
    }

    const key = getAttemptKey(req, payload.username);
    const lockout = checkLoginLockout(key);
    if (lockout.isLocked) {
        await logAuditEvent(req, 'ACCOUNT_LOCKOUT', { username: payload.username, remainingMinutes: lockout.remainingMinutes }, 'LOCKED', payload.username);
        return res.status(429).json({
            error: `Çok fazla hatalı kod denemesi yapıldı. Hesabınız ${lockout.remainingMinutes} dakika kilitlendi.`
        });
    }

    const users = readUsers();
    const user = users.find(u => String(u.id) === String(payload.id));
    if (!user) {
        return res.status(404).json({ error: 'Kullanıcı bulunamadı.' });
    }

    const cleanCode = String(code).trim();
    let isValid = false;
    let verifiedBy = '';

    // 1. Önce WhatsApp Giriş Onay Kodunu kontrol et
    const waOtpRecord = loginOtpStore.get(String(user.id));
    if (waOtpRecord && Date.now() <= waOtpRecord.expiresAt && waOtpRecord.code === cleanCode) {
        isValid = true;
        verifiedBy = 'WHATSAPP_OTP';
        loginOtpStore.delete(String(user.id));
    }

    // 2. Değilse ve Google Authenticator aktifse TOTP kontrol et
    if (!isValid && user.twoFactorEnabled && user.twoFactorSecret) {
        const rawSecret = decryptSecret(user.twoFactorSecret);
        if (verifyTOTP(cleanCode, rawSecret, 1)) {
            isValid = true;
            verifiedBy = 'GOOGLE_TOTP';
            loginOtpStore.delete(String(user.id));
        }
    }

    if (!isValid) {
        const failStatus = recordFailedLogin(key);
        if (failStatus.isLocked) {
            await logAuditEvent(req, 'ACCOUNT_LOCKOUT', { username: payload.username, remainingMinutes: failStatus.remainingMinutes }, 'LOCKED', payload.username);
            return res.status(429).json({
                error: `5 kez hatalı kod girildi. Hesabınız ${failStatus.remainingMinutes} dakika kilitlendi.`
            });
        }
        await logAuditEvent(req, '2FA_FAILED', { username: payload.username, remainingAttempts: failStatus.remainingAttempts }, 'FAILURE', payload.username);
        return res.status(400).json({
            error: `Hatalı veya süresi dolmuş onay kodu. Kalan deneme hakkı: ${failStatus.remainingAttempts}`
        });
    }

    // Doğrulama Başarılı!
    clearFailedLogin(key);
    const token = jwt.sign({ id: user.id, username: user.username, role: user.role || 'user' }, JWT_SECRET, { expiresIn: '12h' });
    await logAuditEvent(req, 'LOGIN_2FA_SUCCESS', { username: user.username, role: user.role || 'user', verifiedBy }, 'SUCCESS', user.username);
    res.json({ token, username: user.username, role: user.role || 'user', phone: user.phone || '' });
});

// --- KRİTİK İŞLEMLER (FABRİKA AYARI / VERİ SİLME) İÇİN YETKİLİ TELEFON WHATSAPP ONAY KODU ---
app.post('/api/security/request-action-otp', authenticateToken, async (req, res) => {
    try {
        const { actionType = 'DELETE_DATA', reasonDetail = '' } = req.body;
        const managerPhoneRaw = await getReconciliationManagerPhone();
        const managerPhone = formatPhoneForWhatsApp(managerPhoneRaw);

        if (!managerPhone) {
            return res.status(400).json({
                error: 'Yetkili telefon numarası tanımlı değil! Lütfen Ayarlar > Sıfırlama & Bakım veya Cari Mutabakat > Yönetici Bildirim Hattı kısmından yetkili telefon numarasını kaydedin.'
            });
        }
        if (!isWaConnected || !waSocket) {
            return res.status(503).json({
                error: 'WhatsApp hattı bağlı değil. Silme / sıfırlama onay kodu gönderilebilmesi için önce WhatsApp bağlantısını aktif edin.'
            });
        }

        const otpCode = generateSixDigitOtp();
        const actionId = `act_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;

        let title = '⚠️ *OSGB ProFinans — VERİ SİLME ONAY KODU*';
        let reasonLine = `VERİ SİLME${reasonDetail ? ' (' + String(reasonDetail).slice(0, 120) + ')' : ''}`;
        if (actionType === 'FACTORY_RESET') {
            title = '🚨 *OSGB ProFinans — FABRİKA AYARLARINA DÖNME ONAY KODU*';
            reasonLine = 'FABRİKA AYARLARINA DÖNME (Tüm Verilerin Sıfırlanması)';
        } else if (actionType === 'CLEAR_TRANSACTIONS') {
            title = '⚠️ *OSGB ProFinans — VERİ SİLME ONAY KODU*';
            reasonLine = 'VERİ SİLME (Tüm Cari Hareketlerin Temizlenmesi)';
        }

        const messageText =
            `${title}\n` +
            `━━━━━━━━━━━━━━━━━━━━━\n` +
            `📌 *Sebep:* ${reasonLine}\n` +
            `👤 *İşlemi İsteyen:* ${req.user?.username || 'Bilinmiyor'}\n` +
            `🔑 *Yetkili Onay Kodu:* *${otpCode}*\n` +
            `⏰ *Geçerlilik:* 5 Dakika\n` +
            `━━━━━━━━━━━━━━━━━━━━━\n` +
            `Bu işlem geri alınamaz. Onaylamıyorsanız kodu paylaşmayınız.`;

        await sendSecurityWhatsAppOtp(managerPhone, messageText);

        actionOtpStore.set(actionId, {
            code: otpCode,
            actionType,
            reasonDetail: String(reasonDetail || ''),
            userId: req.user?.id,
            username: req.user?.username,
            attempts: 0,
            expiresAt: Date.now() + 5 * 60 * 1000
        });

        await logAuditEvent(req, 'SECURITY_ACTION_OTP_SENT', { actionType, reasonDetail, target: maskPhone(managerPhone) }, 'PENDING');

        res.json({
            success: true,
            actionId,
            maskedPhone: maskPhone(managerPhone),
            message: `Onay kodu yetkili telefon numarasına (${maskPhone(managerPhone)}) WhatsApp ile gönderildi.`
        });
    } catch (e) {
        console.error('[Action OTP] Hata:', e);
        res.status(500).json({ error: 'Yetkili onay kodu gönderilemedi: ' + e.message });
    }
});

app.post('/api/security/verify-action-otp', authenticateToken, async (req, res) => {
    try {
        const { actionId, code, actionType } = req.body;
        if (!actionId || !code) {
            return res.status(400).json({ error: 'Onay kodu gereklidir.' });
        }

        const record = actionOtpStore.get(actionId);
        if (!record) {
            return res.status(400).json({ error: 'Geçersiz veya kullanılmış onay isteği. Lütfen yeni kod isteyin.' });
        }
        if (Date.now() > record.expiresAt) {
            actionOtpStore.delete(actionId);
            return res.status(400).json({ error: 'Onay kodunun süresi dolmuş (5 dk). Lütfen yeni kod isteyin.' });
        }
        if (actionType && record.actionType !== actionType) {
            return res.status(400).json({ error: 'Bu onay kodu bu işlem için geçerli değildir.' });
        }
        if (String(code).trim() !== record.code) {
            record.attempts = (record.attempts || 0) + 1;
            await logAuditEvent(req, 'SECURITY_ACTION_OTP_FAILED', { actionType: record.actionType, reasonDetail: record.reasonDetail, attempts: record.attempts }, 'FAILURE');
            if (record.attempts >= 5) {
                actionOtpStore.delete(actionId);
                return res.status(429).json({ error: 'Çok fazla hatalı kod denemesi. Güvenlik için bu onay kodu iptal edildi, lütfen yeni kod isteyin.' });
            }
            return res.status(400).json({ error: `Hatalı onay kodu. Kalan deneme hakkı: ${5 - record.attempts}` });
        }

        actionOtpStore.delete(actionId);

        // Kısa ömürlü (2 dk) tek kullanımlık doğrulama kanıtı üret (jti ile tekrar kullanım korumalı)
        const otpProofToken = jwt.sign(
            { purpose: 'action_otp_verified', actionType: record.actionType, userId: req.user?.id, jti: crypto.randomUUID() },
            JWT_SECRET,
            { expiresIn: '2m' }
        );

        await logAuditEvent(req, 'SECURITY_ACTION_OTP_VERIFIED', { actionType: record.actionType, reasonDetail: record.reasonDetail }, 'SUCCESS');
        res.json({ success: true, otpProofToken });
    } catch (e) {
        res.status(500).json({ error: 'Doğrulama hatası: ' + e.message });
    }
});

// Tek kullanımlık OTP kanıt jetonu tüketim kaydı (replay koruması)
const consumedActionOtpJtis = new Map();
function consumeActionOtpProof(otpProofToken, expectedActionType) {
    const now = Date.now();
    for (const [k, ts] of consumedActionOtpJtis.entries()) {
        if (now - ts > 5 * 60 * 1000) consumedActionOtpJtis.delete(k);
    }
    const p = jwt.verify(otpProofToken || '', JWT_SECRET);
    if (!p || p.purpose !== 'action_otp_verified' || p.actionType !== expectedActionType || !p.jti) {
        return false;
    }
    if (consumedActionOtpJtis.has(p.jti)) {
        return false;
    }
    consumedActionOtpJtis.set(p.jti, now);
    return true;
}

// Yetkili Onay Kodu İle Fabrika Ayarlarına Dönme
app.post('/api/system/factory-reset', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const { otpProofToken } = req.body;
        try {
            if (!consumeActionOtpProof(otpProofToken, 'FACTORY_RESET')) {
                return res.status(403).json({ error: 'Fabrika ayarlarına dönmek için geçerli ve kullanılmamış yetkili telefon onay kodu zorunludur.' });
            }
        } catch (_) {
            return res.status(403).json({ error: 'Fabrika ayarlarına dönmek için yetkili telefon onay kodu zorunludur.' });
        }

        // Güvenlik için sıfırlamadan önce mutlaka son bir yedek al
        try { await createDatabaseBackup(); } catch (_) {}

        await db.run('DELETE FROM firms');
        await db.run('DELETE FROM transactions');
        await db.run('DELETE FROM preparation');
        await db.run('DELETE FROM expenses');
        await db.run('DELETE FROM external_health');
        await db.run('DELETE FROM reconciliations');

        await logAuditEvent(req, 'SYSTEM_FACTORY_RESET', { verifiedByOtp: true }, 'SUCCESS');
        io.emit('db_updated');
        res.json({ success: true, message: 'Tüm veriler yetkili onayı ile sıfırlandı.' });
    } catch (e) {
        res.status(500).json({ error: 'Sıfırlama hatası: ' + e.message });
    }
});

// Yetkili Onay Kodu İle Tüm Cari Hareketleri Temizleme
app.post('/api/system/clear-transactions', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const { otpProofToken } = req.body;
        try {
            if (!consumeActionOtpProof(otpProofToken, 'CLEAR_TRANSACTIONS')) {
                return res.status(403).json({ error: 'Cari hareketleri silmek için geçerli ve kullanılmamış yetkili telefon onay kodu zorunludur.' });
            }
        } catch (_) {
            return res.status(403).json({ error: 'Cari hareketleri silmek için yetkili telefon onay kodu zorunludur.' });
        }

        try { await createDatabaseBackup(); } catch (_) {}
        await db.run('DELETE FROM transactions');

        await logAuditEvent(req, 'SYSTEM_CLEAR_TRANSACTIONS', { verifiedByOtp: true }, 'SUCCESS');
        io.emit('db_updated');
        res.json({ success: true, message: 'Tüm cari hareketler yetkili onayı ile temizlendi.' });
    } catch (e) {
        res.status(500).json({ error: 'Cari hareketler temizlenemedi: ' + e.message });
    }
});

// --- ME (Mevcut Oturum Bilgisi) ---
app.get('/api/me', authenticateToken, (req, res) => {
    const users = readUsers();
    const user = users.find(u => u.id === req.user.id || u.username.toLowerCase() === (req.user.username || '').toLowerCase());
    if (!user) return res.status(404).json({ error: 'Kullanıcı bulunamadı.' });
    res.json({ 
        id: user.id, 
        username: user.username, 
        role: user.role || 'user', 
        phone: user.phone || '',
        twoFactorEnabled: !!user.twoFactorEnabled,
        createdAt: user.createdAt || null 
    });
});

// --- KULLANICI KENDİ BİLGİLERİNİ GÜNCELLEME (Kullanıcı Adı / Şifre Değiştirme) ---
app.post('/api/users/change-credentials', authenticateToken, async (req, res) => {
    try {
        const { currentPassword, newUsername, newPassword } = req.body;
        if (!currentPassword) {
            return res.status(400).json({ error: 'Mevcut şifrenizi girmeniz gerekmektedir.' });
        }

        const users = readUsers();
        const userIndex = users.findIndex(u => u.id === req.user.id || u.username.toLowerCase() === (req.user.username || '').toLowerCase());
        if (userIndex === -1) {
            return res.status(404).json({ error: 'Kullanıcı bulunamadı.' });
        }

        const user = users[userIndex];
        if (!bcrypt.compareSync(currentPassword, user.password)) {
            await logAuditEvent(req, 'CREDENTIAL_CHANGE_FAILED', { error: 'Hatalı mevcut şifre' }, 'FAILURE');
            return res.status(400).json({ error: 'Mevcut şifreniz hatalı.' });
        }

        let usernameChanged = false;
        if (newUsername && newUsername.trim() && newUsername.trim() !== user.username) {
            const trimmed = newUsername.trim();
            if (trimmed.length < 3) {
                return res.status(400).json({ error: 'Yeni kullanıcı adı en az 3 karakter olmalıdır.' });
            }
            const exists = users.some(u => u.id !== user.id && u.username.toLowerCase() === trimmed.toLowerCase());
            if (exists) {
                return res.status(400).json({ error: 'Bu kullanıcı adı zaten başka bir hesap tarafından kullanılıyor.' });
            }
            user.username = trimmed;
            usernameChanged = true;
        }

        let passwordChanged = false;
        if (newPassword && newPassword.trim()) {
            const trimmedPass = newPassword.trim();
            if (trimmedPass.length < 4) {
                return res.status(400).json({ error: 'Yeni şifre en az 4 karakter olmalıdır.' });
            }
            user.password = bcrypt.hashSync(trimmedPass, 10);
            passwordChanged = true;
        }

        if (!usernameChanged && !passwordChanged) {
            return res.status(400).json({ error: 'Herhangi bir değişiklik belirtilmedi.' });
        }

        user.updatedAt = new Date().toISOString();
        users[userIndex] = user;
        writeUsers(users);

        const newToken = jwt.sign({ id: user.id, username: user.username, role: user.role || 'user' }, JWT_SECRET, { expiresIn: '12h' });
        await logAuditEvent(req, 'CREDENTIALS_CHANGED', { username: user.username, usernameChanged, passwordChanged }, 'SUCCESS');

        res.json({
            success: true,
            message: 'Bilgileriniz başarıyla güncellendi.',
            token: newToken,
            username: user.username,
            role: user.role || 'user'
        });
    } catch (e) {
        console.error('Kullanıcı güncelleme hatası:', e);
        res.status(500).json({ error: 'Kullanıcı bilgileri güncellenemedi.' });
    }
});

// --- 2FA (GOOGLE AUTHENTICATOR) KURULUMU VE YÖNETİMİ ---
app.post('/api/2fa/setup', authenticateToken, (req, res) => {
    try {
        const users = readUsers();
        const user = users.find(u => u.id === req.user.id || u.username.toLowerCase() === (req.user.username || '').toLowerCase());
        if (!user) return res.status(404).json({ error: 'Kullanıcı bulunamadı.' });

        const secret = generateTOTPSecret(20);
        const appName = 'OSGB ProFinans';
        const otpauthUrl = `otpauth://totp/${encodeURIComponent(appName)}:${encodeURIComponent(user.username)}?secret=${secret}&issuer=${encodeURIComponent(appName)}`;

        res.json({
            secret,
            otpauthUrl,
            username: user.username
        });
    } catch (e) {
        console.error('2FA kurulum hatası:', e);
        res.status(500).json({ error: '2FA kurulumu başlatılamadı.' });
    }
});

app.post('/api/2fa/verify-and-enable', authenticateToken, async (req, res) => {
    try {
        const { secret, code } = req.body;
        if (!secret || !code) {
            return res.status(400).json({ error: 'Gizli anahtar ve 6 haneli doğrulama kodu gereklidir.' });
        }

        const isValid = verifyTOTP(code, secret, 1);
        if (!isValid) {
            return res.status(400).json({ error: 'Doğrulama kodu hatalı. Lütfen Google Authenticator uygulamasındaki 6 haneli kodu tekrar kontrol ediniz.' });
        }

        const users = readUsers();
        const userIndex = users.findIndex(u => u.id === req.user.id || u.username.toLowerCase() === (req.user.username || '').toLowerCase());
        if (userIndex === -1) return res.status(404).json({ error: 'Kullanıcı bulunamadı.' });

        users[userIndex].twoFactorEnabled = true;
        users[userIndex].twoFactorSecret = encryptSecret(secret); // AES-256-GCM ile diskte şifrele
        users[userIndex].twoFactorActivatedAt = new Date().toISOString();
        writeUsers(users);

        await logAuditEvent(req, '2FA_ENABLED', { username: req.user.username }, 'SUCCESS');

        res.json({
            success: true,
            message: 'Google Authenticator (2FA) başarıyla aktif edildi. Artık girişlerde 6 haneli kod istenecektir.'
        });
    } catch (e) {
        console.error('2FA aktif etme hatası:', e);
        res.status(500).json({ error: '2FA aktif edilemedi.' });
    }
});

app.post('/api/2fa/disable', authenticateToken, async (req, res) => {
    try {
        const { currentPassword } = req.body;
        if (!currentPassword) {
            return res.status(400).json({ error: '2FA kapatmak için mevcut şifrenizi girmelisiniz.' });
        }

        const users = readUsers();
        const userIndex = users.findIndex(u => u.id === req.user.id || u.username.toLowerCase() === (req.user.username || '').toLowerCase());
        if (userIndex === -1) return res.status(404).json({ error: 'Kullanıcı bulunamadı.' });

        const user = users[userIndex];
        if (!bcrypt.compareSync(currentPassword, user.password)) {
            await logAuditEvent(req, '2FA_DISABLE_FAILED', { error: 'Hatalı şifre' }, 'FAILURE');
            return res.status(400).json({ error: 'Mevcut şifreniz hatalı.' });
        }

        user.twoFactorEnabled = false;
        user.twoFactorSecret = null;
        user.twoFactorDisabledAt = new Date().toISOString();
        users[userIndex] = user;
        writeUsers(users);

        await logAuditEvent(req, '2FA_DISABLED', { username: req.user.username }, 'SUCCESS');

        res.json({
            success: true,
            message: 'İki Adımlı Doğrulama (2FA) devre dışı bırakıldı.'
        });
    } catch (e) {
        console.error('2FA devre dışı bırakma hatası:', e);
        res.status(500).json({ error: '2FA devre dışı bırakılamadı.' });
    }
});

// --- KULLANICI LİSTESİ (Admin) ---
app.get('/api/users', authenticateToken, requireAdmin, (req, res) => {
    try {
        const users = readUsers();
        res.json(users.map(u => ({
            id: u.id,
            username: u.username,
            role: u.role || 'user',
            phone: u.phone || '',
            twoFactorEnabled: !!u.twoFactorEnabled,
            createdAt: u.createdAt || null,
            updatedAt: u.updatedAt || null
        })));
    } catch (e) {
        res.status(500).json({ error: 'Kullanıcı listesi alınamadı.' });
    }
});

// --- YENİ KULLANICI EKLEME (Admin) ---
app.post('/api/users', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const { username, password, role = 'user', phone = '', twoFactorEnabled = false } = req.body;
        if (!username || !username.trim()) {
            return res.status(400).json({ error: 'Kullanıcı adı gereklidir.' });
        }
        const trimmed = username.trim();
        if (trimmed.length < 3) {
            return res.status(400).json({ error: 'Kullanıcı adı en az 3 karakter olmalıdır.' });
        }
        if (!password || password.trim().length < 4) {
            return res.status(400).json({ error: 'Şifre en az 4 karakter olmalıdır.' });
        }
        const cleanPhone = String(phone || '').trim();
        const phoneDigits = cleanPhone.replace(/\D/g, '');
        if (phoneDigits.length < 10) {
            return res.status(400).json({ error: 'Kullanıcı için geçerli bir WhatsApp telefon numarası (en az 10 hane) zorunludur.' });
        }

        const users = readUsers();
        const exists = users.some(u => u.username.toLowerCase() === trimmed.toLowerCase());
        if (exists) {
            return res.status(400).json({ error: 'Bu kullanıcı adı zaten mevcut.' });
        }

        const secret = twoFactorEnabled ? encryptSecret(generateTOTPSecret(20)) : null;

        const newUser = {
            id: Date.now(),
            username: trimmed,
            password: bcrypt.hashSync(password.trim(), 10),
            role: role === 'admin' ? 'admin' : 'user',
            phone: cleanPhone,
            twoFactorEnabled: !!twoFactorEnabled,
            twoFactorSecret: secret,
            createdAt: new Date().toISOString()
        };

        users.push(newUser);
        writeUsers(users);

        await logAuditEvent(req, 'USER_CREATED', { username: trimmed, role: newUser.role, phone: maskPhone(cleanPhone), twoFactorEnabled: newUser.twoFactorEnabled }, 'SUCCESS');

        res.json({
            success: true,
            message: 'Yeni kullanıcı başarıyla eklendi.',
            user: {
                id: newUser.id,
                username: newUser.username,
                role: newUser.role,
                phone: newUser.phone,
                twoFactorEnabled: newUser.twoFactorEnabled,
                createdAt: newUser.createdAt
            }
        });
    } catch (e) {
        console.error('Kullanıcı ekleme hatası:', e);
        res.status(500).json({ error: 'Kullanıcı eklenemedi.' });
    }
});

// --- KULLANICI DÜZENLEME / ŞİFRE SIFIRLAMA (Admin) ---
app.put('/api/users/:id', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const targetId = req.params.id;
        const { username, password, role, phone, twoFactorEnabled } = req.body;
        const users = readUsers();
        const userIndex = users.findIndex(u => String(u.id) === String(targetId));
        if (userIndex === -1) {
            return res.status(404).json({ error: 'Kullanıcı bulunamadı.' });
        }

        const user = users[userIndex];

        if (phone !== undefined) {
            const cleanPhone = String(phone || '').trim();
            if (cleanPhone.replace(/\D/g, '').length < 10) {
                return res.status(400).json({ error: 'Kullanıcı için geçerli bir WhatsApp telefon numarası (en az 10 hane) zorunludur.' });
            }
            user.phone = cleanPhone;
        } else if (!user.phone || String(user.phone).replace(/\D/g, '').length < 10) {
            return res.status(400).json({ error: 'Kullanıcı için geçerli bir WhatsApp telefon numarası (en az 10 hane) zorunludur.' });
        }

        if (username && username.trim() && username.trim() !== user.username) {
            const trimmed = username.trim();
            if (trimmed.length < 3) return res.status(400).json({ error: 'Kullanıcı adı en az 3 karakter olmalıdır.' });
            const exists = users.some(u => String(u.id) !== String(targetId) && u.username.toLowerCase() === trimmed.toLowerCase());
            if (exists) return res.status(400).json({ error: 'Bu kullanıcı adı zaten kullanılıyor.' });
            user.username = trimmed;
        }

        if (password && password.trim()) {
            if (password.trim().length < 4) return res.status(400).json({ error: 'Şifre en az 4 karakter olmalıdır.' });
            user.password = bcrypt.hashSync(password.trim(), 10);
        }

        if (role) {
            if (user.role === 'admin' && role !== 'admin') {
                const adminCount = users.filter(u => u.role === 'admin').length;
                if (adminCount <= 1) {
                    return res.status(400).json({ error: 'Sistemdeki tek yönetici yetkisini kaldıramazsınız.' });
                }
            }
            user.role = role === 'admin' ? 'admin' : 'user';
        }

        if (typeof twoFactorEnabled === 'boolean') {
            if (!twoFactorEnabled) {
                user.twoFactorEnabled = false;
                user.twoFactorSecret = null;
            } else if (!user.twoFactorSecret) {
                user.twoFactorSecret = encryptSecret(generateTOTPSecret(20));
                user.twoFactorEnabled = true;
            } else {
                user.twoFactorEnabled = true;
            }
        }

        user.updatedAt = new Date().toISOString();
        users[userIndex] = user;
        writeUsers(users);

        await logAuditEvent(req, 'USER_UPDATED', { targetId, username: user.username, role: user.role, twoFactorEnabled: user.twoFactorEnabled }, 'SUCCESS');

        res.json({
            success: true,
            message: 'Kullanıcı bilgileri güncellendi.',
            user: { 
                id: user.id, 
                username: user.username, 
                role: user.role, 
                phone: user.phone || '',
                twoFactorEnabled: !!user.twoFactorEnabled, 
                updatedAt: user.updatedAt 
            }
        });
    } catch (e) {
        console.error('Kullanıcı güncelleme hatası:', e);
        res.status(500).json({ error: 'Kullanıcı güncellenemedi.' });
    }
});

// --- KULLANICI 2FA SIFIRLAMA (Admin) ---
app.post('/api/users/:id/reset-2fa', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const targetId = req.params.id;
        const users = readUsers();
        const userIndex = users.findIndex(u => String(u.id) === String(targetId));
        if (userIndex === -1) {
            return res.status(404).json({ error: 'Kullanıcı bulunamadı.' });
        }

        users[userIndex].twoFactorEnabled = false;
        users[userIndex].twoFactorSecret = null;
        users[userIndex].twoFactorResetAt = new Date().toISOString();
        writeUsers(users);

        await logAuditEvent(req, '2FA_RESET_ADMIN', { targetId, targetUsername: users[userIndex].username }, 'SUCCESS');

        res.json({
            success: true,
            message: `"${users[userIndex].username}" kullanıcısının 2FA doğrulaması başarıyla sıfırlandı.`
        });
    } catch (e) {
        res.status(500).json({ error: '2FA sıfırlanamadı.' });
    }
});

// --- KULLANICI SİLME (Admin) ---
app.delete('/api/users/:id', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const targetId = req.params.id;
        const users = readUsers();
        const user = users.find(u => String(u.id) === String(targetId));
        if (!user) {
            return res.status(404).json({ error: 'Kullanıcı bulunamadı.' });
        }

        if (String(req.user.id) === String(user.id) || req.user.username.toLowerCase() === user.username.toLowerCase()) {
            return res.status(400).json({ error: 'Kendi hesabınızı silemezsiniz.' });
        }

        if (user.role === 'admin') {
            const adminCount = users.filter(u => u.role === 'admin').length;
            if (adminCount <= 1) {
                return res.status(400).json({ error: 'Sistemdeki tek yöneticiyi silemezsiniz.' });
            }
        }

        const remainingUsers = users.filter(u => String(u.id) !== String(targetId));
        writeUsers(remainingUsers);

        await logAuditEvent(req, 'USER_DELETED', { targetId, deletedUsername: user.username }, 'SUCCESS');

        res.json({ success: true, message: 'Kullanıcı başarıyla silindi.' });
    } catch (e) {
        console.error('Kullanıcı silme hatası:', e);
        res.status(500).json({ error: 'Kullanıcı silinemedi.' });
    }
});

// Yardımcı: SQLite tablosunu JSON array (stringified) olarak al
async function getTableAsJSON(tableName) {
    try {
        const rows = await db.all(`SELECT data FROM ${tableName}`);
        return JSON.stringify(rows.map(r => JSON.parse(r.data)));
    } catch (e) { return "[]"; }
}

// 1. API: Veritabanını Oku (GET)
app.get('/api/data', authenticateToken, async (req, res) => {
    try {
        const [
            osgb_firms,
            osgb_transactions,
            osgb_preparation,
            osgb_expense_categories,
            osgb_expenses,
            osgb_external_health,
            settingsRow
        ] = await Promise.all([
            getTableAsJSON('firms'),
            getTableAsJSON('transactions'),
            getTableAsJSON('preparation'),
            getTableAsJSON('expense_categories'),
            getTableAsJSON('expenses'),
            getTableAsJSON('external_health'),
            db.get(`SELECT data FROM global_settings WHERE id = 1`)
        ]);

        const payload = {
            osgb_firms,
            osgb_transactions,
            osgb_preparation,
            osgb_expense_categories,
            osgb_expenses,
            osgb_external_health
        };
        if (settingsRow) payload.osgb_global_settings = settingsRow.data;

        const jsonStr = JSON.stringify(payload);
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Vary', 'Accept-Encoding');

        if (String(req.headers['accept-encoding'] || '').includes('gzip')) {
            const gzBuf = zlib.gzipSync(Buffer.from(jsonStr, 'utf8'), { level: 6 });
            res.setHeader('Content-Encoding', 'gzip');
            return res.send(gzBuf);
        }
        return res.send(jsonStr);
    } catch (e) {
        res.status(500).json({ error: 'SQLite okuma hatası' });
    }
});

// 2. API: Veritabanını Yaz (POST) - GENEL KAYIT VE YEDEK YÜKLEME KÖPRÜSÜ
app.post('/api/save', authenticateToken, async (req, res) => {
    try {
        const newData = req.body;
        
        // Eğer onaylanmış faturayı bekleyen (pending) ile ezmeye çalışıyorsa önle
        if (newData.osgb_transactions) {
            let newTrans = JSON.parse(newData.osgb_transactions);
            const approvedRows = await db.all("SELECT id FROM transactions WHERE data LIKE '%APPROVED%'");
            const approvedIds = new Set(approvedRows.map(r => r.id));
            for (let i = 0; i < newTrans.length; i++) {
                if (approvedIds.has(newTrans[i].id)) {
                    newTrans[i].status = 'APPROVED';
                }
            }
            newData.osgb_transactions = JSON.stringify(newTrans);
        }

        // Atomik ve yüksek performanslı SQLite transaction başlat
        await db.run('BEGIN IMMEDIATE TRANSACTION');

        // İzinli tablo beyaz listesi ve sunucu tarafı sayısal sınır doğrulaması
        const ALLOWED_UPSERT_TABLES = new Set(['firms', 'transactions', 'preparation', 'expense_categories', 'expenses', 'external_health']);
        const ALLOWED_ID_FIELDS = new Set(['id', 'firmId']);
        const isSafeMoney = (v) => v === undefined || v === null || v === '' || (Number.isFinite(Number(v)) && Number(v) >= 0 && Number(v) <= 100000000);
        const isSafeCount = (v) => v === undefined || v === null || v === '' || (Number.isFinite(Number(v)) && Number(v) >= 0 && Number(v) <= 100000);

        const validateItemBounds = (tableName, item) => {
            if (!item || typeof item !== 'object') return false;
            if (tableName === 'transactions') {
                return isSafeMoney(item.debt) && isSafeMoney(item.credit);
            }
            if (tableName === 'expenses') {
                return isSafeMoney(item.amount);
            }
            if (tableName === 'preparation') {
                return isSafeCount(item.currentEmployeeCount) && isSafeMoney(item.extraItemAmount);
            }
            if (tableName === 'firms') {
                return isSafeMoney(item.baseFee) && isSafeMoney(item.extraPersonFee) && isSafeMoney(item.yearlyFee) && isSafeCount(item.basePersonLimit);
            }
            return true;
        };

        // Helper to UPSERT data securely and delete removed items
        const upsertTable = async (key, tableName, idField = 'id', allowDelete = true) => {
            if (!newData[key]) return;
            if (!ALLOWED_UPSERT_TABLES.has(tableName) || !ALLOWED_ID_FIELDS.has(idField)) {
                throw new Error('Geçersiz tablo adı');
            }
            const arr = JSON.parse(newData[key]);
            if (!Array.isArray(arr)) throw new Error('Geçersiz liste formatı');
            const incomingIds = [];
            
            if (tableName === 'transactions') {
                const insertStmt = await db.prepare(`INSERT OR REPLACE INTO transactions (id, firmId, data) VALUES (?, ?, ?)`);
                for (const item of arr) {
                    if (item && item[idField]) {
                        if (!validateItemBounds(tableName, item)) {
                            await insertStmt.finalize();
                            const err = new Error(`Geçersiz sayısal değer tespit edildi (${tableName}).`);
                            err.statusCode = 400;
                            throw err;
                        }
                        incomingIds.push(item[idField]);
                        await insertStmt.run(item[idField], item.firmId || null, JSON.stringify(item));
                    }
                }
                await insertStmt.finalize();
            } else {
                const insertStmt = await db.prepare(`INSERT OR REPLACE INTO ${tableName} (${idField}, data) VALUES (?, ?)`);
                for (const item of arr) {
                    if (item && item[idField]) {
                        if (!validateItemBounds(tableName, item)) {
                            await insertStmt.finalize();
                            const err = new Error(`Geçersiz sayısal değer tespit edildi (${tableName}).`);
                            err.statusCode = 400;
                            throw err;
                        }
                        incomingIds.push(item[idField]);
                        await insertStmt.run(item[idField], JSON.stringify(item));
                    }
                }
                await insertStmt.finalize();
            }
            
            // Gelen listede OLMAYAN kayıtları SQLite'tan sil (Çünkü frontend tüm listeyi gönderiyor)
            if (allowDelete) {
                if (incomingIds.length > 0) {
                    await db.run('CREATE TEMP TABLE IF NOT EXISTS _keep_ids (id TEXT PRIMARY KEY)');
                    await db.run('DELETE FROM _keep_ids');
                    const keepStmt = await db.prepare('INSERT OR IGNORE INTO _keep_ids (id) VALUES (?)');
                    for (const id of incomingIds) {
                        await keepStmt.run(id);
                    }
                    await keepStmt.finalize();
                    await db.run(`DELETE FROM ${tableName} WHERE ${idField} NOT IN (SELECT id FROM _keep_ids)`);
                    await db.run('DROP TABLE IF EXISTS _keep_ids');
                } else if (arr.length === 0) {
                    await db.run(`DELETE FROM ${tableName}`);
                }
            }
        };

        // SQLite Aktarımı (Çoklu kullanıcıda diğer operatörlerin verilerini ezmeyi önle)
        await upsertTable('osgb_firms', 'firms', 'id', false);
        await upsertTable('osgb_transactions', 'transactions', 'id', false);
        await upsertTable('osgb_preparation', 'preparation', 'firmId', false);
        await upsertTable('osgb_expense_categories', 'expense_categories', 'id', false);
        await upsertTable('osgb_expenses', 'expenses', 'id', false);
        await upsertTable('osgb_external_health', 'external_health', 'id', false);

        if (newData.osgb_global_settings) {
            let incomingSettings = {};
            try {
                incomingSettings = typeof newData.osgb_global_settings === 'string'
                    ? JSON.parse(newData.osgb_global_settings)
                    : newData.osgb_global_settings;
            } catch (_) {
                incomingSettings = {};
            }
            const existingRow = await db.get(`SELECT data FROM global_settings WHERE id = 1`);
            let existingSettings = {};
            try { if (existingRow?.data) existingSettings = JSON.parse(existingRow.data); } catch (_) {}

            const mergedSettings = { ...existingSettings, ...incomingSettings };
            if (incomingSettings.managerPhone === undefined && existingSettings.managerPhone !== undefined) {
                mergedSettings.managerPhone = existingSettings.managerPhone;
            }
            if (incomingSettings.reconciliationManagerPhone === undefined && existingSettings.reconciliationManagerPhone !== undefined) {
                mergedSettings.reconciliationManagerPhone = existingSettings.reconciliationManagerPhone;
            }
            if (incomingSettings.reconciliationAutopilotEnabled === undefined && existingSettings.reconciliationAutopilotEnabled !== undefined) {
                mergedSettings.reconciliationAutopilotEnabled = existingSettings.reconciliationAutopilotEnabled;
            }
            if (incomingSettings.reconciliationSchedules === undefined && existingSettings.reconciliationSchedules !== undefined) {
                mergedSettings.reconciliationSchedules = existingSettings.reconciliationSchedules;
            }
            if (incomingSettings.waAntiBanConfig === undefined && existingSettings.waAntiBanConfig !== undefined) {
                mergedSettings.waAntiBanConfig = existingSettings.waAntiBanConfig;
            }
            if (incomingSettings.waLoginOtpEnabled === undefined && existingSettings.waLoginOtpEnabled !== undefined) {
                mergedSettings.waLoginOtpEnabled = existingSettings.waLoginOtpEnabled;
            }
            await db.run(`INSERT OR REPLACE INTO global_settings (id, data) VALUES (1, ?)`, JSON.stringify(mergedSettings));
        }

        await db.run('COMMIT');

        io.emit('db_updated');
        res.json({ success: true });
    } catch (e) {
        try { await db.run('ROLLBACK'); } catch (_) {}
        console.error('Kayıt hatası:', e);
        const status = e.statusCode || 500;
        res.status(status).json({ error: status === 400 ? e.message : 'Kayıt başarısız', details: status === 400 ? undefined : e.message });
    }
});

// 3.1 API: Fatura Ekleme/Güncelleme (Toplu / Atomic)
app.post('/api/transactions/bulk', authenticateToken, async (req, res) => {
    try {
        const { transactions } = req.body;
        if (!Array.isArray(transactions) || transactions.length === 0) {
            return res.status(400).json({ error: 'Liste boş' });
        }
        // Sunucu tarafı sayısal aralık doğrulaması (negatif, NaN, aşırı büyük değer reddi)
        for (const t of transactions) {
            if (!t || typeof t !== 'object' || !t.id) {
                return res.status(400).json({ error: 'Geçersiz işlem kaydı.' });
            }
            const d = Number(t.debt ?? 0);
            const c = Number(t.credit ?? 0);
            if (!Number.isFinite(d) || d < 0 || d > 100000000 || !Number.isFinite(c) || c < 0 || c > 100000000) {
                return res.status(400).json({ error: 'İşlem tutarı geçersiz aralıkta (0 ile 100.000.000 TL arasında olmalıdır).' });
            }
        }
        await db.run('BEGIN IMMEDIATE TRANSACTION');
        const insertStmt = await db.prepare('INSERT OR REPLACE INTO transactions (id, firmId, data) VALUES (?, ?, ?)');
        for (const t of transactions) {
            if (t.id) {
                await insertStmt.run(t.id, t.firmId || null, JSON.stringify(t));
            }
        }
        await insertStmt.finalize();
        await db.run('COMMIT');

        io.emit('db_updated');
        res.json({ success: true, count: transactions.length });
    } catch (e) {
        try { await db.run('ROLLBACK'); } catch (_) {}
        console.error('Toplu fatura kayıt hatası:', e);
        res.status(500).json({ error: 'Fatura kayıt hatası' });
    }
});

// 3.2 API: Fatura Silme (PENDING taslaklar tüm yetkili kullanıcılar; APPROVED faturalar yalnızca Admin)
app.post('/api/transactions/delete', authenticateToken, async (req, res) => {
    try {
        const { id, ids } = req.body;
        const targetIds = ids && Array.isArray(ids) ? ids : (id ? [id] : []);
        if (targetIds.length === 0) return res.status(400).json({ error: 'ID belirtilmedi' });

        await db.run('BEGIN IMMEDIATE TRANSACTION');
        const isAdmin = req.user && req.user.role === 'admin';
        const healthIdsToUnbill = new Set();
        let deletedCount = 0;

        for (const tId of targetIds) {
            const row = await db.get('SELECT id, data FROM transactions WHERE id = ?', tId);
            if (!row) continue;
            let txData = {};
            try { txData = JSON.parse(row.data); } catch (_) {}
            const txStatus = txData.status || 'APPROVED';
            if (txStatus === 'APPROVED' && !isAdmin) {
                await db.run('ROLLBACK');
                return res.status(403).json({ error: 'Onaylı faturaları yalnızca yönetici silebilir.' });
            }
            const extIds = txData?.calculatedDetails?.externalHealthRecordIds;
            if (Array.isArray(extIds)) {
                extIds.forEach(hid => { if (hid) healthIdsToUnbill.add(hid); });
            }
            await db.run('DELETE FROM transactions WHERE id = ?', tId);
            deletedCount++;
        }

        const unbilledHealthIds = Array.from(healthIdsToUnbill);
        for (const hId of unbilledHealthIds) {
            const hRow = await db.get('SELECT data FROM external_health WHERE id = ?', hId);
            if (hRow) {
                try {
                    const hItem = JSON.parse(hRow.data);
                    hItem.isBilled = false;
                    await db.run('UPDATE external_health SET data = ? WHERE id = ?', JSON.stringify(hItem), hId);
                } catch (_) {}
            }
        }
        await db.run('COMMIT');

        await logAuditEvent(req, 'TRANSACTIONS_DELETED', { count: deletedCount, ids: targetIds, unbilledHealthCount: unbilledHealthIds.length }, 'SUCCESS');

        io.emit('db_updated');
        res.json({ success: true, deletedCount, unbilledHealthIds });
    } catch (e) {
        try { await db.run('ROLLBACK'); } catch (_) {}
        console.error('Fatura silme hatası:', e);
        res.status(500).json({ error: 'Silme hatası' });
    }
});

// 3.2.1 API: Tekil Firma Ekle/Güncelle (Atomik)
app.post('/api/firms/upsert', authenticateToken, async (req, res) => {
    try {
        const rawFirm = (req.body && req.body.firm) ? req.body.firm : req.body;
        if (!rawFirm || typeof rawFirm !== 'object' || !rawFirm.id || !String(rawFirm.name || '').trim()) {
            return res.status(400).json({ error: 'Geçerli firma ID ve firma adı zorunludur.' });
        }

        const numericNorm = (v) => (v === '' || v === undefined || v === null) ? 0 : Number(v);
        const isSafeMoney = (v) => Number.isFinite(v) && v >= 0 && v <= 100000000;
        const isSafeCount = (v) => Number.isFinite(v) && v >= 0 && v <= 100000;

        const baseFee = numericNorm(rawFirm.baseFee);
        const extraPersonFee = numericNorm(rawFirm.extraPersonFee);
        const yearlyFee = numericNorm(rawFirm.yearlyFee);
        const basePersonLimit = numericNorm(rawFirm.basePersonLimit);

        if (!isSafeMoney(baseFee) || !isSafeMoney(extraPersonFee) || !isSafeMoney(yearlyFee) || !isSafeCount(basePersonLimit)) {
            return res.status(400).json({ error: 'Firma ücret veya kişi limiti geçersiz aralıkta.' });
        }

        const cleanFirm = {
            ...rawFirm,
            name: String(rawFirm.name).trim(),
            baseFee,
            extraPersonFee,
            yearlyFee,
            basePersonLimit
        };

        await db.run('INSERT OR REPLACE INTO firms (id, data) VALUES (?, ?)', cleanFirm.id, JSON.stringify(cleanFirm));
        io.emit('db_updated');
        res.json({ success: true, firm: cleanFirm });
    } catch (e) {
        console.error('Firma kaydetme hatası:', e);
        res.status(500).json({ error: 'Firma kaydedilemedi: ' + e.message });
    }
});

// 3.2.1b API: Toplu Firma Teklif Taslak Kaydetme / Onaylama (Atomik Tek Transaction)
app.post('/api/firms/bulk-quotes', authenticateToken, async (req, res) => {
    const mode = req.body?.mode;
    const items = req.body?.items;

    if (mode !== 'save' && mode !== 'approve') {
        return res.status(400).json({ error: 'Geçersiz işlem modu. "save" veya "approve" olmalıdır.' });
    }
    if (!Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ error: 'Güncellenecek teklif listesi boş olamaz.' });
    }

    const numericNorm = (v) => (v === '' || v === undefined || v === null) ? 0 : Number(v);
    const isSafeMoney = (v) => Number.isFinite(v) && v >= 0 && v <= 100000000;
    const isSafeCount = (v) => Number.isFinite(v) && v >= 0 && v <= 100000;

    let txStarted = false;
    let selectStmt = null;
    let upsertStmt = null;
    const updatedFirms = [];
    let skippedCount = 0;

    try {
        await db.run('BEGIN IMMEDIATE TRANSACTION');
        txStarted = true;

        selectStmt = await db.prepare('SELECT data FROM firms WHERE id = ?');
        upsertStmt = await db.prepare('INSERT OR REPLACE INTO firms (id, data) VALUES (?, ?)');

        for (const item of items) {
            const firmId = item && item.firmId ? String(item.firmId).trim() : '';
            if (!firmId) {
                skippedCount++;
                continue;
            }

            const row = await selectStmt.get(firmId);
            if (!row || !row.data) {
                skippedCount++;
                continue;
            }

            let existing;
            try {
                existing = JSON.parse(row.data);
            } catch {
                skippedCount++;
                continue;
            }

            const proposedBasePersonLimit = numericNorm(item.proposedBasePersonLimit);
            const proposedBaseFee = numericNorm(item.proposedBaseFee);
            const proposedExtraPersonFee = numericNorm(item.proposedExtraPersonFee);

            if (
                !isSafeCount(proposedBasePersonLimit) ||
                !isSafeMoney(proposedBaseFee) ||
                !isSafeMoney(proposedExtraPersonFee)
            ) {
                await selectStmt.finalize();
                selectStmt = null;
                await upsertStmt.finalize();
                upsertStmt = null;
                await db.run('ROLLBACK');
                txStarted = false;
                return res.status(400).json({
                    error: `Geçersiz teklif tutarı veya kişi limiti: ${existing.name || firmId}`
                });
            }

            const updatedFirm = {
                ...existing,
                proposedBasePersonLimit,
                proposedBaseFee,
                proposedExtraPersonFee,
                ...(mode === 'save'
                    ? {
                        quoteStatus: (!existing.quoteStatus || existing.quoteStatus === 'BEKLIYOR')
                            ? 'ONAYDA'
                            : existing.quoteStatus
                    }
                    : {
                        quoteStatus: 'ONAYLANDI',
                        basePersonLimit: proposedBasePersonLimit,
                        baseFee: proposedBaseFee,
                        extraPersonFee: proposedExtraPersonFee
                    })
            };

            await upsertStmt.run(firmId, JSON.stringify(updatedFirm));
            updatedFirms.push(updatedFirm);
        }

        await selectStmt.finalize();
        selectStmt = null;
        await upsertStmt.finalize();
        upsertStmt = null;
        await db.run('COMMIT');
        txStarted = false;

        io.emit('db_updated');
        res.json({
            success: true,
            updatedCount: updatedFirms.length,
            skippedCount,
            firms: updatedFirms
        });
    } catch (e) {
        if (selectStmt) {
            try { await selectStmt.finalize(); } catch (_) {}
        }
        if (upsertStmt) {
            try { await upsertStmt.finalize(); } catch (_) {}
        }
        if (txStarted) {
            try { await db.run('ROLLBACK'); } catch (_) {}
        }
        console.error('Toplu teklif kaydetme hatası:', e);
        res.status(500).json({ error: 'Toplu teklif kaydedilemedi: ' + e.message });
    }
});

// 3.2.1c API: Toplu Firma Aktif / Pasif Güncelleme (Atomik Tek Transaction)
app.post('/api/firms/bulk-passive', authenticateToken, async (req, res) => {
    const ids = req.body?.ids;
    const isPassive = Boolean(req.body?.isPassive);

    if (!Array.isArray(ids) || ids.length === 0) {
        return res.status(400).json({ error: 'Güncellenecek firma listesi boş olamaz.' });
    }

    const nowIso = new Date().toISOString();
    const uniqueIds = Array.from(new Set(ids.map(x => String(x || '').trim()).filter(Boolean)));
    if (uniqueIds.length === 0) {
        return res.status(400).json({ error: 'Geçerli firma ID bulunamadı.' });
    }

    let txStarted = false;
    let selectStmt = null;
    let upsertStmt = null;
    const updatedFirms = [];
    let skippedCount = 0;

    try {
        await db.run('BEGIN IMMEDIATE TRANSACTION');
        txStarted = true;

        selectStmt = await db.prepare('SELECT data FROM firms WHERE id = ?');
        upsertStmt = await db.prepare('INSERT OR REPLACE INTO firms (id, data) VALUES (?, ?)');

        for (const firmId of uniqueIds) {
            const row = await selectStmt.get(firmId);
            if (!row || !row.data) {
                skippedCount++;
                continue;
            }
            let existing;
            try {
                existing = JSON.parse(row.data);
            } catch {
                skippedCount++;
                continue;
            }

            const updatedFirm = {
                ...existing,
                isPassive,
                passiveDate: isPassive ? nowIso : undefined
            };
            await upsertStmt.run(firmId, JSON.stringify(updatedFirm));
            updatedFirms.push(updatedFirm);
        }

        await selectStmt.finalize();
        selectStmt = null;
        await upsertStmt.finalize();
        upsertStmt = null;
        await db.run('COMMIT');
        txStarted = false;

        io.emit('db_updated');
        res.json({
            success: true,
            updatedCount: updatedFirms.length,
            skippedCount,
            firms: updatedFirms
        });
    } catch (e) {
        if (selectStmt) {
            try { await selectStmt.finalize(); } catch (_) {}
        }
        if (upsertStmt) {
            try { await upsertStmt.finalize(); } catch (_) {}
        }
        if (txStarted) {
            try { await db.run('ROLLBACK'); } catch (_) {}
        }
        console.error('Toplu aktif/pasif güncelleme hatası:', e);
        res.status(500).json({ error: 'Toplu aktif/pasif güncellenemedi: ' + e.message });
    }
});

// 3.2.2 API: Hazırlık Satırı Ekle/Güncelle (Atomik Tekil veya Toplu)
app.post('/api/preparation/upsert', authenticateToken, async (req, res) => {
    try {
        const list = Array.isArray(req.body?.items)
            ? req.body.items
            : (req.body?.item ? [req.body.item] : []);
        if (list.length === 0) {
            return res.status(400).json({ error: 'Kaydedilecek hazırlık kaydı belirtilmedi.' });
        }

        const isSafeMoney = (v) => Number.isFinite(v) && v >= 0 && v <= 100000000;
        const isSafeCount = (v) => Number.isFinite(v) && v >= 0 && v <= 100000;

        await db.run('BEGIN IMMEDIATE TRANSACTION');
        const upsertStmt = await db.prepare('INSERT OR REPLACE INTO preparation (firmId, data) VALUES (?, ?)');
        let count = 0;

        for (const rawItem of list) {
            if (!rawItem || typeof rawItem !== 'object' || !rawItem.firmId) continue;
            const currentEmployeeCount = (rawItem.currentEmployeeCount === '' || rawItem.currentEmployeeCount === undefined || rawItem.currentEmployeeCount === null)
                ? 0 : Number(rawItem.currentEmployeeCount);
            const extraItemAmount = (rawItem.extraItemAmount === '' || rawItem.extraItemAmount === undefined || rawItem.extraItemAmount === null)
                ? 0 : Number(rawItem.extraItemAmount);

            if (!isSafeCount(currentEmployeeCount) || !isSafeMoney(extraItemAmount)) {
                await upsertStmt.finalize();
                await db.run('ROLLBACK');
                return res.status(400).json({ error: 'Geçersiz çalışan sayısı veya sağlık tutarı.' });
            }

            const cleanItem = {
                ...rawItem,
                currentEmployeeCount,
                extraItemAmount
            };
            await upsertStmt.run(cleanItem.firmId, JSON.stringify(cleanItem));
            count++;
        }

        await upsertStmt.finalize();
        await db.run('COMMIT');

        io.emit('db_updated');
        res.json({ success: true, count });
    } catch (e) {
        try { await db.run('ROLLBACK'); } catch (_) {}
        console.error('Hazırlık kaydetme hatası:', e);
        res.status(500).json({ error: 'Hazırlık kaydedilemedi: ' + e.message });
    }
});

// 3.3 API: Firma Silme (Tekil veya Toplu - Admin Only + Kaskad İlişkili Kayıtlar)
app.post('/api/firms/delete', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const { id, ids } = req.body;
        const targetIds = ids && Array.isArray(ids) ? ids : (id ? [id] : []);
        if (targetIds.length === 0) return res.status(400).json({ error: 'ID belirtilmedi' });

        await db.run('BEGIN IMMEDIATE TRANSACTION');
        
        // 1. Firmalar tablosundan sil
        const delStmt = await db.prepare('DELETE FROM firms WHERE id = ?');
        for (const fId of targetIds) {
            await delStmt.run(fId);
        }
        await delStmt.finalize();

        // 2. Kaskad: Bu firmalara ait faturaları (transactions) sil
        const delTransStmt = await db.prepare("DELETE FROM transactions WHERE firmId = ? OR json_extract(data, '$.firmId') = ?");
        for (const fId of targetIds) {
            await delTransStmt.run(fId, fId);
        }
        await delTransStmt.finalize();

        // 3. Kaskad: Bu firmalara ait hazırlık kayıtlarını (preparation) sil
        const delPrepStmt = await db.prepare('DELETE FROM preparation WHERE firmId = ?');
        for (const fId of targetIds) {
            await delPrepStmt.run(fId);
        }
        await delPrepStmt.finalize();

        // 4. Kaskad: Varsa tetkik eşleştirme kayıtlarını sil
        try {
            const delMapStmt = await db.prepare('DELETE FROM tetkik_firm_mappings WHERE target_firm_id = ?');
            for (const fId of targetIds) {
                await delMapStmt.run(fId);
            }
            await delMapStmt.finalize();
        } catch (_) {}

        await db.run('COMMIT');

        await logAuditEvent(req, 'FIRMS_DELETED', { count: targetIds.length, ids: targetIds }, 'SUCCESS');

        io.emit('db_updated');
        res.json({ success: true, deletedCount: targetIds.length });
    } catch (e) {
        try { await db.run('ROLLBACK'); } catch (_) {}
        console.error('Firma silme hatası:', e);
        res.status(500).json({ error: 'Firma silme hatası' });
    }
});

// 3.3.0 API: Gider Kaydı Tekil / Toplu Atomik Upsert (Çoklu Kullanıcı Çakışma Korumalı)
app.post('/api/expenses/upsert', authenticateToken, async (req, res) => {
    try {
        const rawItems = Array.isArray(req.body?.items)
            ? req.body.items
            : (req.body?.item ? [req.body.item] : []);
        if (rawItems.length === 0) return res.status(400).json({ error: 'Kaydedilecek gider verisi boş.' });

        const isSafeMoney = (v) => v === undefined || v === null || v === '' || (Number.isFinite(Number(v)) && Number(v) >= 0 && Number(v) <= 100000000);
        for (const item of rawItems) {
            if (!item || typeof item !== 'object' || !item.id || !isSafeMoney(item.amount)) {
                return res.status(400).json({ error: 'Geçersiz gider kaydı veya tutar.' });
            }
        }

        await db.run('BEGIN IMMEDIATE TRANSACTION');
        const stmt = await db.prepare('INSERT OR REPLACE INTO expenses (id, data) VALUES (?, ?)');
        for (const item of rawItems) {
            await stmt.run(String(item.id), JSON.stringify(item));
        }
        await stmt.finalize();
        await db.run('COMMIT');

        io.emit('db_updated');
        res.json({ success: true, count: rawItems.length });
    } catch (e) {
        try { await db.run('ROLLBACK'); } catch (_) {}
        console.error('Gider upsert hatası:', e);
        res.status(500).json({ error: 'Gider kaydı sunucuya yazılamadı.' });
    }
});

// 3.3.0.1 API: Gider Carisi (Kategori) Tekil / Toplu Atomik Upsert
app.post('/api/expense-categories/upsert', authenticateToken, async (req, res) => {
    try {
        const rawItems = Array.isArray(req.body?.items)
            ? req.body.items
            : (req.body?.item ? [req.body.item] : []);
        if (rawItems.length === 0) return res.status(400).json({ error: 'Kaydedilecek cari verisi boş.' });

        for (const item of rawItems) {
            if (!item || typeof item !== 'object' || !item.id || !String(item.name || '').trim()) {
                return res.status(400).json({ error: 'Geçersiz gider carisi verisi.' });
            }
        }

        await db.run('BEGIN IMMEDIATE TRANSACTION');
        const stmt = await db.prepare('INSERT OR REPLACE INTO expense_categories (id, data) VALUES (?, ?)');
        for (const item of rawItems) {
            await stmt.run(String(item.id), JSON.stringify(item));
        }
        await stmt.finalize();
        await db.run('COMMIT');

        io.emit('db_updated');
        res.json({ success: true, count: rawItems.length });
    } catch (e) {
        try { await db.run('ROLLBACK'); } catch (_) {}
        console.error('Gider carisi upsert hatası:', e);
        res.status(500).json({ error: 'Gider carisi sunucuya yazılamadı.' });
    }
});

// 3.3.1 API: Gider Silme (Tekil veya Toplu)
app.post('/api/expenses/delete', authenticateToken, async (req, res) => {
    try {
        const { id, ids } = req.body;
        const targetIds = ids && Array.isArray(ids) ? ids : (id ? [id] : []);
        if (targetIds.length === 0) return res.status(400).json({ error: 'ID belirtilmedi' });

        await db.run('BEGIN IMMEDIATE TRANSACTION');
        const delStmt = await db.prepare('DELETE FROM expenses WHERE id = ?');
        for (const eId of targetIds) {
            await delStmt.run(eId);
        }
        await delStmt.finalize();
        await db.run('COMMIT');

        io.emit('db_updated');
        res.json({ success: true, deletedCount: targetIds.length });
    } catch (e) {
        try { await db.run('ROLLBACK'); } catch (_) {}
        console.error('Gider silme hatası:', e);
        res.status(500).json({ error: 'Gider silme hatası' });
    }
});

// 3.3.2 API: Gider Kategorisi Silme (İlişkili Giderleri Temizleme Dahil)
app.post('/api/expense-categories/delete', authenticateToken, async (req, res) => {
    try {
        const { id } = req.body;
        if (!id) return res.status(400).json({ error: 'ID belirtilmedi' });

        await db.run('BEGIN IMMEDIATE TRANSACTION');
        await db.run('DELETE FROM expense_categories WHERE id = ?', id);
        
        // Bu kategoriye ait gider kayıtlarını da temizle
        const allExpenses = await db.all('SELECT id, data FROM expenses');
        const delExpStmt = await db.prepare('DELETE FROM expenses WHERE id = ?');
        for (const row of allExpenses) {
            try {
                const item = JSON.parse(row.data);
                if (item.categoryId === id) {
                    await delExpStmt.run(row.id);
                }
            } catch (_) {}
        }
        await delExpStmt.finalize();
        await db.run('COMMIT');

        io.emit('db_updated');
        res.json({ success: true });
    } catch (e) {
        try { await db.run('ROLLBACK'); } catch (_) {}
        console.error('Kategori silme hatası:', e);
        res.status(500).json({ error: 'Kategori silme hatası' });
    }
});

// 3.4 API: Dış Sağlık Hizmetleri Faturalandı / Faturalanmadı Olarak İşaretle
app.post('/api/external-health/bill', authenticateToken, async (req, res) => {
    try {
        const { ids, isBilled = true } = req.body;
        if (!Array.isArray(ids) || ids.length === 0) return res.status(400).json({ error: 'ID listesi boş' });

        await db.run('BEGIN IMMEDIATE TRANSACTION');
        for (const id of ids) {
            const row = await db.get('SELECT data FROM external_health WHERE id = ?', id);
            if (row) {
                const item = JSON.parse(row.data);
                item.isBilled = !!isBilled;
                await db.run('UPDATE external_health SET data = ? WHERE id = ?', JSON.stringify(item), id);
            }
        }
        await db.run('COMMIT');

        io.emit('db_updated');
        res.json({ success: true });
    } catch (e) {
        try { await db.run('ROLLBACK'); } catch (_) {}
        console.error('Sağlık hizmeti güncelleme hatası:', e);
        res.status(500).json({ error: 'Hata' });
    }
});

// 3. API: Sadece Fatura Onaylama (Tekil veya Toplu Destekli)
app.post('/api/transactions/approve', authenticateToken, async (req, res) => {
    try {
        const { id, ids, transaction } = req.body;
        const targetIds = ids && Array.isArray(ids) ? ids : (id ? [id] : []);
        
        if (targetIds.length === 0) {
            return res.status(400).json({ error: 'Fatura ID belirtilmedi' });
        }

        await db.run('BEGIN IMMEDIATE TRANSACTION');
        const updateStmt = await db.prepare('INSERT OR REPLACE INTO transactions (id, firmId, data) VALUES (?, ?, ?)');
        const approvedIds = [];

        for (const targetId of targetIds) {
            const existing = await db.get('SELECT data FROM transactions WHERE id = ?', targetId);
            let t;
            if (existing) {
                t = JSON.parse(existing.data);
                t.status = 'APPROVED';
            } else if (transaction && transaction.id === targetId) {
                t = { ...transaction, status: 'APPROVED' };
            }
            if (t) {
                await updateStmt.run(targetId, t.firmId || null, JSON.stringify(t));
                approvedIds.push(targetId);
            }
        }
        await updateStmt.finalize();
        await db.run('COMMIT');

        if (approvedIds.length <= 5) {
            for (const approvedId of approvedIds) {
                io.emit('transaction_approved', { id: approvedId });
            }
        }
        if (approvedIds.length > 0) {
            io.emit('transactions_approved', { ids: approvedIds });
        }
        io.emit('db_updated');
        return res.json({ success: true, approvedCount: approvedIds.length, ids: approvedIds });
    } catch (e) {
        try { await db.run('ROLLBACK'); } catch (_) {}
        console.error('Onay hatası:', e);
        res.status(500).json({ error: 'Hata' });
    }
});

// 3.5 API: Sunucu Bilgisi (Ağ IP'si ve Sabit Link İçin - Yetkili)
app.get('/api/server-info', authenticateToken, (req, res) => {
    res.json({
        ip: ip.address(),
        port: PORT,
        kesimUrl: `http://${ip.address()}:${PORT}/#/kesim`
    });
});

// ==========================================
// 5. ÇOKLU KESİM & İŞ PAYLAŞIMI (BATCH INVOICING)
// ==========================================

// Güvenli ve Dinamik 4 Haneli Kod Üretici (1000 - 9999)
function generate4DigitCode(existingCodes = new Set()) {
    let code;
    let attempts = 0;
    do {
        code = String(Math.floor(1000 + Math.random() * 9000));
        attempts++;
        if (attempts > 10000) break;
    } while (existingCodes.has(code));
    existingCodes.add(code);
    return code;
}

// 5.1 Dağıtım Oluştur (Admin)
app.post('/api/batches/create', authenticateToken, async (req, res) => {
    try {
        const { operatorCount = 2, operatorNames = [] } = req.body;
        const count = Math.max(1, Math.min(20, Number(operatorCount) || 2));

        // Bekleyen faturaları transactions tablosundan al
        const txRows = await db.all("SELECT id, data FROM transactions WHERE data LIKE '%PENDING%'");
        const pendingList = [];
        for (const r of txRows) {
            try {
                const t = JSON.parse(r.data);
                if (t.status === 'PENDING' && t.type === 'FATURA') {
                    pendingList.push({ id: t.id, t });
                }
            } catch (_) {}
        }

        if (pendingList.length === 0) {
            return res.status(400).json({ error: 'Onay bekleyen fatura bulunamadı.' });
        }

        // Önceki tüm aktif dağıtımları pasife al
        const allBatches = await db.all("SELECT id, data FROM invoice_batches");
        for (const b of allBatches) {
            try {
                const parsed = JSON.parse(b.data);
                if (parsed.active) {
                    parsed.active = false;
                    await db.run("UPDATE invoice_batches SET data = ? WHERE id = ?", JSON.stringify(parsed), b.id);
                }
            } catch (_) {}
        }

        // Faturaları eşit paylaştır ve her birine dinamik 4 haneli güvenlik şifresi ata
        const operators = [];
        const baseChunk = Math.floor(pendingList.length / count);
        const remainder = pendingList.length % count;
        let startIndex = 0;
        const existingCodes = new Set();

        for (let i = 0; i < count; i++) {
            const chunkSize = baseChunk + (i < remainder ? 1 : 0);
            const chunk = pendingList.slice(startIndex, startIndex + chunkSize);
            startIndex += chunkSize;

            const code = generate4DigitCode(existingCodes);
            const name = operatorNames[i] && operatorNames[i].trim() ? operatorNames[i].trim() : `Operatör ${i + 1}`;

            operators.push({
                code: code,
                name: name,
                invoiceIds: chunk.map(c => c.id),
                previousCodes: []
            });
        }

        const batchId = 'batch_' + Date.now();
        const batchData = {
            id: batchId,
            createdAt: new Date().toISOString(),
            active: true,
            totalInvoices: pendingList.length,
            operators: operators
        };

        await db.run("INSERT OR REPLACE INTO invoice_batches (id, data) VALUES (?, ?)", batchId, JSON.stringify(batchData));

        io.emit('batch_updated');
        res.json({
            success: true,
            batchId,
            serverIp: ip.address(),
            port: PORT,
            batch: batchData
        });
    } catch (e) {
        console.error('Batch create error:', e);
        res.status(500).json({ error: 'İş paylaşımı oluşturulamadı' });
    }
});

// 5.1.1 Şifreleri Döndür / Yenile (Admin - Güvenlik İçin 4 Haneli Şifreleri Güncelleme)
app.post('/api/batches/rotate-codes', authenticateToken, async (req, res) => {
    try {
        const { operatorCode } = req.body || {};
        const rows = await db.all("SELECT id, data FROM invoice_batches ORDER BY id DESC LIMIT 5");
        let activeRow = null;
        let activeBatch = null;

        for (const r of rows) {
            try {
                const b = JSON.parse(r.data);
                if (b.active) {
                    activeRow = r;
                    activeBatch = b;
                    break;
                }
            } catch (_) {}
        }

        if (!activeBatch) {
            return res.status(404).json({ error: 'Aktif bir iş paylaşımı bulunamadı' });
        }

        const existingCodes = new Set();
        activeBatch.operators.forEach(op => {
            if (op.code) existingCodes.add(op.code);
            if (op.previousCodes) op.previousCodes.forEach(pc => existingCodes.add(pc));
        });

        activeBatch.operators.forEach(op => {
            if (!operatorCode || String(op.code) === String(operatorCode)) {
                if (!op.previousCodes) op.previousCodes = [];
                op.previousCodes.push(op.code);
                op.code = generate4DigitCode(existingCodes);
            }
        });

        await db.run("UPDATE invoice_batches SET data = ? WHERE id = ?", JSON.stringify(activeBatch), activeRow.id);

        io.emit('batch_updated');
        res.json({
            success: true,
            message: '4 Haneli güvenlik şifreleri yenilendi',
            batch: activeBatch
        });
    } catch (e) {
        console.error('Rotate codes error:', e);
        res.status(500).json({ error: 'Şifreler yenilenemedi' });
    }
});

// 5.2 Aktif Dağıtımı ve Canlı İlerlemeyi Getir (Yetkili Kullanıcılar)
app.get('/api/batches/active', authenticateToken, async (req, res) => {
    try {
        const rows = await db.all("SELECT id, data FROM invoice_batches ORDER BY id DESC LIMIT 5");
        let activeBatch = null;
        for (const r of rows) {
            try {
                const parsed = JSON.parse(r.data);
                if (parsed.active) {
                    activeBatch = parsed;
                    break;
                }
            } catch (_) {}
        }

        if (!activeBatch) {
            return res.json({ active: false, batch: null });
        }

        // Canlı onay durumlarını çek
        const txRows = await db.all("SELECT id, data FROM transactions");
        const txStatusMap = new Map();
        for (const tr of txRows) {
            try {
                const t = JSON.parse(tr.data);
                txStatusMap.set(t.id, t.status);
            } catch (_) {}
        }

        const operatorsWithStats = activeBatch.operators.map(op => {
            let approved = 0;
            let pending = 0;
            for (const id of op.invoiceIds) {
                const st = txStatusMap.get(id);
                if (st === 'APPROVED') approved++;
                else pending++;
            }
            return {
                ...op,
                total: op.invoiceIds.length,
                approved,
                pending,
                progressPercent: op.invoiceIds.length > 0 ? Math.round((approved / op.invoiceIds.length) * 100) : 0,
                directLink: `http://${ip.address()}:${PORT}/#/kesim?kod=${op.code}`,
                fixedLink: `http://${ip.address()}:${PORT}/#/kesim`
            };
        });

        res.json({
            active: true,
            batchId: activeBatch.id,
            createdAt: activeBatch.createdAt,
            totalInvoices: activeBatch.totalInvoices,
            serverIp: ip.address(),
            port: PORT,
            operators: operatorsWithStats
        });
    } catch (e) {
        res.status(500).json({ error: 'Hata' });
    }
});

// 5.3 Dağıtımı Sonlandır / Sıfırla (Admin)
app.post('/api/batches/cancel', authenticateToken, async (req, res) => {
    try {
        const rows = await db.all("SELECT id, data FROM invoice_batches");
        for (const r of rows) {
            try {
                const b = JSON.parse(r.data);
                if (b.active) {
                    b.active = false;
                    await db.run("UPDATE invoice_batches SET data = ? WHERE id = ?", JSON.stringify(b), r.id);
                }
            } catch (_) {}
        }
        io.emit('batch_updated');
        res.json({ success: true });
    } catch (e) {
        res.status(500).json({ error: 'İptal hatası' });
    }
});

// 5.4 Terminal Ekranı: Operatör Koduna Göre Fatura Listesini Getir (PIN Brute-Force Korumalı)
app.get('/api/batches/terminal/:code', async (req, res) => {
    try {
        const clientIp = getClientIp(req);
        const termLock = checkTerminalLockout(clientIp);
        if (termLock.isLocked) {
            await logAuditEvent(req, 'TERMINAL_LOCKOUT', { ip: clientIp, remainingMinutes: termLock.remainingMinutes }, 'LOCKED');
            return res.status(429).json({
                error: `Çok fazla hatalı kod denemesi yapıldı. Terminal erişiminiz ${termLock.remainingMinutes} dakika kilitlendi.`
            });
        }

        const code = String(req.params.code).trim();
        const rows = await db.all("SELECT id, data FROM invoice_batches ORDER BY id DESC LIMIT 5");
        let activeBatch = null;
        let matchedOperator = null;

        for (const r of rows) {
            try {
                const b = JSON.parse(r.data);
                if (b.active) {
                    const op = b.operators.find(o => String(o.code) === code || (o.previousCodes && o.previousCodes.map(String).includes(code)));
                    if (op) {
                        activeBatch = b;
                        matchedOperator = op;
                        break;
                    }
                }
            } catch (_) {}
        }

        if (!activeBatch || !matchedOperator) {
            const failStat = recordTerminalFailure(clientIp);
            if (failStat.isLocked) {
                await logAuditEvent(req, 'TERMINAL_LOCKOUT', { ip: clientIp, remainingMinutes: failStat.remainingMinutes }, 'LOCKED');
                return res.status(429).json({ error: `5 kez hatalı kod girildi. Terminal erişiminiz 15 dakika kilitlendi.` });
            }
            await logAuditEvent(req, 'TERMINAL_CODE_FAILED', { code, remainingAttempts: failStat.remainingAttempts }, 'FAILURE');
            return res.status(404).json({ error: `Bu koda ait aktif bir fatura kesim görevi bulunamadı. Kalan deneme hakkı: ${failStat.remainingAttempts}` });
        }

        clearTerminalFailure(clientIp);
        await logAuditEvent(req, 'TERMINAL_CODE_SUCCESS', { operatorName: matchedOperator.name, code }, 'SUCCESS');

        // Firmaları çek (Vergi no, adres, unvan için)
        const firmRows = await db.all("SELECT id, data FROM firms");
        const firmMap = new Map();
        for (const fr of firmRows) {
            try {
                const f = JSON.parse(fr.data);
                firmMap.set(f.id, f);
            } catch (_) {}
        }

        // Operatörün faturalarını çek
        const targetIds = matchedOperator.invoiceIds || [];
        const invoices = [];
        let approvedCount = 0;

        for (const id of targetIds) {
            const txRow = await db.get("SELECT data FROM transactions WHERE id = ?", id);
            if (txRow) {
                try {
                    const t = JSON.parse(txRow.data);
                    const firm = firmMap.get(t.firmId) || {};
                    const parentFirm = firm.parentFirmId ? (firmMap.get(firm.parentFirmId) || null) : null;
                    const resolvedTaxNumber =
                        String(firm.taxNumber || '').trim() ||
                        String(firm.tcNumber || '').trim() ||
                        String(parentFirm?.taxNumber || '').trim() ||
                        String(parentFirm?.tcNumber || '').trim() ||
                        '';
                    const resolvedTaxOffice =
                        String(firm.taxOffice || '').trim() ||
                        String(parentFirm?.taxOffice || '').trim() ||
                        '';
                    const resolvedAddress =
                        String(firm.address || '').trim() ||
                        String(parentFirm?.address || '').trim() ||
                        '';
                    const isApproved = t.status === 'APPROVED';
                    if (isApproved) approvedCount++;

                    invoices.push({
                        id: t.id,
                        firmId: t.firmId,
                        firmName: firm.name || 'Bilinmeyen Firma',
                        taxNumber: resolvedTaxNumber,
                        taxOffice: resolvedTaxOffice,
                        address: resolvedAddress,
                        invoiceType: t.invoiceType || firm.defaultInvoiceType || 'E-Arşiv',
                        debt: Number(t.debt) || 0,
                        credit: Number(t.credit) || 0,
                        date: t.date,
                        description: t.description,
                        category: t.category,
                        month: t.month,
                        year: t.year,
                        status: t.status || 'PENDING',
                        calculatedDetails: t.calculatedDetails,
                        firm: {
                            id: firm.id,
                            name: firm.name,
                            taxNumber: resolvedTaxNumber,
                            tcNumber: String(firm.tcNumber || parentFirm?.tcNumber || '').trim(),
                            taxOffice: resolvedTaxOffice,
                            address: resolvedAddress,
                            defaultInvoiceType: firm.defaultInvoiceType,
                            expertPercentage: firm.expertPercentage,
                            doctorPercentage: firm.doctorPercentage,
                            serviceType: firm.serviceType,
                            parentFirmId: firm.parentFirmId
                        }
                    });
                } catch (_) {}
            }
        }

        // Global settings ve cari bakiye hesapla
        const settingsRow = await db.get("SELECT data FROM global_settings WHERE id = 1");
        const globalSettings = settingsRow ? JSON.parse(settingsRow.data) : null;

        // Firma cari bakiyelerini hesapla (SmartCopy için)
        const firmIds = Array.from(new Set(invoices.map(i => i.firmId)));
        const priorBalanceMap = {};
        if (firmIds.length > 0) {
            const allTxRows = await db.all("SELECT data FROM transactions");
            for (const row of allTxRows) {
                try {
                    const t = JSON.parse(row.data);
                    if (firmIds.includes(t.firmId) && (t.status === 'APPROVED' || !t.status)) {
                        priorBalanceMap[t.firmId] = (priorBalanceMap[t.firmId] || 0) + (Number(t.debt) || 0) - (Number(t.credit) || 0);
                    }
                } catch (_) {}
            }
        }

        for (const inv of invoices) {
            inv.priorBalance = priorBalanceMap[inv.firmId] || 0;
        }

        res.json({
            success: true,
            operatorName: matchedOperator.name,
            code: matchedOperator.code,
            batchId: activeBatch.id,
            totalCount: targetIds.length,
            approvedCount,
            pendingCount: targetIds.length - approvedCount,
            globalSettings: globalSettings || { vatRateExpert: 20, vatRateDoctor: 20, simpleDebtMode: false, bankInfo: '' },
            invoices
        });
    } catch (e) {
        console.error('Terminal error:', e);
        res.status(500).json({ error: 'Sunucu hatası' });
    }
});

// 5.5 Terminalden "Kestim / Onayla" (Tekli veya Toplu - Operatör Yetki & PIN Korumalı)
app.post('/api/batches/terminal/approve', async (req, res) => {
    try {
        const clientIp = getClientIp(req);
        const termLock = checkTerminalLockout(clientIp);
        if (termLock.isLocked) {
            return res.status(429).json({ error: `Çok fazla hatalı kod denemesi yapıldı. Terminal erişiminiz ${termLock.remainingMinutes} dakika kilitlendi.` });
        }

        const { code, transactionId, transactionIds } = req.body;
        const cleanCode = code ? String(code).trim() : '';
        const ids = transactionIds && Array.isArray(transactionIds)
            ? transactionIds
            : (transactionId ? [transactionId] : []);

        if (!cleanCode || ids.length === 0) return res.status(400).json({ error: 'Eksik parametre' });

        // Operatör kodu doğrulama
        const rows = await db.all("SELECT id, data FROM invoice_batches ORDER BY id DESC LIMIT 5");
        let matchedOperator = null;
        for (const r of rows) {
            try {
                const b = JSON.parse(r.data);
                if (b.active && Array.isArray(b.operators)) {
                    const op = b.operators.find(o => String(o.code) === cleanCode || (o.previousCodes && o.previousCodes.map(String).includes(cleanCode)));
                    if (op) {
                        matchedOperator = op;
                        break;
                    }
                }
            } catch (_) {}
        }

        if (!matchedOperator) {
            const failStat = recordTerminalFailure(clientIp);
            return res.status(403).json({ error: `Geçersiz operatör kodu. Kalan deneme hakkı: ${failStat.remainingAttempts}` });
        }

        clearTerminalFailure(clientIp);

        // Operatörün sadece kendi yetkisindeki faturaları onaylayabilmesi kontrolü
        const allowedIds = new Set(matchedOperator.invoiceIds || []);
        const validIds = ids.filter(id => allowedIds.has(id));
        if (validIds.length === 0) {
            return res.status(403).json({ error: 'Bu fatura(lar) üzerinde işlem yapma yetkiniz bulunmamaktadır.' });
        }

        await db.run('BEGIN IMMEDIATE TRANSACTION');
        for (const id of validIds) {
            const txRow = await db.get("SELECT data FROM transactions WHERE id = ?", id);
            if (txRow) {
                const t = JSON.parse(txRow.data);
                t.status = 'APPROVED';
                await db.run("UPDATE transactions SET data = ? WHERE id = ?", JSON.stringify(t), id);
            }
        }
        await db.run('COMMIT');

        io.emit('transaction_approved', { ids: validIds });
        io.emit('batch_updated');
        io.emit('db_updated');

        res.json({ success: true, count: validIds.length, message: 'Fatura(lar) onaylandı ve cariye işlendi.' });
    } catch (e) {
        try { await db.run('ROLLBACK'); } catch (_) {}
        console.error('Terminal approve error:', e);
        res.status(500).json({ error: 'Onaylanamadı' });
    }
});

// 5.6 Terminalden "Onayı Geri Al / Bekleyene Al" (Yanlışlıkla Tıklanırsa - Yetki Korumalı)
app.post('/api/batches/terminal/unapprove', async (req, res) => {
    try {
        const clientIp = getClientIp(req);
        const termLock = checkTerminalLockout(clientIp);
        if (termLock.isLocked) {
            return res.status(429).json({ error: `Çok fazla hatalı kod denemesi yapıldı. Terminal erişiminiz ${termLock.remainingMinutes} dakika kilitlendi.` });
        }

        const { code, transactionId } = req.body;
        const cleanCode = code ? String(code).trim() : '';
        if (!cleanCode || !transactionId) return res.status(400).json({ error: 'Eksik parametre' });

        // Operatör kodu doğrulama
        const rows = await db.all("SELECT id, data FROM invoice_batches ORDER BY id DESC LIMIT 5");
        let matchedOperator = null;
        for (const r of rows) {
            try {
                const b = JSON.parse(r.data);
                if (b.active && Array.isArray(b.operators)) {
                    const op = b.operators.find(o => String(o.code) === cleanCode || (o.previousCodes && o.previousCodes.map(String).includes(cleanCode)));
                    if (op) {
                        matchedOperator = op;
                        break;
                    }
                }
            } catch (_) {}
        }

        if (!matchedOperator) {
            const failStat = recordTerminalFailure(clientIp);
            return res.status(403).json({ error: `Geçersiz operatör kodu. Kalan deneme hakkı: ${failStat.remainingAttempts}` });
        }

        clearTerminalFailure(clientIp);

        const allowedIds = new Set(matchedOperator.invoiceIds || []);
        if (!allowedIds.has(transactionId)) {
            return res.status(403).json({ error: 'Bu fatura üzerinde işlem yapma yetkiniz bulunmamaktadır.' });
        }

        const txRow = await db.get("SELECT data FROM transactions WHERE id = ?", transactionId);
        if (!txRow) return res.status(404).json({ error: 'Fatura bulunamadı' });

        const t = JSON.parse(txRow.data);
        t.status = 'PENDING';
        await db.run("UPDATE transactions SET data = ? WHERE id = ?", JSON.stringify(t), transactionId);

        io.emit('batch_updated');
        io.emit('db_updated');

        res.json({ success: true, message: 'Fatura tekrar bekleyenlere alındı.' });
    } catch (e) {
        console.error('Terminal unapprove error:', e);
        res.status(500).json({ error: 'Hata' });
    }
});

// 4. API: Dış Sistemden Gelen Webhook (Yetkili & Güvenli Tetkik Senkronizasyonu)
app.post('/api/webhook/health-services', async (req, res) => {
    try {
        const clientSecret = req.headers['x-webhook-secret'] || req.query.secret;
        if (WEBHOOK_SECRET && clientSecret !== WEBHOOK_SECRET) {
            await logAuditEvent(req, 'WEBHOOK_UNAUTHORIZED', { ip: req.ip }, 'FAILURE');
            return res.status(401).json({ error: 'Yetkisiz erişim: Geçersiz veya eksik Webhook Secret.' });
        }

        const payload = req.body;
        const referrals = Array.isArray(payload) ? payload : [payload];
        
        let changedCount = 0;
        for (const ref of referrals) {
            if (ref.action === 'delete') {
                const existingRow = await db.get(`SELECT id, data FROM external_health WHERE data LIKE ?`, `%"referralId":"${ref.id}"%`);
                if (existingRow) {
                    const existingData = JSON.parse(existingRow.data);
                    if (!existingData.isBilled) {
                        await db.run('DELETE FROM external_health WHERE id = ?', existingRow.id);
                        changedCount++;
                    }
                }
                continue;
            }

            if (ref.paymentMethod === 'INVOICE') {
                const compName = (ref.employee?.company || '').trim();
                let matchedFirmId = ref.companyId || (ref.employee && ref.employee.companyId);
                if (!matchedFirmId && compName) {
                    const firmRow = await db.get(`SELECT id FROM firms WHERE data LIKE ?`, `%"name":"${compName}"%`);
                    if (firmRow) matchedFirmId = firmRow.id;
                }

                const existingRow = await db.get(`SELECT id, data FROM external_health WHERE data LIKE ?`, `%"referralId":"${ref.id}"%`);
                if (existingRow) {
                    const existingData = JSON.parse(existingRow.data);
                    if (!existingData.isBilled) {
                        existingData.sourceCompanyName = compName || existingData.sourceCompanyName || 'Bilinmiyor';
                        existingData.employeeName = ref.employee?.fullName || existingData.employeeName || 'Bilinmiyor';
                        existingData.exams = ref.exams || existingData.exams || [];
                        existingData.amount = Number(ref.totalPrice) || 0;
                        existingData.date = ref.referralDate || existingData.date;
                        if (matchedFirmId) existingData.matchedFirmId = matchedFirmId;
                        await db.run('UPDATE external_health SET data = ? WHERE id = ?', JSON.stringify(existingData), existingRow.id);
                        changedCount++;
                    }
                } else {
                    const newId = 'ext_' + Date.now() + Math.random().toString(36).substr(2, 5);
                    const item = {
                        id: newId,
                        sourceCompanyName: compName || 'Bilinmiyor',
                        employeeName: ref.employee?.fullName || 'Bilinmiyor',
                        exams: ref.exams || [],
                        amount: Number(ref.totalPrice) || 0,
                        date: ref.referralDate || new Date().toISOString(),
                        isBilled: false,
                        referralId: ref.id,
                        matchedFirmId: matchedFirmId
                    };
                    await db.run('INSERT INTO external_health (id, data) VALUES (?, ?)', newId, JSON.stringify(item));
                    changedCount++;
                }
            } else if (ref.paymentMethod && ref.paymentMethod !== 'INVOICE') {
                // Sevk ödeme yöntemi Nakit veya POS'a çevrildiyse ve henüz faturalandırılmadıysa çıkar
                const existingRow = await db.get(`SELECT id, data FROM external_health WHERE data LIKE ?`, `%"referralId":"${ref.id}"%`);
                if (existingRow) {
                    const existingData = JSON.parse(existingRow.data);
                    if (!existingData.isBilled) {
                        await db.run('DELETE FROM external_health WHERE id = ?', existingRow.id);
                        changedCount++;
                    }
                }
            }
        }

        if (changedCount > 0) io.emit('db_updated');
        res.json({ success: true, message: 'Webhook processed', changedCount });
    } catch (e) {
        console.error('Webhook hatası:', e);
        res.status(500).json({ error: 'Internal error' });
    }
});

// ==========================================
// 6. TETKİK FİRMA EŞLEŞTİRME & DÖNEMSEL SEVK ÇEKME
// ==========================================

// 6.0 Tarih Aralığına Göre Tetkik / Sevkleri Çek & Senkronize Et
app.post('/api/tetkik/sync', authenticateToken, async (req, res) => {
    try {
        const { startDate, endDate, purgeOtherUnbilled = true } = req.body;
        const result = await reconcileWithTetkik(startDate, endDate, purgeOtherUnbilled);
        io.emit('db_updated');
        res.json({
            success: true,
            message: 'Sevkler seçilen tarih aralığına göre başarıyla eşitlendi.',
            ...result
        });
    } catch (e) {
        console.error('Tetkik sync error:', e);
        res.status(500).json({ error: 'Sevk senkronizasyonu başarısız oldu: ' + e.message });
    }
});

// 6.1 Tetkik Sistemindeki Firmaları ve Eşleşme Durumlarını Getir (Tarih Filtreli)
app.get('/api/tetkik/companies', authenticateToken, async (req, res) => {
    try {
        const { startDate, endDate } = req.query;
        let start = startDate ? new Date(startDate) : null;
        if (start && !isNaN(start.getTime())) start.setHours(0, 0, 0, 0);
        else start = null;

        let end = endDate ? new Date(endDate) : null;
        if (end && !isNaN(end.getTime())) end.setHours(23, 59, 59, 999);
        else end = null;

        let tetkikDataPath = path.join(__dirname, 'osgb-tetkik-takip', 'global_data.json');
        if (!fs.existsSync(tetkikDataPath)) {
            tetkikDataPath = path.join(__dirname, '..', 'osgb-tetkik-takip', 'global_data.json');
        }
        if (!fs.existsSync(tetkikDataPath)) {
            tetkikDataPath = 'C:\\Users\\emins\\Downloads\\osgb-tetkik-takip\\global_data.json';
        }

        let tetkikCompanies = [];
        let referrals = [];
        if (fs.existsSync(tetkikDataPath)) {
            try {
                const raw = JSON.parse(fs.readFileSync(tetkikDataPath, 'utf8'));
                tetkikCompanies = raw.companies || [];
                referrals = raw.referrals || [];
            } catch (_) {}
        }

        // Mevcut eşleştirmeleri çek
        const mappingRows = await db.all("SELECT tetkik_name, target_firm_id FROM tetkik_firm_mappings");
        const mappingMap = new Map();
        for (const mr of mappingRows) {
            mappingMap.set(mr.tetkik_name, mr.target_firm_id);
        }

        // Fatura Takip firmalarını çek
        const fRows = await db.all("SELECT id, data FROM firms");
        const firmNameMap = new Map();
        const faturaFirms = fRows.map(r => {
            try { 
                const parsed = JSON.parse(r.data);
                if (parsed.name) firmNameMap.set(parsed.name.trim().toLowerCase(), parsed.id);
                return parsed;
            } catch (_) { return null; }
        }).filter(Boolean).sort((a, b) => (a.name || '').localeCompare(b.name || '', 'tr'));

        // Tetkik şirketleri metadata haritası
        const tetkikMetaMap = new Map();
        for (const c of tetkikCompanies) {
            const cName = (c.name || '').trim();
            if (cName) tetkikMetaMap.set(cName, c);
        }

        // Sevklerden SADECE faturalı (paymentMethod === 'INVOICE') olanları topla
        // Faturasız (CASH / POS) kayıtlar ve sevki olmayan firmalar ASLA dahil edilmez!
        const compMap = new Map();
        let totalInRange = 0;
        let totalAmountInRange = 0;

        for (const ref of referrals) {
            if (!ref || ref.paymentMethod !== 'INVOICE' || ref.isExternalRecord) continue;

            const compName = (ref.employee?.company || '').trim();
            if (!compName) continue;

            // Tarih filtresi uygula
            if (start || end) {
                const rDate = new Date(ref.referralDate || Date.now());
                if (start && rDate < start) continue;
                if (end && rDate > end) continue;
            }

            if (!compMap.has(compName)) {
                const meta = tetkikMetaMap.get(compName) || {};
                let matchedId = mappingMap.get(compName) || '';
                if (!matchedId) {
                    matchedId = firmNameMap.get(compName.toLowerCase()) || '';
                }

                compMap.set(compName, {
                    id: meta.id || ('ref_' + compName),
                    name: compName,
                    hazardClass: meta.hazardClass || '-',
                    doctor: meta.assignedDoctor || '-',
                    specialist: meta.assignedSpecialist || '-',
                    totalReferrals: 0,
                    totalAmount: 0,
                    unbilledReferrals: 0,
                    unbilledAmount: 0,
                    matchedFirmId: matchedId
                });
            }

            const item = compMap.get(compName);
            item.totalReferrals++;
            const price = Number(ref.totalPrice) || 0;
            item.totalAmount += price;

            item.unbilledReferrals++;
            item.unbilledAmount += price;
            totalInRange++;
            totalAmountInRange += price;
        }

        const companiesList = Array.from(compMap.values()).filter(c => c.unbilledReferrals > 0).sort((a, b) => {
            if (b.unbilledAmount !== a.unbilledAmount) {
                return b.unbilledAmount - a.unbilledAmount;
            }
            if (b.totalReferrals !== a.totalReferrals) {
                return b.totalReferrals - a.totalReferrals;
            }
            return a.name.localeCompare(b.name, 'tr');
        });

        res.json({
            success: true,
            tetkikCompanies: companiesList,
            faturaFirms,
            dateRange: {
                startDate: startDate || null,
                endDate: endDate || null
            },
            totalReferralsInRange: totalInRange,
            totalAmountInRange: totalAmountInRange
        });
    } catch (e) {
        console.error('Tetkik companies error:', e);
        res.status(500).json({ error: 'Tetkik firmaları yüklenemedi' });
    }
});

// 6.1.5 Sevk Sisteminden Gelen Nakit ve POS Gelir Özeti (Ana Sayfa için)
app.get('/api/tetkik/income-summary', authenticateToken, async (req, res) => {
    try {
        const referrals = await loadTetkikReferrals();
        const emptyBucket = () => ({ cash: 0, pos: 0, total: 0, cashCount: 0, posCount: 0 });
        const summary = {
            connected: Array.isArray(referrals),
            thisMonth: emptyBucket(),
            thisYear: emptyBucket(),
            allTime: emptyBucket(),
            monthly: {}
        };

        if (!Array.isArray(referrals)) {
            return res.json({ success: true, ...summary });
        }

        const now = new Date();
        const curMonth = now.getMonth() + 1;
        const curYear = now.getFullYear();

        for (const r of referrals) {
            if (!r || r.isExternalRecord) continue;
            if (r.status === 'CANCELLED') continue;
            const pm = r.paymentMethod;
            if (pm !== 'CASH' && pm !== 'POS') continue;

            const amount = Number(r.totalPrice) || 0;
            if (amount <= 0) continue;

            const d = new Date(r.referralDate || Date.now());
            if (isNaN(d.getTime())) continue;
            const m = d.getMonth() + 1;
            const y = d.getFullYear();
            const ymKey = `${y}-${String(m).padStart(2, '0')}`;

            const addTo = (bucket) => {
                if (pm === 'CASH') {
                    bucket.cash += amount;
                    bucket.cashCount += 1;
                } else {
                    bucket.pos += amount;
                    bucket.posCount += 1;
                }
                bucket.total += amount;
            };

            addTo(summary.allTime);
            if (y === curYear) addTo(summary.thisYear);
            if (y === curYear && m === curMonth) addTo(summary.thisMonth);

            if (!summary.monthly[ymKey]) summary.monthly[ymKey] = emptyBucket();
            addTo(summary.monthly[ymKey]);
        }

        res.json({ success: true, ...summary });
    } catch (e) {
        console.error('Tetkik income summary error:', e);
        res.status(500).json({ error: 'Sevk nakit/POS özeti alınamadı' });
    }
});

// 6.2 Eşleştirmeleri Kaydet ve Sevkleri Güncelle
app.post('/api/tetkik/save-mappings', authenticateToken, async (req, res) => {
    try {
        const { mappings } = req.body;
        if (!Array.isArray(mappings)) return res.status(400).json({ error: 'Geçersiz veri' });

        await db.run('BEGIN IMMEDIATE TRANSACTION');
        const stmt = await db.prepare("INSERT OR REPLACE INTO tetkik_firm_mappings (id, tetkik_name, target_firm_id, updated_at) VALUES (?, ?, ?, ?)");
        
        for (const m of mappings) {
            if (!m.tetkikName) continue;
            const id = 'tfm_' + Buffer.from(m.tetkikName).toString('base64').replace(/=/g, '');
            await stmt.run(id, m.tetkikName, m.targetFirmId || 'IGNORE', new Date().toISOString());
        }
        await stmt.finalize();

        // external_health tablosundaki sevkleri anında bu eşleştirmelere göre güncelle
        const mappingMap = new Map();
        mappings.forEach(m => mappingMap.set(m.tetkikName, m.targetFirmId));

        const healthRows = await db.all("SELECT id, data FROM external_health");
        const updateHealthStmt = await db.prepare("UPDATE external_health SET data = ? WHERE id = ?");
        let updatedCount = 0;

        for (const hr of healthRows) {
            try {
                const item = JSON.parse(hr.data);
                if (mappingMap.has(item.sourceCompanyName)) {
                    const targetId = mappingMap.get(item.sourceCompanyName);
                    const newMatched = (targetId && targetId !== 'IGNORE') ? targetId : undefined;
                    if (item.matchedFirmId !== newMatched) {
                        item.matchedFirmId = newMatched;
                        await updateHealthStmt.run(JSON.stringify(item), hr.id);
                        updatedCount++;
                    }
                }
            } catch (_) {}
        }
        await updateHealthStmt.finalize();
        await db.run('COMMIT');

        io.emit('db_updated');
        res.json({ success: true, count: mappings.length, updatedCount });
    } catch (e) {
        try { await db.run('ROLLBACK'); } catch (_) {}
        console.error('Save mappings error:', e);
        res.status(500).json({ error: 'Eşleştirmeler kaydedilemedi' });
    }
});

// 6.3 Tetkik Firmasından Fatura Sistemine Yeni Firma Oluştur ve Eşleştir
app.post('/api/tetkik/create-firm', authenticateToken, async (req, res) => {
    try {
        const { tetkikName, hazardClass } = req.body;
        if (!tetkikName) return res.status(400).json({ error: 'Firma adı gerekli' });

        const newId = 'firm_' + Date.now() + Math.random().toString(36).substr(2, 4);
        const newFirm = {
            id: newId,
            name: tetkikName.trim(),
            hazardClass: hazardClass && hazardClass !== '-' ? hazardClass : 'Az Tehlikeli',
            pricingModel: 'STANDARD',
            baseFee: 0,
            basePersonLimit: 0,
            extraPersonFee: 0,
            defaultInvoiceType: 'E-Arşiv',
            expertPercentage: 50,
            doctorPercentage: 50,
            serviceType: 'BOTH',
            createdAt: new Date().toISOString()
        };

        await db.run('BEGIN IMMEDIATE TRANSACTION');
        await db.run("INSERT INTO firms (id, data) VALUES (?, ?)", newId, JSON.stringify(newFirm));

        const mappingId = 'tfm_' + Buffer.from(tetkikName).toString('base64').replace(/=/g, '');
        await db.run("INSERT OR REPLACE INTO tetkik_firm_mappings (id, tetkik_name, target_firm_id, updated_at) VALUES (?, ?, ?, ?)",
            mappingId, tetkikName, newId, new Date().toISOString());

        // Sevkleri güncelle
        const healthRows = await db.all("SELECT id, data FROM external_health");
        const updateHealthStmt = await db.prepare("UPDATE external_health SET data = ? WHERE id = ?");
        for (const hr of healthRows) {
            try {
                const item = JSON.parse(hr.data);
                if (item.sourceCompanyName === tetkikName) {
                    item.matchedFirmId = newId;
                    await updateHealthStmt.run(JSON.stringify(item), hr.id);
                }
            } catch (_) {}
        }
        await updateHealthStmt.finalize();
        await db.run('COMMIT');

        io.emit('db_updated');
        res.json({ success: true, firm: newFirm });
    } catch (e) {
        try { await db.run('ROLLBACK'); } catch (_) {}
        console.error('Create firm from tetkik error:', e);
        res.status(500).json({ error: 'Firma oluşturulamadı' });
    }
});

// --- GÜVENLİK DENETİM GÜNLÜĞÜ (Audit Logs - Admin Only) ---
app.get('/api/audit-logs', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const limit = Math.min(Number(req.query.limit) || 100, 500);
        const logs = await db.all('SELECT * FROM audit_logs ORDER BY timestamp DESC LIMIT ?', limit);
        res.json({ success: true, logs });
    } catch (e) {
        console.error('Audit log çekme hatası:', e);
        res.status(500).json({ error: 'Denetim kayıtları alınamadı.' });
    }
});

// --- SİSTEM GÜVENLİK DURUMU RAPORU (Admin Only) ---
app.get('/api/security-status', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const users = readUsers();
        const totalUsers = users.length;
        const usersWith2FA = users.filter(u => u.twoFactorEnabled).length;
        const now = Date.now();
        const lockedAccounts = Array.from(loginAttempts.values()).filter(r => r.lockedUntil && r.lockedUntil > now).length;
        const auditCount = (await db.get('SELECT COUNT(*) as cnt FROM audit_logs'))?.cnt || 0;
        const backupFiles = fs.existsSync(backupDir) ? fs.readdirSync(backupDir).filter(f => f.endsWith('.sqlite')) : [];

        res.json({
            success: true,
            status: {
                jwtConfigured: !!process.env.JWT_SECRET && process.env.JWT_SECRET !== 'osgb_pro_super_secret_key_2024',
                encryptionConfigured: !!KEY_BUFFER,
                totalUsers,
                usersWith2FA,
                twoFactorRatio: totalUsers > 0 ? Math.round((usersWith2FA / totalUsers) * 100) : 0,
                activeLockouts: lockedAccounts,
                totalAuditEvents: auditCount,
                backupCount: backupFiles.length,
                latestBackup: backupFiles.length > 0 ? backupFiles.sort().reverse()[0] : null
            }
        });
    } catch (e) {
        console.error('Güvenlik durumu hatası:', e);
        res.status(500).json({ error: 'Güvenlik durumu alınamadı.' });
    }
});

// --- KRİPTOLU KASA YEDEĞİ İNDİRME (Admin Only / Felaket Kurtarma) ---
app.get('/api/backup/download-vault', authenticateToken, requireAdmin, async (req, res) => {
    try {
        if (!db) return res.status(500).json({ error: 'Veritabanı bağlı değil' });

        const firms = await db.all("SELECT * FROM firms");
        const transactions = await db.all("SELECT * FROM transactions");
        const batches = await db.all("SELECT * FROM invoice_batches");
        const auditLogs = await db.all("SELECT * FROM audit_logs ORDER BY timestamp DESC LIMIT 500");
        const users = readUsers();

        const rawVault = JSON.stringify({
            exportDate: new Date().toISOString(),
            version: '2.2.0-secure-vault',
            firms,
            transactions,
            batches,
            auditLogs,
            users: users.map(u => ({ ...u, password: u.password }))
        });

        // AES-256-GCM ile şifrele (Encryption-at-Rest / Vault)
        const encryptedVault = encryptSecret(rawVault);
        await logAuditEvent(req, 'VAULT_BACKUP_DOWNLOADED', { user: req.user.username }, 'SUCCESS');

        const filename = `osgb_profinans_vault_${new Date().toISOString().slice(0, 10)}.enc`;
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        res.setHeader('Content-Type', 'application/octet-stream');
        res.send(encryptedVault);
    } catch (e) {
        console.error('Vault backup hatası:', e);
        res.status(500).json({ error: 'Kasa yedeği oluşturulamadı.' });
    }
});

// =========================================================================
// TELEGRAM BOT ENTEGRASYONU (Cari Sorgulama, Bakiye Kartı & PDF Ekstre)
// =========================================================================

let telegramPollingAbort = null;
let isTelegramPolling = false;

// Türkçe karakterleri normalize et (Latin-1 / PDF uyumluluğu için)
function replaceTR(text) {
    if (!text) return '';
    return String(text)
        .replace(/Ğ/g, 'G').replace(/ğ/g, 'g')
        .replace(/Ü/g, 'U').replace(/ü/g, 'u')
        .replace(/Ş/g, 'S').replace(/ş/g, 's')
        .replace(/İ/g, 'I').replace(/ı/g, 'i')
        .replace(/Ö/g, 'O').replace(/ö/g, 'o')
        .replace(/Ç/g, 'C').replace(/ç/g, 'c');
}

// Türkçe arama normalizasyonu (Büyük/küçük harf duyarsız arama)
function turkishSearchNormalize(str) {
    if (!str) return '';
    return String(str)
        .replace(/İ/g, 'i').replace(/I/g, 'ı')
        .toLowerCase()
        .trim();
}

function escapeTelegramHtml(str) {
    if (!str) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

async function isTelegramUserAllowed(telegramId) {
    if (!telegramId || !db) return false;
    const row = await db.get("SELECT id FROM telegram_allowed_users WHERE telegram_id = ?", [String(telegramId)]);
    return !!row;
}

async function searchFirmsInDb(query) {
    if (!db) return [];
    const rows = await db.all("SELECT id, data FROM firms");
    const firms = rows.map(r => {
        try {
            const parsed = JSON.parse(r.data);
            if (!parsed.id) parsed.id = r.id;
            return parsed;
        } catch (_) { return null; }
    }).filter(Boolean);

    const normQuery = turkishSearchNormalize(query);
    const filtered = firms.filter(f => {
        const normName = turkishSearchNormalize(f.name);
        return normName.includes(normQuery);
    });

    filtered.sort((a, b) => {
        const aStarts = turkishSearchNormalize(a.name).startsWith(normQuery);
        const bStarts = turkishSearchNormalize(b.name).startsWith(normQuery);
        if (aStarts && !bStarts) return -1;
        if (!aStarts && bStarts) return 1;
        return (a.name || '').localeCompare(b.name || '', 'tr');
    });

    return filtered;
}

async function getFirmById(firmId) {
    if (!db) return null;
    const row = await db.get("SELECT id, data FROM firms WHERE id = ?", [firmId]);
    if (row) {
        try {
            const parsed = JSON.parse(row.data);
            if (!parsed.id) parsed.id = row.id;
            return parsed;
        } catch (_) {}
    }
    const all = await db.all("SELECT id, data FROM firms");
    for (const r of all) {
        try {
            const p = JSON.parse(r.data);
            if (String(p.id) === String(firmId) || String(r.id) === String(firmId)) {
                if (!p.id) p.id = r.id;
                return p;
            }
        } catch (_) {}
    }
    return null;
}

async function getTransactionsForFirm(firmId, cutoffDate = null) {
    if (!db) return [];
    const rows = await db.all("SELECT data FROM transactions WHERE data LIKE ?", [`%"firmId":"${firmId}"%`]);
    const cutoffTime = (cutoffDate && !isNaN(Date.parse(cutoffDate))) ? new Date(cutoffDate + 'T23:59:59.999Z').getTime() : null;
    return rows.map(r => {
        try { return JSON.parse(r.data); } catch (_) { return null; }
    }).filter(t => {
        if (!t || String(t.firmId) !== String(firmId)) return false;
        if (t.status && t.status !== 'APPROVED') return false;
        if (cutoffTime && t.date) {
            const transTime = new Date(t.date).getTime();
            if (!isNaN(transTime) && transTime > cutoffTime) return false;
        }
        return true;
    });
}

// Telegram Mesaj Gönderme
async function sendTelegramMessage(token, chatId, text, extra = {}) {
    try {
        const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                chat_id: chatId,
                text,
                parse_mode: 'HTML',
                ...extra
            })
        });
        return await res.json();
    } catch (e) {
        console.error('[Telegram API] Mesaj gönderme hatası:', e);
        return { ok: false, error: e.message };
    }
}

// Yetkili Yöneticilere Telegram Botu Üzerinden Uyarı Bildirimi Gönderme
async function broadcastTelegramAdminAlert(htmlMessage) {
    try {
        if (!db) return;
        const tgCfg = await db.get("SELECT bot_token, is_active FROM telegram_config WHERE id = 1");
        if (!tgCfg || !tgCfg.bot_token || !tgCfg.is_active) {
            console.warn('[Telegram Alert] Telegram bot aktif veya yapılandırılmış değil, uyarı gönderilemedi.');
            return;
        }
        const allowedUsers = await db.all("SELECT telegram_id FROM telegram_allowed_users");
        if (!allowedUsers || allowedUsers.length === 0) {
            console.warn('[Telegram Alert] Bildirim gönderilecek yetkili telegram kullanıcısı bulunamadı.');
            return;
        }
        for (const u of allowedUsers) {
            if (u.telegram_id) {
                await sendTelegramMessage(tgCfg.bot_token, u.telegram_id, htmlMessage);
            }
        }
    } catch (err) {
        console.error('[Telegram Alert] Uyarı yayınlama hatası:', err.message);
    }
}

// Telegram Callback Yanıtlama (Yükleniyor bildirimleri ve uyarılar)
async function answerTelegramCallbackQuery(token, callbackQueryId, text = '', showAlert = false) {
    try {
        await fetch(`https://api.telegram.org/bot${token}/answerCallbackQuery`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                callback_query_id: callbackQueryId,
                text,
                show_alert: showAlert
            })
        });
    } catch (_) {}
}

// Telegram Dosya (PDF) Gönderme
async function sendTelegramDocument(token, chatId, fileBuffer, filename, caption) {
    try {
        const formData = new FormData();
        formData.append('chat_id', String(chatId));
        if (caption) formData.append('caption', caption);
        formData.append('parse_mode', 'HTML');
        const blob = new Blob([fileBuffer], { type: 'application/pdf' });
        formData.append('document', blob, filename);

        const res = await fetch(`https://api.telegram.org/bot${token}/sendDocument`, {
            method: 'POST',
            body: formData
        });
        return await res.json();
    } catch (e) {
        console.error('[Telegram API] Belge gönderme hatası:', e);
        return { ok: false, error: e.message };
    }
}

// jsPDF ile Hafızada (In-Memory) Cari Ekstre PDF Oluşturma
function generateFirmStatementPDF(firm, transactions) {
    const doc = new jsPDF();
    
    // Üst Başlık
    doc.setFontSize(20);
    doc.setTextColor(30, 64, 175); // Royal Blue
    doc.text("CARI HESAP EKSTRESI", 14, 20);

    // Firma Bilgisi
    doc.setFontSize(10);
    doc.setTextColor(50, 50, 50);
    doc.setFont("helvetica", "bold");
    doc.text("Firma:", 14, 30);
    doc.setFont("helvetica", "normal");
    const firmNameLines = doc.splitTextToSize(replaceTR(firm.name || 'Bilinmeyen Firma'), 95);
    doc.text(firmNameLines, 30, 30);

    const afterNameY = 30 + (firmNameLines.length * 4.5);
    doc.setFont("helvetica", "bold");
    doc.text("Tarih:", 14, afterNameY);
    doc.setFont("helvetica", "normal");
    doc.text(new Date().toLocaleDateString('tr-TR'), 30, afterNameY);

    // Onaylı Hareketler
    const reportTrans = (transactions || []).filter(t => {
        if (t.type === 'ÇEK' || t.type === 'CHEQUE') return t.chequeStatus === 'COLLECTED';
        return t.status === 'APPROVED' || !t.status;
    });

    reportTrans.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

    const totalBilled = reportTrans.filter(t => t.type === 'FATURA' || t.type === 'INVOICE').reduce((sum, t) => sum + (Number(t.debt) || 0), 0);
    const totalPaid = reportTrans.reduce((sum, t) => sum + (Number(t.credit) || 0), 0);
    const balance = totalBilled - totalPaid;

    // Özet Finansal Kutu
    const summaryY = 18;
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(203, 213, 225);
    doc.roundedRect(122, summaryY, 74, 26, 2, 2, 'FD');

    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    doc.setFont("helvetica", "bold");
    doc.text("Toplam Borc:", 126, summaryY + 6.5);
    doc.text("Toplam Odenen:", 126, summaryY + 13);
    doc.text("GUNCEL BAKIYE:", 126, summaryY + 21);

    doc.setFont("helvetica", "normal");
    doc.text(`${totalBilled.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL`, 192, summaryY + 6.5, { align: 'right' });
    doc.text(`${totalPaid.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL`, 192, summaryY + 13, { align: 'right' });

    doc.setFont("helvetica", "bold");
    if (balance > 0) {
        doc.setTextColor(220, 38, 38);
        doc.text(`${balance.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL (Borclu)`, 192, summaryY + 21, { align: 'right' });
    } else if (balance < 0) {
        doc.setTextColor(16, 185, 129);
        doc.text(`${Math.abs(balance).toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL (Alacakli)`, 192, summaryY + 21, { align: 'right' });
    } else {
        doc.setTextColor(71, 85, 105);
        doc.text("0.00 TL", 192, summaryY + 21, { align: 'right' });
    }

    doc.setTextColor(0, 0, 0);

    const monthNames = ['Ocak', 'Subat', 'Mart', 'Nisan', 'Mayis', 'Haziran', 'Temmuz', 'Agustos', 'Eylul', 'Ekim', 'Kasim', 'Aralik'];
    const rows = reportTrans.map(t => {
        const d = new Date(t.date);
        const dateStr = !isNaN(d.getTime()) ? d.toLocaleDateString('tr-TR') : t.date;
        const periodStr = t.month ? `${monthNames[t.month - 1] || t.month} ${t.year || ''}` : '-';
        return [
            replaceTR(periodStr),
            dateStr,
            replaceTR(t.description || '-'),
            t.debt > 0 ? `${Number(t.debt).toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL` : '-',
            t.credit > 0 ? `${Number(t.credit).toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL` : '-'
        ];
    });

    const startY = Math.max(afterNameY + 8, summaryY + 31);

    doc.autoTable({
        startY,
        head: [['Donem', 'Islem Tarihi', 'Aciklama', 'Borc (Fatura)', 'Alacak (Odeme)']],
        body: rows,
        styles: { font: 'helvetica', fontSize: 8.5, cellPadding: 3.5 },
        headStyles: { fillColor: [30, 64, 175], textColor: 255, fontStyle: 'bold' },
        alternateRowStyles: { fillColor: [248, 250, 252] },
        columnStyles: {
            0: { cellWidth: 26 },
            1: { cellWidth: 24 },
            2: { cellWidth: 'auto' },
            3: { cellWidth: 32, halign: 'right' },
            4: { cellWidth: 32, halign: 'right' }
        },
        theme: 'grid',
        margin: { top: 10, bottom: 20, left: 14, right: 14 },
        pageBreak: 'auto',
        foot: [[
            'TOPLAM',
            '',
            '',
            `${totalBilled.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL`,
            `${totalPaid.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL`
        ]],
        footStyles: { fillColor: [226, 232, 240], textColor: [15, 23, 42], fontStyle: 'bold', halign: 'right' },
        didParseCell: function(data) {
            if (data.section === 'foot' && data.column.index === 0) {
                data.cell.styles.halign = 'left';
            }
        }
    });

    const pageCount = doc.internal.getNumberOfPages();
    for (let i = 1; i <= pageCount; i++) {
        doc.setPage(i);
        doc.setFontSize(8);
        doc.setTextColor(148, 163, 184);
        doc.text(`OSGB ProFinans - Sayfa ${i} / ${pageCount}`, doc.internal.pageSize.width / 2, doc.internal.pageSize.height - 8, { align: 'center' });
    }

    return Buffer.from(doc.output('arraybuffer'));
}

// Firma Bakiye Kartı Gönderme
async function sendFirmSummaryCard(token, chatId, firm) {
    const transactions = await getTransactionsForFirm(firm.id);
    const approvedTrans = transactions.filter(t => {
        if (t.type === 'ÇEK' || t.type === 'CHEQUE') return t.chequeStatus === 'COLLECTED';
        return t.status === 'APPROVED' || !t.status;
    });

    const totalBilled = approvedTrans.filter(t => t.type === 'FATURA' || t.type === 'INVOICE').reduce((sum, t) => sum + (Number(t.debt) || 0), 0);
    const totalPaid = approvedTrans.reduce((sum, t) => sum + (Number(t.credit) || 0), 0);
    const balance = totalBilled - totalPaid;

    let lastTransInfo = 'Henüz işlem kaydı yok';
    if (approvedTrans.length > 0) {
        const sorted = [...approvedTrans].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
        const last = sorted[0];
        const d = new Date(last.date);
        const dateStr = !isNaN(d.getTime()) ? d.toLocaleDateString('tr-TR') : last.date;
        lastTransInfo = `${dateStr} - ${last.description || last.type}`;
    }

    const balanceStr = `${balance.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} TL`;
    let balanceBadge = '⚪ (Bakiye 0)';
    if (balance > 0) balanceBadge = '🔴 (Borçlu)';
    else if (balance < 0) balanceBadge = '🟢 (Alacaklı)';

    const msg = 
        `🏢 <b>${escapeTelegramHtml(firm.name)}</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━\n` +
        `💰 <b>GÜNCEL BAKİYE:</b> <code>${balanceStr}</code> ${balanceBadge}\n` +
        `📄 <b>Toplam Fatura (Borç):</b> ${totalBilled.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL\n` +
        `💳 <b>Toplam Tahsilat (Ödenen):</b> ${totalPaid.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL\n` +
        `📅 <b>Son Hareket:</b> <i>${escapeTelegramHtml(lastTransInfo)}</i>\n` +
        `━━━━━━━━━━━━━━━━━━━━`;

    const inlineKeyboard = [
        [
            { text: '📄 Cari Ekstre (PDF İndir)', callback_data: `pdf_${firm.id}` }
        ],
        [
            { text: '🔍 Yeni Firma Ara', callback_data: 'new_search' }
        ]
    ];

    await sendTelegramMessage(token, chatId, msg, {
        reply_markup: { inline_keyboard: inlineKeyboard }
    });
}

// Telegram Gelen İstek / Mesaj Yöneticisi
async function handleTelegramUpdate(token, update) {
    const message = update.message;
    const callbackQuery = update.callback_query;

    if (message && message.from) {
        const telegramId = String(message.from.id);
        const chatId = message.chat.id;

        // Yetki Kontrolü
        const isAllowed = await isTelegramUserAllowed(telegramId);
        if (!isAllowed) {
            const rejectMsg = 
                `⛔ <b>Yetkisiz Erişim!</b>\n\n` +
                `Telegram ID Numaranız: <code>${telegramId}</code>\n\n` +
                `Bu bot yalnızca yetkilendirilmiş şirket personellerine ve yöneticilerine açıktır.\n` +
                `Lütfen bu ID numaranızı sistem yöneticinize ileterek <b>Ayarlar > Telegram Bot</b> menüsünden eklemesini talep ediniz.`;
            await sendTelegramMessage(token, chatId, rejectMsg);
            return;
        }

        const text = (message.text || '').trim();
        if (!text) return;

        if (text === '/start' || text === '/yardim' || text === '/help') {
            const welcomeMsg = 
                `👋 Merhaba <b>${escapeTelegramHtml(message.from.first_name || 'Kullanıcı')}</b>!\n\n` +
                `🏢 <b>OSGB Cari Bakiye & Ekstre Botu</b>'na hoş geldiniz.\n\n` +
                `🔍 <b>Nasıl Kullanılır?</b>\n` +
                `Sorgulamak istediğiniz firmanın adını veya adından bir kelimeyi buraya yazıp gönderin.\n\n` +
                `<i>Örnek: Tekstil, Demir, MBM, Akın</i>`;
            await sendTelegramMessage(token, chatId, welcomeMsg);
            return;
        }

        // Firma Arama
        const matchedFirms = await searchFirmsInDb(text);
        if (matchedFirms.length === 0) {
            const notFoundMsg = `❌ "<b>${escapeTelegramHtml(text)}</b>" ile eşleşen bir firma bulunamadı.\nLütfen firma adının farklı bir kelimesini deneyin.`;
            await sendTelegramMessage(token, chatId, notFoundMsg);
            return;
        }

        if (matchedFirms.length === 1) {
            await sendFirmSummaryCard(token, chatId, matchedFirms[0]);
            return;
        }

        const displayFirms = matchedFirms.slice(0, 10);
        const inlineKeyboard = displayFirms.map(f => [
            { text: `🏢 ${f.name.slice(0, 36)}`, callback_data: `f_${f.id}` }
        ]);

        let listMsg = `🔍 "<b>${escapeTelegramHtml(text)}</b>" için <b>${matchedFirms.length}</b> firma bulundu:\nLütfen durumunu görmek istediğiniz firmayı seçin 👇`;
        if (matchedFirms.length > 10) {
            listMsg += `\n<i>(İlk 10 firma listelenmiştir)</i>`;
        }

        await sendTelegramMessage(token, chatId, listMsg, {
            reply_markup: { inline_keyboard: inlineKeyboard }
        });
        return;
    }

    if (callbackQuery && callbackQuery.from) {
        const telegramId = String(callbackQuery.from.id);
        const chatId = callbackQuery.message?.chat?.id;
        const callbackId = callbackQuery.id;
        const data = callbackQuery.data || '';

        const isAllowed = await isTelegramUserAllowed(telegramId);
        if (!isAllowed) {
            await answerTelegramCallbackQuery(token, callbackId, '⛔ Yetkiniz bulunmuyor!', true);
            return;
        }

        if (data.startsWith('f_')) {
            const firmId = data.replace('f_', '');
            const firm = await getFirmById(firmId);
            if (!firm) {
                await answerTelegramCallbackQuery(token, callbackId, 'Firma sistemde bulunamadı!', true);
                return;
            }
            await answerTelegramCallbackQuery(token, callbackId);
            await sendFirmSummaryCard(token, chatId, firm);
            return;
        }

        if (data.startsWith('pdf_')) {
            const firmId = data.replace('pdf_', '');
            const firm = await getFirmById(firmId);
            if (!firm) {
                await answerTelegramCallbackQuery(token, callbackId, 'Firma sistemde bulunamadı!', true);
                return;
            }
            await answerTelegramCallbackQuery(token, callbackId, '📄 PDF Ekstresi hazırlanıyor, lütfen bekleyin...');

            try {
                const trans = await getTransactionsForFirm(firmId);
                const pdfBuffer = generateFirmStatementPDF(firm, trans);
                const safeName = replaceTR(firm.name || 'Firma').replace(/[^a-zA-Z0-9_-]/g, '_');
                const filename = `${safeName}_Cari_Ekstre.pdf`;
                const caption = `📄 <b>${escapeTelegramHtml(firm.name)}</b>\nCari Hesap Ekstresi (${new Date().toLocaleDateString('tr-TR')})`;
                await sendTelegramDocument(token, chatId, pdfBuffer, filename, caption);
            } catch (pdfErr) {
                console.error('[Telegram Bot] PDF oluşturma/gönderme hatası:', pdfErr);
                await sendTelegramMessage(token, chatId, '⚠️ PDF ekstresi oluşturulurken bir hata meydana geldi.');
            }
            return;
        }

        if (data === 'new_search') {
            await answerTelegramCallbackQuery(token, callbackId);
            await sendTelegramMessage(token, chatId, '🔍 Lütfen aramak istediğiniz firmanın adını yazıp gönderin:');
            return;
        }
    }
}

// Telegram Polling Döngüsü
async function runTelegramPollLoop(token) {
    if (isTelegramPolling) return;
    isTelegramPolling = true;
    telegramPollingAbort = new AbortController();
    let offset = 0;
    console.log('[Telegram Bot] Servis başlatıldı, gelen mesajlar dinleniyor...');

    while (isTelegramPolling) {
        try {
            const url = `https://api.telegram.org/bot${token}/getUpdates?offset=${offset}&timeout=20`;
            const resp = await fetch(url, { signal: telegramPollingAbort.signal });
            if (!resp.ok) {
                const errData = await resp.json().catch(() => ({}));
                console.warn('[Telegram Bot] getUpdates hatası:', resp.status, errData);
                if (resp.status === 401 || resp.status === 404) {
                    console.error('[Telegram Bot] Geçersiz bot tokenı, servis durduruluyor.');
                    isTelegramPolling = false;
                    break;
                }
                await new Promise(r => setTimeout(r, 4000));
                continue;
            }

            const data = await resp.json();
            if (data.ok && Array.isArray(data.result)) {
                for (const update of data.result) {
                    offset = update.update_id + 1;
                    handleTelegramUpdate(token, update).catch(e => {
                        console.error('[Telegram Bot] Güncelleme hatası:', e);
                    });
                }
            }
        } catch (err) {
            if (telegramPollingAbort?.signal?.aborted) {
                console.log('[Telegram Bot] Polling güvenle sonlandırıldı.');
                break;
            }
            await new Promise(r => setTimeout(r, 3000));
        }
    }
    isTelegramPolling = false;
}

function stopTelegramBot() {
    isTelegramPolling = false;
    if (telegramPollingAbort) {
        try { telegramPollingAbort.abort(); } catch (_) {}
        telegramPollingAbort = null;
    }
    console.log('[Telegram Bot] Servis durduruldu.');
}

// --- TELEGRAM BOT YÖNETİM ENDPOİNTLERİ ---

// 1. Ayarları ve Yetkili Listesini Getir (Yalnızca Admin)
app.get('/api/telegram/config', authenticateToken, requireAdmin, async (req, res) => {
    try {
        if (!db) return res.status(500).json({ error: 'Veritabanı hazır değil.' });
        const config = await db.get("SELECT * FROM telegram_config WHERE id = 1");
        const users = await db.all("SELECT * FROM telegram_allowed_users ORDER BY id DESC");

        let maskedToken = '';
        if (config && config.bot_token) {
            const t = config.bot_token;
            if (t.length > 10) {
                maskedToken = t.slice(0, 6) + '...' + t.slice(-4);
            } else {
                maskedToken = '******';
            }
        }

        res.json({
            isConfigured: !!(config && config.bot_token),
            isActive: config ? !!config.is_active : false,
            botUsername: config ? (config.bot_username || '') : '',
            maskedToken,
            isPollingRunning: isTelegramPolling,
            allowedUsers: users || []
        });
    } catch (e) {
        console.error('Telegram config hatası:', e);
        res.status(500).json({ error: 'Telegram ayarları okunamadı.' });
    }
});

// 2. Token & Aktiflik Ayarını Kaydet (Başlat / Durdur)
app.post('/api/telegram/config', authenticateToken, requireAdmin, async (req, res) => {
    try {
        if (!db) return res.status(500).json({ error: 'Veritabanı hazır değil.' });
        const { token, isActive } = req.body;
        let current = await db.get("SELECT * FROM telegram_config WHERE id = 1");

        let finalToken = current?.bot_token || '';
        if (token && !token.includes('...')) {
            finalToken = token.trim();
        }

        let botUsername = current?.bot_username || '';
        if (finalToken) {
            const testRes = await fetch(`https://api.telegram.org/bot${finalToken}/getMe`);
            const testData = await testRes.json();
            if (testData.ok && testData.result) {
                botUsername = testData.result.username || '';
            } else if (isActive) {
                return res.status(400).json({ error: 'Telegram Bot Token geçersiz! Lütfen @BotFather tarafından verilen tokenı kontrol edin.' });
            }
        } else if (isActive) {
            return res.status(400).json({ error: 'Botu başlatmak için lütfen önce geçerli bir Telegram Bot Token giriniz.' });
        }

        const activeInt = isActive ? 1 : 0;
        const now = new Date().toISOString();

        if (current) {
            await db.run(
                "UPDATE telegram_config SET bot_token = ?, is_active = ?, bot_username = ?, updated_at = ? WHERE id = 1",
                [finalToken, activeInt, botUsername, now]
            );
        } else {
            await db.run(
                "INSERT INTO telegram_config (id, bot_token, is_active, bot_username, updated_at) VALUES (1, ?, ?, ?, ?)",
                [finalToken, activeInt, botUsername, now]
            );
        }

        // Bot servisini yeniden başlat veya durdur
        if (activeInt === 1 && finalToken) {
            stopTelegramBot();
            runTelegramPollLoop(finalToken).catch(err => console.error('[Telegram Bot] Başlatma hatası:', err));
        } else {
            stopTelegramBot();
        }

        await logAuditEvent(req, 'TELEGRAM_CONFIG_UPDATED', { isActive, botUsername }, 'SUCCESS');

        res.json({
            success: true,
            isActive: activeInt === 1,
            botUsername,
            isPollingRunning: isTelegramPolling,
            message: activeInt === 1 ? 'Telegram Bot başarıyla başlatıldı ve dinlemeye geçti!' : 'Telegram Bot durduruldu.'
        });
    } catch (e) {
        console.error('Telegram ayar kaydetme hatası:', e);
        res.status(500).json({ error: 'Ayarlar kaydedilemedi: ' + e.message });
    }
});

// 3. Bot Token Bağlantısını Test Et
app.post('/api/telegram/test', authenticateToken, requireAdmin, async (req, res) => {
    try {
        let { token } = req.body;
        if (!token || token.includes('...')) {
            const current = await db.get("SELECT bot_token FROM telegram_config WHERE id = 1");
            token = current?.bot_token;
        }
        if (!token) {
            return res.status(400).json({ error: 'Test edilecek bot token girilmedi.' });
        }

        const resp = await fetch(`https://api.telegram.org/bot${token.trim()}/getMe`);
        const data = await resp.json();
        if (data.ok && data.result) {
            res.json({
                success: true,
                bot: {
                    id: data.result.id,
                    username: data.result.username,
                    first_name: data.result.first_name
                }
            });
        } else {
            res.status(400).json({
                success: false,
                error: data.description || 'Geçersiz Bot Token'
            });
        }
    } catch (e) {
        res.status(500).json({ success: false, error: 'Telegram API bağlantı hatası: ' + e.message });
    }
});

// 4. Yeni Yetkili Telegram Kullanıcısı Ekle
app.post('/api/telegram/users', authenticateToken, requireAdmin, async (req, res) => {
    try {
        if (!db) return res.status(500).json({ error: 'Veritabanı hazır değil.' });
        const { telegramId, name } = req.body;
        if (!telegramId || !name) {
            return res.status(400).json({ error: 'Telegram ID ve Yetkili Adı zorunludur.' });
        }

        const cleanId = String(telegramId).trim();
        const cleanName = String(name).trim();

        const existing = await db.get("SELECT id FROM telegram_allowed_users WHERE telegram_id = ?", [cleanId]);
        if (existing) {
            return res.status(400).json({ error: 'Bu Telegram ID zaten sistemde kayıtlı.' });
        }

        const now = new Date().toISOString();
        const result = await db.run(
            "INSERT INTO telegram_allowed_users (telegram_id, name, created_at) VALUES (?, ?, ?)",
            [cleanId, cleanName, now]
        );

        await logAuditEvent(req, 'TELEGRAM_USER_ADDED', { telegramId: cleanId, name: cleanName }, 'SUCCESS');

        res.json({
            success: true,
            user: {
                id: result.lastID,
                telegram_id: cleanId,
                name: cleanName,
                created_at: now
            }
        });
    } catch (e) {
        res.status(500).json({ error: 'Yetkili eklenemedi: ' + e.message });
    }
});

// 5. Yetkili Kullanıcıyı Sil
app.delete('/api/telegram/users/:id', authenticateToken, requireAdmin, async (req, res) => {
    try {
        if (!db) return res.status(500).json({ error: 'Veritabanı hazır değil.' });
        const { id } = req.params;
        const user = await db.get("SELECT * FROM telegram_allowed_users WHERE id = ?", [id]);
        if (!user) {
            return res.status(404).json({ error: 'Yetkili kullanıcı bulunamadı.' });
        }

        await db.run("DELETE FROM telegram_allowed_users WHERE id = ?", [id]);
        await logAuditEvent(req, 'TELEGRAM_USER_REMOVED', { telegramId: user.telegram_id, name: user.name }, 'SUCCESS');

        res.json({ success: true, message: 'Yetkili başarıyla silindi.' });
    } catch (e) {
        res.status(500).json({ error: 'Yetkili silinemedi: ' + e.message });
    }
});

// =========================================================================
// WHATSAPP (BAILEYS) VE DİNAMİK CARİ MUTABAKAT SERVİSİ
// =========================================================================

let waSocket = null;
let waQrCode = null;
let isWaConnected = false;
let waUserPhone = null;
let isWaInitializing = false;
let isExplicitlyClosingWa = false;
let waReconnectTimer = null;
let waUnauthTimeoutCount = 0;
let wa405RetryCount = 0;
let waCachedVersion = null;
let waCachedVersionAt = 0;

const waAuthDir = process.env.WA_AUTH_DIR
    ? path.resolve(process.env.WA_AUTH_DIR)
    : path.join(dbDir, 'whatsapp_auth');
if (!fs.existsSync(waAuthDir)) fs.mkdirSync(waAuthDir, { recursive: true });

// Güncelleme / yeniden başlatma sırasında soketi logout etmeden temiz kapat (oturum korunur)
function gracefulCloseWhatsApp() {
    clearWaReconnectTimer();
    isExplicitlyClosingWa = true;
    if (waSocket) {
        try {
            waSocket.ev.removeAllListeners('connection.update');
            waSocket.ev.removeAllListeners('creds.update');
            waSocket.ev.removeAllListeners('messages.upsert');
            waSocket.end(undefined);
        } catch (_) {}
        waSocket = null;
    }
}
process.on('SIGINT', () => { gracefulCloseWhatsApp(); process.exit(0); });
process.on('SIGTERM', () => { gracefulCloseWhatsApp(); process.exit(0); });

function clearWaReconnectTimer() {
    if (waReconnectTimer) {
        clearTimeout(waReconnectTimer);
        waReconnectTimer = null;
    }
}

function scheduleWaReconnect(delayMs = 5000) {
    clearWaReconnectTimer();
    waReconnectTimer = setTimeout(() => {
        waReconnectTimer = null;
        initWhatsApp().catch(err => console.error('[WhatsApp] Yeniden bağlanma hatası:', err));
    }, delayMs);
}

// Tarih / Dönem Metin Formatlayıcı (örn: 2026-10-31 -> 31.10.2026)
function formatPeriodDisplay(period) {
    if (!period) return '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(period)) {
        const [y, m, d] = period.split('-');
        return `${d}.${m}.${y}`;
    }
    return period;
}

// JID'den (LID veya s.whatsapp.net) gerçek telefon numarasını çözümle
function resolvePhoneFromJid(jid) {
    if (!jid) return null;
    const pure = jid.split('@')[0].split(':')[0];
    if (jid.endsWith('@s.whatsapp.net')) {
        return pure.replace(/[^0-9]/g, '');
    }
    if (jid.endsWith('@lid')) {
        try {
            const lidFile = path.join(waAuthDir, `lid-mapping-${pure}_reverse.json`);
            if (fs.existsSync(lidFile)) {
                const phoneVal = JSON.parse(fs.readFileSync(lidFile, 'utf8'));
                if (phoneVal) return String(phoneVal).replace(/[^0-9]/g, '');
            }
        } catch (_) {}
    }
    return pure.replace(/[^0-9]/g, '');
}

// WhatsApp mesaj gövdesini (metin, alıntı, ephemeral, medya başlığı vb.) eksiksiz çıkar
function extractMessageText(msg) {
    if (!msg || !msg.message) return '';
    const m = msg.message;
    const inner = m.ephemeralMessage?.message || 
                  m.viewOnceMessage?.message || 
                  m.viewOnceMessageV2?.message || 
                  m.documentWithCaptionMessage?.message ||
                  m;

    return (
        inner.conversation ||
        inner.extendedTextMessage?.text ||
        inner.imageMessage?.caption ||
        inner.videoMessage?.caption ||
        inner.documentMessage?.caption ||
        inner.buttonsResponseMessage?.selectedButtonId ||
        inner.templateButtonReplyMessage?.selectedId ||
        inner.listResponseMessage?.singleSelectReply?.selectedRowId ||
        ''
    ).trim();
}

function isApprovalText(text) {
    if (!text) return false;
    const lower = text.toLowerCase().trim();
    if (lower === '1' || lower === '1.' || lower.startsWith('1 ') || lower.startsWith('1-')) return true;
    if (text.includes('1️⃣') || text.includes('👍') || text.includes('✅')) return true;
    if (lower.includes('mutabık') || lower.includes('mutabik')) return true;
    if (lower.includes('onay') || lower === 'evet' || lower.includes('fark yok')) return true;
    if (lower.includes('doğrudur') || lower.includes('dogrudur') || lower.includes('dogru') || lower.includes('doğru')) return true;
    return false;
}

function isDisputeText(text) {
    if (!text) return false;
    const lower = text.toLowerCase().trim();
    if (lower === '2' || lower === '2.' || lower.startsWith('2 ') || lower.startsWith('2-')) return true;
    if (text.includes('2️⃣') || text.includes('❌') || text.includes('⚠️')) return true;
    if (lower.includes('fark var') || lower.includes('farkvar')) return true;
    if (lower.includes('itiraz') || lower.includes('uyuşmuyor') || lower.includes('uyusmuyor')) return true;
    if (lower.includes('mutabık değil') || lower.includes('mutabik degil')) return true;
    if (lower === 'hayır' || lower === 'hayir') return true;
    return false;
}

async function initWhatsApp() {
    if (isWaInitializing) return;
    clearWaReconnectTimer();
    isWaInitializing = true;
    try {
        const {
            default: makeWASocket,
            useMultiFileAuthState,
            DisconnectReason,
            fetchLatestBaileysVersion,
            fetchLatestWaWebVersion
        } = require('@whiskeysockets/baileys');
        const pino = require('pino');

        // ÖNEMLİ NOT (405 HATASI ÖNLEMİ):
        // Baileys içindeki gömülü WA Web protokol sürümü zamanla eskidiği için
        // WhatsApp sunucuları el sıkışmayı HTTP 405 ile reddedip QR üretmez.
        // Bu yüzden makeWASocket çağrısında her zaman güncel `version` verilmelidir.
        let waVersion = waCachedVersion;
        const VERSION_TTL_MS = 6 * 60 * 60 * 1000; // 6 saat
        if (!waVersion || (Date.now() - waCachedVersionAt) > VERSION_TTL_MS) {
            try {
                const latest = await fetchLatestBaileysVersion();
                if (latest && Array.isArray(latest.version) && latest.version.length === 3) {
                    waVersion = latest.version;
                    waCachedVersion = waVersion;
                    waCachedVersionAt = Date.now();
                    console.log(`[WhatsApp] Güncel protokol sürümü alındı (Baileys): v${waVersion.join('.')}`);
                }
            } catch (verErr) {
                console.warn('[WhatsApp] fetchLatestBaileysVersion başarısız, WA Web yedeği deneniyor:', verErr.message);
            }

            if (!waVersion && typeof fetchLatestWaWebVersion === 'function') {
                try {
                    const webLatest = await fetchLatestWaWebVersion({});
                    if (webLatest && Array.isArray(webLatest.version) && webLatest.version.length === 3) {
                        waVersion = webLatest.version;
                        waCachedVersion = waVersion;
                        waCachedVersionAt = Date.now();
                        console.log(`[WhatsApp] Güncel protokol sürümü alındı (WA Web): v${waVersion.join('.')}`);
                    }
                } catch (webErr) {
                    console.warn('[WhatsApp] fetchLatestWaWebVersion başarısız:', webErr.message);
                }
            }
        }

        // Kilitli dosya durumunda oturumu SİLMEDEN güvenli bekleme ve yeniden deneme
        let authState;
        try {
            authState = await useMultiFileAuthState(waAuthDir);
        } catch (authErr) {
            console.error('[WhatsApp] Auth dosyaları okunamadı (silinmeyecek, 5sn sonra tekrar denenecek):', authErr.message);
            scheduleWaReconnect(5000);
            return;
        }

        const { state, saveCreds } = authState;

        // Eski soketi temizle
        if (waSocket) {
            try {
                waSocket.ev.removeAllListeners('connection.update');
                waSocket.ev.removeAllListeners('creds.update');
                waSocket.ev.removeAllListeners('messages.upsert');
                waSocket.end(undefined);
            } catch (_) {}
            waSocket = null;
        }

        const socketConfig = {
            auth: state,
            printQRInTerminal: false,
            logger: pino({ level: 'silent' }),
            browser: ['OSGB ProFinans', 'Chrome', '1.0.0'],
            connectTimeoutMs: 60000,
            defaultQueryTimeoutMs: 60000,
            keepAliveIntervalMs: 25000,
            retryRequestDelayMs: 250
        };
        if (waVersion) {
            socketConfig.version = waVersion;
        }

        waSocket = makeWASocket(socketConfig);

        waSocket.ev.on('creds.update', saveCreds);

        waSocket.ev.on('connection.update', (update) => {
            const { connection, lastDisconnect, qr } = update;
            if (qr) {
                wa405RetryCount = 0;
                waQrCode = qr;
                isWaConnected = false;
                io.emit('wa_status', { isConnected: false, qrCode: qr, phoneNumber: null });
            }
            if (connection === 'close') {
                isWaConnected = false;
                if (isExplicitlyClosingWa) {
                    console.log('[WhatsApp] Bağlantı kontrollü sonlandırıldı, otomatik yeniden bağlanılmayacak.');
                    return;
                }

                const statusCode = lastDisconnect?.error?.output?.statusCode;
                // YALNIZCA kullanıcı telefondan gerçekten çıkış yaptığında (401 loggedOut) oturumu sıfırla.
                // Güncelleme / restart sırasında oluşabilen 500 (badSession) veya 440 (connectionReplaced) durumlarında oturumu SİLME, yeniden bağlan!
                const isExplicitLogout = statusCode === DisconnectReason.loggedOut;
                const shouldReconnect = !isExplicitLogout;
                console.log('[WhatsApp] Bağlantı kapandı, kod:', statusCode, 'Yeniden bağlanma:', shouldReconnect);

                if (shouldReconnect) {
                    // 405 (Protokol sürümü reddedildi): Önbellekteki sürümü sıfırla, bir sonraki denemede taze sürüm çek
                    if (statusCode === 405) {
                        waCachedVersion = null;
                        waCachedVersionAt = 0;
                        wa405RetryCount++;
                        const backoffMs = Math.min(60000, 5000 * wa405RetryCount);
                        console.warn(`[WhatsApp] 405 hatası alındı (deneme ${wa405RetryCount}). Protokol sürümü yenilenerek ${backoffMs / 1000}sn sonra tekrar denenecek.`);
                        scheduleWaReconnect(backoffMs);
                        return;
                    }

                    const hasActiveSession = fs.existsSync(path.join(waAuthDir, 'creds.json'));
                    if (!hasActiveSession && statusCode === 408) {
                        waUnauthTimeoutCount++;
                        if (waUnauthTimeoutCount >= 3) {
                            console.log('[WhatsApp] QR okutma zaman aşımına uğradı (3 deneme tamamlandı). Beklemeye geçildi. Kullanıcı arayüzden QR yenilediğinde başlatılacaktır.');
                            clearWaReconnectTimer();
                            waQrCode = null;
                            io.emit('wa_status', { isConnected: false, qrCode: null, phoneNumber: null });
                            return;
                        }
                        console.log(`[WhatsApp] QR zaman aşımı (${waUnauthTimeoutCount}/3). 15 saniye sonra tekrar denenecek.`);
                        scheduleWaReconnect(15000);
                        return;
                    }

                    // 440 (connectionReplaced) veya 500 (badSession) geçici çakışmalarda biraz daha sakin (8sn) bekle
                    const delay = statusCode === DisconnectReason.restartRequired
                        ? 1000
                        : (statusCode === 440 || statusCode === DisconnectReason.badSession ? 8000 : 5000);
                    scheduleWaReconnect(delay);
                } else {
                    console.log('[WhatsApp] Telefondan çıkış yapıldı (401). Oturum dosyaları temizleniyor.');
                    waQrCode = null;
                    waUserPhone = null;
                    waUnauthTimeoutCount = 0;
                    wa405RetryCount = 0;
                    try { fs.rmSync(waAuthDir, { recursive: true, force: true }); } catch (_) {}
                    fs.mkdirSync(waAuthDir, { recursive: true });
                    io.emit('wa_status', { isConnected: false, qrCode: null, phoneNumber: null });
                }
            } else if (connection === 'open') {
                clearWaReconnectTimer();
                waUnauthTimeoutCount = 0;
                wa405RetryCount = 0;
                isWaConnected = true;
                waQrCode = null;
                waUserPhone = waSocket.user?.id ? waSocket.user.id.split(':')[0] : null;
                console.log(`[WhatsApp] Başarıyla bağlandı! Numara: ${waUserPhone}`);
                io.emit('wa_status', { isConnected: true, qrCode: null, phoneNumber: waUserPhone });
            }
        });

        // Gelen WhatsApp Mesajlarını Dinle (SADECE Fatura Sisteminden Giden Mesajların Yanıtları ve Kayıtlı Cariler)
        waSocket.ev.on('messages.upsert', async (chatUpdate) => {
            try {
                if (!db) return;
                const msgs = chatUpdate.messages || [];

                for (const msg of msgs) {
                    if (!msg || msg.key.fromMe) continue;
                    const remoteJid = msg.key.remoteJid;
                    if (!remoteJid || remoteJid.endsWith('@g.us') || remoteJid === 'status@broadcast') continue;

                    const text = extractMessageText(msg);
                    if (!text) continue;

                    const resolvedPhone = resolvePhoneFromJid(remoteJid);
                    const cleanPhone = String(resolvedPhone || '').replace(/[^0-9]/g, '');
                    const last10 = cleanPhone.slice(-10);

                    if (last10.length < 7) continue;

                    console.log(`[WhatsApp Gelen Mesaj] JID: ${remoteJid} | Çözülen Numara: ${resolvedPhone} (${last10}) | Metin: "${text}"`);

                    // 1. BU MESAJ FATURA SİSTEMİ İLE İLİŞKİLİ Mİ? (SADECE FATURA SİSTEMİNDEN GİDENLERİN YANITLARI)
                    // A) Fatura sisteminden bu numaraya daha önce giden bir mesaj var mı?
                    let previousFaturaMsg = await db.get(
                        `SELECT firm_id, firm_name FROM whatsapp_messages 
                         WHERE direction = 'OUTGOING' AND system = 'fatura' AND clean_phone LIKE ? 
                         ORDER BY timestamp DESC LIMIT 1`,
                        [`%${last10}`]
                    );

                    // B) Reconciliations (Mutabakat) tablosunda bu numara var mı?
                    let rec = await db.get(
                        `SELECT * FROM reconciliations 
                         WHERE phone LIKE ? 
                         ORDER BY 
                            (CASE 
                                WHEN status = 'DISPUTED' AND (response_note IS NULL OR response_note = '') THEN 0 
                                WHEN status = 'SENT' THEN 1 
                                WHEN status = 'DISPUTED' THEN 2 
                                WHEN status = 'PENDING_SEND' THEN 3 
                                ELSE 4 
                            END), 
                            updated_at DESC, id DESC 
                         LIMIT 1`,
                        [`%${last10}%`]
                    );

                    // C) Firmalar tablosunda bu numara var mı?
                    let matchedFirm = null;
                    if (previousFaturaMsg && previousFaturaMsg.firm_id) {
                        matchedFirm = await getFirmById(previousFaturaMsg.firm_id);
                    }
                    if (!matchedFirm && rec && rec.firm_id) {
                        matchedFirm = await getFirmById(rec.firm_id);
                    }
                    if (!matchedFirm) {
                        const firmRows = await db.all("SELECT id, data FROM firms");
                        for (const row of firmRows) {
                            try {
                                const firmData = JSON.parse(row.data);
                                const pList = [firmData.phone, firmData.authorizedPhone, firmData.accountingPhone, firmData.companyPhone]
                                    .filter(Boolean)
                                    .map(p => String(p).replace(/[^0-9]/g, ''));
                                if (pList.some(p => p.endsWith(last10) || last10.endsWith(p.slice(-10)))) {
                                    matchedFirm = { id: row.id, ...firmData };
                                    break;
                                }
                            } catch (_) {}
                        }
                    }

                    // FİLTRE KONTROLÜ: Eğer Fatura Sistemi tarafından bu numaraya daha önce mesaj atılmamışsa,
                    // aktif bir mutabakatı yoksa ve kayıtlı bir cari firma değilse (yani kişisel chat veya tetkik hastası ise):
                    const isFaturaRelated = Boolean(previousFaturaMsg || rec || matchedFirm);
                    if (!isFaturaRelated) {
                        console.log(`[WhatsApp Filtre] Numara (${resolvedPhone}) Fatura Sistemi ile ilişkili değil. Gelen kutusuna kaydedilmedi.`);
                        continue;
                    }

                    const firmId = matchedFirm?.id || previousFaturaMsg?.firm_id || rec?.firm_id || null;
                    const firmName = matchedFirm?.name || previousFaturaMsg?.firm_name || (rec ? (await getFirmById(rec.firm_id))?.name : null) || 'Kayıtlı Müşteri';

                    // Gelen mesajı whatsapp_messages tablosuna kaydet
                    const incomingId = `in_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
                    const timestamp = new Date().toISOString();
                    await db.run(
                        `INSERT INTO whatsapp_messages (
                            id, firm_id, firm_name, phone, clean_phone, direction, message_type, content, media_url, media_name, system, timestamp, is_read, metadata
                        ) VALUES (?, ?, ?, ?, ?, 'INCOMING', 'TEXT', ?, NULL, NULL, 'fatura', ?, 0, ?)`,
                        [incomingId, firmId, firmName, resolvedPhone, cleanPhone, text, timestamp, JSON.stringify({ remoteJid })]
                    );

                    // Socket ile ön yüze anlık bildirim fırlat
                    const unreadCountRow = await db.get("SELECT COUNT(*) as count FROM whatsapp_messages WHERE direction = 'INCOMING' AND is_read = 0 AND system = 'fatura'");
                    const unreadCount = unreadCountRow?.count || 1;

                    io.emit('new_wa_reply', {
                        id: incomingId,
                        firm_id: firmId,
                        firm_name: firmName,
                        phone: resolvedPhone,
                        clean_phone: cleanPhone,
                        direction: 'INCOMING',
                        message_type: 'TEXT',
                        content: text,
                        timestamp,
                        is_read: 0,
                        system: 'fatura'
                    });
                    io.emit('wa_unread_count', { count: unreadCount });

                    console.log(`[WhatsApp Gelen Kutusu] ${firmName} (${resolvedPhone}) yanıtı kaydedildi: "${text}" (Okunmamış: ${unreadCount})`);

                    // Cari Mutabakat otomatik geri cevap verme sistemi kullanıcı isteğiyle devre dışı bırakıldı.
                    // Gelen mesajlar yalnızca Gelen Kutusu'na kaydedilir ve ön yüze bildirilir.
                    continue;
                }
            } catch (e) {
                console.error('[WhatsApp Gelen Mesaj] Mesaj işleme hatası:', e);
            }
        });
    } catch (e) {
        console.error('[WhatsApp] Başlatma hatası:', e);
        isWaConnected = false;
    } finally {
        isWaInitializing = false;
    }
}

function formatPhoneForWhatsApp(phone) {
    if (!phone) return null;
    let clean = String(phone).replace(/[^0-9]/g, '');
    if (clean.startsWith('0')) clean = '9' + clean;
    else if (!clean.startsWith('90') && clean.length === 10) clean = '90' + clean;
    if (clean.length === 12 && clean.startsWith('90')) return clean;
    return clean.length >= 10 ? clean : null;
}

// Giden WhatsApp Mesajını Veritabanına Kaydetme ve Ön Yüze Bildirme
async function logOutgoingWhatsAppMessage({ firmId, firmName, phone, messageType = 'TEXT', content, mediaUrl, mediaName, system = 'fatura', metadata = null }) {
    if (!db) return null;
    try {
        const cleanPhone = String(phone || '').replace(/[^0-9]/g, '');
        if (cleanPhone.length < 7) return null;
        const last10 = cleanPhone.slice(-10);

        let finalFirmId = firmId || null;
        let finalFirmName = firmName || null;

        if (!finalFirmName) {
            const firmRows = await db.all("SELECT id, data FROM firms");
            for (const row of firmRows) {
                try {
                    const firmData = JSON.parse(row.data);
                    const pList = [firmData.phone, firmData.authorizedPhone, firmData.accountingPhone, firmData.companyPhone]
                        .filter(Boolean)
                        .map(p => String(p).replace(/[^0-9]/g, ''));
                    if (pList.some(p => p.endsWith(last10) || last10.endsWith(p.slice(-10)))) {
                        finalFirmId = row.id;
                        finalFirmName = firmData.name;
                        break;
                    }
                } catch (_) {}
            }
        }

        const msgId = `out_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
        const timestamp = new Date().toISOString();

        await db.run(
            `INSERT INTO whatsapp_messages (
                id, firm_id, firm_name, phone, clean_phone, direction, message_type, content, media_url, media_name, system, timestamp, is_read, metadata
            ) VALUES (?, ?, ?, ?, ?, 'OUTGOING', ?, ?, ?, ?, ?, ?, 1, ?)`,
            [
                msgId,
                finalFirmId,
                finalFirmName,
                phone,
                cleanPhone,
                messageType,
                content || '',
                mediaUrl || null,
                mediaName || null,
                system,
                timestamp,
                typeof metadata === 'object' ? JSON.stringify(metadata) : metadata
            ]
        );

        const row = {
            id: msgId,
            firm_id: finalFirmId,
            firm_name: finalFirmName,
            phone,
            clean_phone: cleanPhone,
            direction: 'OUTGOING',
            message_type: messageType,
            content: content || '',
            media_url: mediaUrl || null,
            media_name: mediaName || null,
            system,
            timestamp,
            is_read: 1,
            metadata
        };

        if (system === 'fatura') {
            io.emit('wa_message_sent', row);
        }

        return row;
    } catch (err) {
        console.error('[logOutgoingWhatsAppMessage] Hata:', err.message);
        return null;
    }
}

function getBaseUrl(req) {
    if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/$/, '');
    if (process.env.APP_URL) return process.env.APP_URL.replace(/\/$/, '');
    if (process.env.SERVER_URL) return process.env.SERVER_URL.replace(/\/$/, '');
    
    const rawProto = req?.headers?.['x-forwarded-proto'] || (req?.connection && req.connection.encrypted ? 'https' : 'http');
    const rawHost = req?.headers?.['x-forwarded-host'] || req?.get?.('host');

    if (rawHost) {
        // 1. Gerçek Domain Adı Kontrolü (Örn: fatura.cankayaosgb.com veya panel.osgb.com.tr)
        // Eğer localhost/127.0.0.1 değilse ve doğrudan IP formatında değilse (yani standart alan adı ise) doğrudan kullan!
        const hostWithoutPort = rawHost.split(':')[0];
        const isIp = /^(?:[0-9]{1,3}\.){3}[0-9]{1,3}$/.test(hostWithoutPort);
        const isLocal = hostWithoutPort === 'localhost' || hostWithoutPort === '127.0.0.1';

        if (!isIp && !isLocal) {
            // Gerçek bir alan adı (domain)! Asla nip.io veya port ekleme/değiştirme yapma
            return `${rawProto}://${rawHost}`;
        }

        // 2. Eğer yerel ağ IP'si veya localhost ise ve daha önce bilinen genel bir alan adı varsa onu kullan
        if (lastKnownPublicBaseUrl) {
            return lastKnownPublicBaseUrl;
        }

        // 3. Doğrudan IP veya localhost için WhatsApp'ta tıklanabilir olması adına nip.io kullan
        let host = rawHost;
        if (isLocal) {
            const lanIp = ip.address();
            host = `${lanIp}.nip.io:${PORT}`;
        } else if (isIp) {
            const hostParts = rawHost.split(':');
            const portSuffix = hostParts[1] ? `:${hostParts[1]}` : '';
            host = `${hostParts[0]}.nip.io${portSuffix}`;
        }
        return `${rawProto}://${host}`;
    }

    // req yoksa (otopilot veya arka plan cron görevleri)
    if (lastKnownPublicBaseUrl) {
        return lastKnownPublicBaseUrl;
    }
    return `http://${ip.address()}.nip.io:${PORT}`;
}


// 4 Çeyrek Dönem Mutabakat Takvimi ve Hafta Sonu Dengeleme Motoru
function getQuarterSchedules(year = new Date().getFullYear(), customSchedules = null) {
    const quarters = [
        {
            quarterKey: 'Q1',
            quarterName: '1. Çeyrek (31 Mart Kapanışı)',
            cutoffDate: `${year}-03-31`,
            followupMonth: 4,
            followupMonthName: 'Nisan',
            stages: [
                {
                    stage: 'INITIAL',
                    name: 'İlk Gönderim',
                    targetDate: `${year}-04-08`,
                    targetDesc: '8 Nisan',
                    ruleDesc: '7 günlük e-Fatura/e-Arşiv ve muhasebe payı sonrası ilk tebliğ',
                    timeSlot: '09:30 - 10:00'
                },
                {
                    stage: 'REMINDER_1',
                    name: '1. Hatırlatma',
                    targetDate: `${year}-04-17`,
                    targetDesc: '17 Nisan',
                    ruleDesc: 'İlk gönderimden ~9 gün sonra kurumsal nazik eşleştirme takibi',
                    timeSlot: '09:30 - 10:00'
                },
                {
                    stage: 'REMINDER_2',
                    name: '2. Hatırlatma + Telefon',
                    targetDate: `${year}-04-24`,
                    targetDesc: '24 Nisan',
                    ruleDesc: '23 Nisan tatili sonrası, KDV beyannamesi öncesi netleştirme',
                    timeSlot: '09:30 - 10:00'
                },
                {
                    stage: 'FINAL_NOTICE',
                    name: 'Son Uyarı (TTK 94)',
                    targetDate: `${year}-04-28`,
                    targetDesc: '28 Nisan',
                    ruleDesc: 'Ay bitimine 2 gün kala, 1 aylık yasal itiraz süresi dolum uyarısı',
                    timeSlot: '09:30 - 10:00'
                }
            ]
        },
        {
            quarterKey: 'Q2',
            quarterName: '2. Çeyrek (30 Haziran Kapanışı)',
            cutoffDate: `${year}-06-30`,
            followupMonth: 7,
            followupMonthName: 'Temmuz',
            stages: [
                {
                    stage: 'INITIAL',
                    name: 'İlk Gönderim',
                    targetDate: `${year}-07-08`,
                    targetDesc: '8 Temmuz',
                    ruleDesc: '7 günlük e-Fatura/e-Arşiv ve muhasebe payı sonrası ilk tebliğ',
                    timeSlot: '09:30 - 10:00'
                },
                {
                    stage: 'REMINDER_1',
                    name: '1. Hatırlatma',
                    targetDate: `${year}-07-17`,
                    targetDesc: '17 Temmuz',
                    ruleDesc: '15 Temmuz Demokrasi Bayramı sonrası ilk iş günü takibi',
                    timeSlot: '09:30 - 10:00'
                },
                {
                    stage: 'REMINDER_2',
                    name: '2. Hatırlatma + Telefon',
                    targetDate: `${year}-07-24`,
                    targetDesc: '24 Temmuz',
                    ruleDesc: 'KDV beyannamesi öncesi muavin defter/ekstre çağrısı',
                    timeSlot: '09:30 - 10:00'
                },
                {
                    stage: 'FINAL_NOTICE',
                    name: 'Son Uyarı (TTK 94)',
                    targetDate: `${year}-07-29`,
                    targetDesc: '29 Temmuz',
                    ruleDesc: 'Ay bitimine 2 gün kala, 1 aylık yasal kesinleşme uyarısı',
                    timeSlot: '09:30 - 10:00'
                }
            ]
        },
        {
            quarterKey: 'Q3',
            quarterName: '3. Çeyrek (30 Eylül Kapanışı)',
            cutoffDate: `${year}-09-30`,
            followupMonth: 10,
            followupMonthName: 'Ekim',
            stages: [
                {
                    stage: 'INITIAL',
                    name: 'İlk Gönderim',
                    targetDate: `${year}-10-08`,
                    targetDesc: '8 Ekim',
                    ruleDesc: '7 günlük e-Fatura/e-Arşiv ve muhasebe payı sonrası ilk tebliğ',
                    timeSlot: '09:30 - 10:00'
                },
                {
                    stage: 'REMINDER_1',
                    name: '1. Hatırlatma',
                    targetDate: `${year}-10-17`,
                    targetDesc: '17 Ekim',
                    ruleDesc: 'İlk gönderimden ~9 gün sonra kurumsal eşleştirme takibi',
                    timeSlot: '09:30 - 10:00'
                },
                {
                    stage: 'REMINDER_2',
                    name: '2. Hatırlatma + Telefon',
                    targetDate: `${year}-10-24`,
                    targetDesc: '24 Ekim',
                    ruleDesc: '28-29 Ekim Cumhuriyet Bayramı tatilinden önce tamamlanmalı',
                    timeSlot: '09:30 - 10:00'
                },
                {
                    stage: 'FINAL_NOTICE',
                    name: 'Son Uyarı (TTK 94)',
                    targetDate: `${year}-10-30`,
                    targetDesc: '30 Ekim',
                    ruleDesc: 'Ay bitimine 2 gün kala, 1 aylık yasal itiraz süresi sonu',
                    timeSlot: '09:30 - 10:00'
                }
            ]
        },
        {
            quarterKey: 'Q4',
            quarterName: '4. Çeyrek (31 Aralık Yıl Sonu Kapanışı)',
            cutoffDate: `${year}-12-31`,
            followupMonth: 1,
            followupMonthName: 'Ocak',
            stages: [
                {
                    stage: 'INITIAL',
                    name: 'İlk Gönderim',
                    targetDate: `${year + 1}-01-10`,
                    targetDesc: '10 Ocak',
                    ruleDesc: 'Yıl sonu yoğunluğu nedeniyle 2 gün esnek ilk gönderim',
                    timeSlot: '09:30 - 10:00'
                },
                {
                    stage: 'REMINDER_1',
                    name: '1. Hatırlatma',
                    targetDate: `${year + 1}-01-19`,
                    targetDesc: '19 Ocak',
                    ruleDesc: 'Yıl sonu mutabakatı 1. takip',
                    timeSlot: '09:30 - 10:00'
                },
                {
                    stage: 'REMINDER_2',
                    name: '2. Hatırlatma + Telefon',
                    targetDate: `${year + 1}-01-25`,
                    targetDesc: '25 Ocak',
                    ruleDesc: 'KDV beyanı ve yıllık hesap kapatma öncesi telefonlu takip',
                    timeSlot: '09:30 - 10:00'
                },
                {
                    stage: 'FINAL_NOTICE',
                    name: 'Son Uyarı (TTK 94)',
                    targetDate: `${year + 1}-01-29`,
                    targetDesc: '29 Ocak',
                    ruleDesc: 'Yıl sonu hesaplarının kesinleşmesi için son yasal uyarı',
                    timeSlot: '09:30 - 10:00'
                }
            ]
        }
    ];

    const stageToCustomKey = {
        INITIAL: 'initial',
        REMINDER_1: 'reminder1',
        REMINDER_2: 'reminder2',
        FINAL_NOTICE: 'reminder3'
    };
    const isIsoDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '').trim());
    const fmtTrShort = (iso) => {
        const [y, m, d] = iso.split('-');
        return `${d}.${m}.${y}`;
    };

    // Özel tarih ayarlarını uygula veya varsayılan tarihlerde hafta sonu dengelemesi yap
    for (const q of quarters) {
        const qCustom = customSchedules && typeof customSchedules === 'object' ? customSchedules[q.quarterKey] : null;
        for (const st of q.stages) {
            const cKey = stageToCustomKey[st.stage];
            const hasCustomField = qCustom && cKey && Object.prototype.hasOwnProperty.call(qCustom, cKey);
            if (hasCustomField) {
                const rawVal = String(qCustom[cKey] || '').trim();
                if (!rawVal) {
                    st.targetDate = '';
                    st.adjustedDate = '';
                    st.targetDesc = 'Kapalı';
                    st.weekendNote = 'Bu hatırlatma tarihi boş bırakıldı (pasif).';
                    st.isCustom = true;
                    st.disabled = true;
                    continue;
                }
                if (isIsoDate(rawVal)) {
                    st.targetDate = rawVal;
                    st.adjustedDate = rawVal;
                    st.targetDesc = fmtTrShort(rawVal);
                    st.weekendNote = 'Özel tarih ayarı';
                    st.isCustom = true;
                    st.disabled = false;
                    continue;
                }
            }
            const d = new Date(st.targetDate + 'T10:00:00');
            const dayOfWeek = d.getDay();
            if (dayOfWeek === 6) {
                const adj = new Date(d);
                adj.setDate(d.getDate() - 1);
                st.adjustedDate = adj.toISOString().slice(0, 10);
                st.weekendNote = 'Cumartesiye denk geldiği için Cuma gününe çekildi.';
            } else if (dayOfWeek === 0) {
                const adj = new Date(d);
                adj.setDate(d.getDate() + 1);
                st.adjustedDate = adj.toISOString().slice(0, 10);
                st.weekendNote = 'Pazara denk geldiği için Pazartesi sabah 09:30-10:00 saatine planlandı.';
            } else {
                st.adjustedDate = st.targetDate;
                st.weekendNote = 'Hafta içi iş günü (09:30 - 10:00)';
            }
        }
    }
    return quarters;
}

// 1. Kural Doğrulayıcı: İlk Gönderim Dönem Sonu Gününde Yapılamaz (7 Günlük e-Fatura Payı)
function validateInitialSendDate(periodStr, sendDate = new Date()) {
    try {
        if (!periodStr) return { isTooEarly: false };
        const parts = periodStr.split('-');
        if (parts.length >= 2) {
            const year = parseInt(parts[0], 10);
            const month = parseInt(parts[1], 10);
            const day = parts[2] ? parseInt(parts[2], 10) : 30;

            let recommendedSendDate = null;
            if (month === 3) {
                recommendedSendDate = new Date(year, 3, 8); // 8 Nisan
            } else if (month === 6) {
                recommendedSendDate = new Date(year, 6, 8); // 8 Temmuz
            } else if (month === 9) {
                recommendedSendDate = new Date(year, 9, 8); // 8 Ekim
            } else if (month === 12) {
                recommendedSendDate = new Date(year + 1, 0, 10); // 10 Ocak
            } else {
                const cDate = new Date(year, month - 1, day);
                recommendedSendDate = new Date(cDate.getTime() + 7 * 24 * 60 * 60 * 1000);
            }

            const sendDateOnly = new Date(sendDate.getFullYear(), sendDate.getMonth(), sendDate.getDate());
            if (sendDateOnly < recommendedSendDate) {
                const recStr = recommendedSendDate.toISOString().slice(0, 10);
                const recDisplay = recommendedSendDate.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' });
                return {
                    isTooEarly: true,
                    recommendedDate: recStr,
                    warningMessage: `İlk Gönderim Kuralı: Geriye dönük 7 günlük e-Fatura/e-Arşiv kesim süresi ve evrakların muhasebeye işlenme payı nedeniyle, ilk mutabakat tebliğleri takip eden ayın 8'inden itibaren (${recDisplay}) yapılmalıdır.`
                };
            }
        }
    } catch (_) {}
    return { isTooEarly: false, recommendedDate: null, warningMessage: null };
}

function buildReconciliationCaption(firm, rec, approvalUrl, stage = 'INITIAL') {
    const balanceNum = Number(rec.balance) || 0;
    let bakiyeStr = "0.00 TL (HESABIMIZ DENKTİR)";
    if (balanceNum > 0) bakiyeStr = `${balanceNum.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL BORÇLU`;
    else if (balanceNum < 0) bakiyeStr = `${Math.abs(balanceNum).toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL ALACAKLI`;

    const displayPeriod = formatPeriodDisplay(rec.period);

    // Aşama 2: 1. Hatırlatma
    if (stage === 'REMINDER_1') {
        return (
            `🔔 *CARİ MUTABAKAT 1. HATIRLATMASI*\n` +
            `━━━━━━━━━━━━━━━━━━━━━\n` +
            `Sayın Yetkili (*${firm.name}*),\n\n` +
            `*${displayPeriod}* çeyrek dönem kapanışına istinaden tarafınıza iletilen resmi cari mutabakat mektubumuza henüz bir teyit veya bildirim kaydı ulaşmamıştır.\n\n` +
            `👉 *Sistem Cari Bakiyeniz:* *${bakiyeStr}*\n\n` +
            `Dönem muhasebe kayıtlarımızın kesinleştirilmesi ve karşılıklı cari hesap eşleştirmesi adına lütfen aşağıdaki güvenli bağlantıyı kullanarak mutabakatınızı teyit etmenizi rica ederiz:\n\n` +
            `🌐 *Resmi Onay Bağlantısı:*\n` +
            `${approvalUrl}\n\n` +
            `İşbirliğiniz için teşekkür eder, iyi çalışmalar dileriz.\n` +
            `*Finans & Muhasebe Yönetimi*`
        );
    }

    // Aşama 3: 2. Hatırlatma + Telefon / KDV Beyannamesi Öncesi
    if (stage === 'REMINDER_2') {
        return (
            `⚠️ *ÖNEMLİ: CARİ MUTABAKAT 2. HATIRLATMASI (KDV BEYAN ÖNCESİ)*\n` +
            `━━━━━━━━━━━━━━━━━━━━━\n` +
            `Sayın Yetkili (*${firm.name}*),\n\n` +
            `Yaklaşan KDV beyannamesi ve yasal dönem kapanış kayıtları öncesinde *${displayPeriod}* tarihli cari hesap mutabakatımızın ivedilikle netleştirilmesi gerekmektedir.\n\n` +
            `📊 *Kayıtlarımızdaki Cari Bakiye:* *${bakiyeStr}*\n\n` +
            `Hesaplarımız arasında herhangi bir fark veya eksik fatura/ödeme bulunması halinde, lütfen aşağıdaki bağlantı üzerinden *muavin defter / cari ekstrenizi yükleyerek* fark bildiriminde bulununuz veya muhasebe departmanımız ile ivedilikle iletişime geçiniz:\n\n` +
            `🌐 *Mutabakat & Ekstre Yükleme:*\n` +
            `${approvalUrl}\n\n` +
            `Saygılarımızla,\n` +
            `*Finans & Muhasebe Yönetimi*`
        );
    }

    // Aşama 4: Son Uyarı / TTK m. 94 Yasal Kesinleşme
    if (stage === 'FINAL_NOTICE') {
        return (
            `🚨 *[SON HATIRLATMA] YASAL CARİ HESAP MUTABAKATI*\n` +
            `━━━━━━━━━━━━━━━━━━━━━\n` +
            `Sayın Yetkili (*${firm.name}*),\n\n` +
            `6102 sayılı Türk Ticaret Kanunu'nun (TTK) 94. maddesi uyarınca, *${displayPeriod}* cari hesap mutabakatı için tanınan 1 aylık yasal itiraz süresi dolmak üzeredir.\n\n` +
            `📊 *Yasal Kayıtlarımızdaki Kesin Bakiye:* *${bakiyeStr}*\n\n` +
            `⚖️ *HUKUKİ BİLDİRİM (TTK MADDE 94):*\n` +
            `Ay sonu mesai bitimine kadar sistemimiz üzerinden itiraz veya karşı ekstre iletilmemesi halinde, şirketimiz yasal muhasebe kayıtlarındaki bakiye kanunen kesinleşmiş ve mutabık kalınmış sayılacaktır.\n\n` +
            `Yasal hak kaybına uğramamanız ve kayıtların kesinleşmesi adına lütfen aşağıdaki resmi bağlantı üzerinden işleminizi tamamlayınız:\n\n` +
            `🌐 *Resmi Onay & İtiraz Bağlantısı:*\n` +
            `${approvalUrl}\n\n` +
            `*Finans & Hukuk / Muhasebe Yönetimi*`
        );
    }

    // Varsayılan: Aşama 1 - İlk Gönderim (INITIAL)
    return (
        `Sayın Yetkili (*${firm.name}*),\n\n` +
        `6102 sayılı Türk Ticaret Kanunu'nun 94. maddesi ve 213 sayılı Vergi Usul Kanunu hükümleri uyarınca, *${displayPeriod}* çeyrek dönem kapanışı itibarıyla şirketimiz yasal muhasebe kayıtlarındaki cari hesap bakiyeniz:\n` +
        `👉 *${bakiyeStr}* olarak tespit edilmiştir.\n\n` +
        `Resmi mutabakat mektubunuz ve ayrıntılı hesap dökümünüz ekteki PDF belgesinde yer almaktadır.\n\n` +
        `━━━━━━━━━━━━━━━━━━━━━\n` +
        `⚖️ *RESMİ CARİ HESAP MUTABAKATI*\n` +
        `━━━━━━━━━━━━━━━━━━━━━\n` +
        `Dönem içi evrak, fatura ve ödeme kayıtlarımızın karşılıklı mutabakatı için lütfen hesap ekstreniz ile karşılaştırarak aşağıdaki güvenli bağlantı üzerinden onayınızı veya varsa fark bildiriminizi iletiniz:\n\n` +
        `🌐 *Resmi Onay Bağlantısı:*\n` +
        `${approvalUrl}\n\n` +
        `📌 *Yasal Bilgilendirme (TTK m. 94):* Tebliğ tarihinden itibaren yasal 1 aylık süre içerisinde itiraz edilmeyen cari hesap bakiyeleri yasal olarak kesinleşmiş sayılır.\n\n` +
        `Saygılarımızla,\n*Finans & Muhasebe Yönetimi*`
    );
}

// Resmi Mutabakat Mektubu PDF Üretici
function generateReconciliationPDF(firm, period, balance, totalBilled, totalPaid, transactions) {
    const doc = new jsPDF();
    const displayPeriod = formatPeriodDisplay(period);

    // Resmi Başlık
    doc.setFontSize(15);
    doc.setTextColor(30, 64, 175);
    doc.setFont("helvetica", "bold");
    doc.text("CARI HESAP MUTABAKAT MEKTUBU", 105, 17, { align: "center" });

    doc.setFontSize(7.8);
    doc.setTextColor(100, 116, 139);
    doc.setFont("helvetica", "normal");
    doc.text("6102 SAYILI TURK TICARET KANUNU (MD. 94) VE 213 SAYILI VERGI USUL KANUNU GEREGINCE", 105, 22.5, { align: "center" });

    doc.setDrawColor(203, 213, 225);
    doc.line(14, 26, 196, 26);

    let currentY = 33;

    // Sağ Üst: Tarih ve Dönem Bilgisi
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    doc.text(`Tarih: ${new Date().toLocaleDateString('tr-TR')}`, 196, currentY, { align: 'right' });
    doc.text(`Mutabakat Tarihi: ${replaceTR(displayPeriod || '-')}`, 196, currentY + 5, { align: 'right' });

    // Sol Üst: Sayın Yetkili ve Firma Adı
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9.5);
    doc.setTextColor(30, 41, 59);
    doc.text("Sayin Yetkili,", 14, currentY);

    currentY += 5;
    const firmName = replaceTR(firm.name || 'Firma');
    const firmNameLines = doc.splitTextToSize(firmName, 120);
    doc.text(firmNameLines, 14, currentY);

    currentY += (firmNameLines.length * 4.5);

    // VKN / TCKN Bilgisi (varsa)
    const taxNum = firm.taxNumber || firm.tax_no || firm.taxNo;
    if (taxNum) {
        doc.setFont("helvetica", "normal");
        doc.setFontSize(8);
        doc.setTextColor(100, 116, 139);
        doc.text(`VKN / TCKN: ${replaceTR(taxNum)}`, 14, currentY + 1);
        currentY += 5;
    } else {
        currentY += 3;
    }

    const balanceNum = Number(balance) || 0;
    let bakiyeMetni = "0.00 TL ile HESABIMIZ DENKTIR";
    if (balanceNum > 0) {
        bakiyeMetni = `${balanceNum.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL SIRKETIMIZE BORCLU`;
    } else if (balanceNum < 0) {
        bakiyeMetni = `${Math.abs(balanceNum).toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL SIRKETIMIZDEN ALACAKLI`;
    }

    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(51, 65, 85);

    const p1 = `6102 sayili Turk Ticaret Kanunu'nun (TTK) 94. maddesi ve 213 sayili Vergi Usul Kanunu (VUK) hukumleri geregince, sirketimiz nezdindeki yasal muhasebe kayitlarimiza gore ${replaceTR(displayPeriod || '')} tarihi itibariyla firmanizin cari hesap bakiyesi ${bakiyeMetni} olarak gorulmektedir.`;
    const linesP1 = doc.splitTextToSize(p1, 182);
    doc.text(linesP1, 14, currentY);
    currentY += (linesP1.length * 4.2) + 2.5;

    const p2 = `Kayitlarinizin tetkik edilerek mutabakat durumunuzun bildirilmesini rica ederiz. Soz konusu doneme ait ayrintili fatura ve tahsilat hareketleriniz asagidaki cetvelde ozetlenmistir:`;
    const linesP2 = doc.splitTextToSize(p2, 182);
    doc.text(linesP2, 14, currentY);
    currentY += (linesP2.length * 4.2) + 4;

    // Finansal Özet Kutusu
    const boxY = currentY;
    const boxHeight = 17;
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(203, 213, 225);
    doc.roundedRect(14, boxY, 182, boxHeight, 2, 2, 'FD');

    doc.setFontSize(8);
    doc.setFont("helvetica", "bold");
    doc.setTextColor(71, 85, 105);
    doc.text("Toplam Fatura (Borc):", 20, boxY + 6);
    doc.text("Toplam Odenen (Alacak):", 80, boxY + 6);
    doc.text("MUTABAKAT BAKIYESI:", 140, boxY + 6);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(30, 41, 59);
    doc.text(`${(totalBilled || 0).toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL`, 20, boxY + 12.5);
    doc.text(`${(totalPaid || 0).toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL`, 80, boxY + 12.5);

    doc.setFont("helvetica", "bold");
    if (balanceNum > 0) {
        doc.setTextColor(220, 38, 38);
        doc.text(`${balanceNum.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL (Borclu)`, 140, boxY + 12.5);
    } else if (balanceNum < 0) {
        doc.setTextColor(16, 185, 129);
        doc.text(`${Math.abs(balanceNum).toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL (Alacakli)`, 140, boxY + 12.5);
    } else {
        doc.setTextColor(71, 85, 105);
        doc.text("0.00 TL (Denk)", 140, boxY + 12.5);
    }

    doc.setTextColor(0, 0, 0);

    const reportTrans = (transactions || []).filter(t => {
        if (t.type === 'ÇEK' || t.type === 'CHEQUE') return t.chequeStatus === 'COLLECTED';
        return t.status === 'APPROVED' || !t.status;
    });
    reportTrans.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

    const monthNames = ['Ocak', 'Subat', 'Mart', 'Nisan', 'Mayis', 'Haziran', 'Temmuz', 'Agustos', 'Eylul', 'Ekim', 'Kasim', 'Aralik'];
    const rows = reportTrans.map(t => {
        const d = new Date(t.date);
        const dateStr = !isNaN(d.getTime()) ? d.toLocaleDateString('tr-TR') : t.date;
        const periodStr = t.month ? `${monthNames[t.month - 1] || t.month} ${t.year || ''}` : '-';
        return [
            replaceTR(periodStr),
            dateStr,
            replaceTR(t.description || '-'),
            t.debt > 0 ? `${Number(t.debt).toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL` : '-',
            t.credit > 0 ? `${Number(t.credit).toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL` : '-'
        ];
    });

    const startTableY = boxY + boxHeight + 6;

    doc.autoTable({
        startY: startTableY,
        head: [['Donem', 'Islem Tarihi', 'Aciklama', 'Borc (Fatura)', 'Alacak (Odeme)']],
        body: rows.length > 0 ? rows : [['-', '-', 'Bu donemde kayitli hareket bulunmamaktadir.', '-', '-']],
        styles: { 
            font: 'helvetica', 
            fontSize: 7.5, 
            cellPadding: 2.8,
            overflow: 'linebreak',
            lineColor: [226, 232, 240],
            lineWidth: 0.2
        },
        headStyles: { 
            fillColor: [30, 64, 175], 
            textColor: 255, 
            fontStyle: 'bold',
            halign: 'left'
        },
        alternateRowStyles: { fillColor: [248, 250, 252] },
        columnStyles: {
            0: { cellWidth: 26 },
            1: { cellWidth: 24 },
            2: { cellWidth: 'auto' },
            3: { cellWidth: 32, halign: 'right' },
            4: { cellWidth: 32, halign: 'right' }
        },
        theme: 'grid',
        margin: { top: 15, bottom: 26, left: 14, right: 14 },
        pageBreak: 'auto'
    });

    // YASAL BILDIRIM & HUKUKI ITIRAZ SERHI KUTUSU (TTK 94 & VUK)
    const finalY = doc.lastAutoTable?.finalY || 180;
    let noteY = finalY + 5;
    if (noteY > 250) {
        doc.addPage();
        noteY = 16;
    }

    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(203, 213, 225);
    doc.roundedRect(14, noteY, 182, 17, 1.5, 1.5, 'FD');

    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.5);
    doc.setTextColor(30, 41, 59);
    doc.text("YASAL ITIRAZ VE TEBLIG SERHI (6102 S. TTK MD. 94):", 18, noteY + 5);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(6.8);
    doc.setTextColor(100, 116, 139);
    const legalText = "Isbu cari hesap mutabakat mektubunun tebliginden itibaren 1 (bir) ay icerisinde Turk Ticaret Kanunu hukumlerine uygun sekilde yazili veya guvenli elektronik yollarla herhangi bir itiraz bildirilmemesi halinde, kayitlarimizdaki bakiye uzerinde mutabik kalindigi kabul edilir. Elektronik onay veya fark bildirimleri sistemimizce zaman damgasi ve IP bilgisiyle resmi tevsik edici kayit olarak saklanmaktadir.";
    const legalLines = doc.splitTextToSize(legalText, 174);
    doc.text(legalLines, 18, noteY + 9);

    // Sayfa Numarası & Alt Bilgi
    const pageCount = doc.internal.getNumberOfPages();
    for (let i = 1; i <= pageCount; i++) {
        doc.setPage(i);
        doc.setFontSize(7);
        doc.setFont("helvetica", "normal");
        doc.setTextColor(148, 163, 184);
        doc.text(
            `OSGB Finans & Muhasebe Yonetimi - Resmi Cari Mutabakat Mektubu - Sayfa ${i} / ${pageCount}`, 
            doc.internal.pageSize.width / 2, 
            doc.internal.pageSize.height - 6, 
            { align: 'center' }
        );
    }

    return Buffer.from(doc.output('arraybuffer'));
}

// WhatsApp Durum API
app.get('/api/whatsapp/status', authenticateToken, (req, res) => {
    res.json({
        isConnected: isWaConnected,
        qrCode: waQrCode,
        phoneNumber: waUserPhone
    });
});

// WhatsApp Bağlantısını Yeniden Başlat (QR Üret)
app.post('/api/whatsapp/restart', authenticateToken, requireAdmin, async (req, res) => {
    try {
        clearWaReconnectTimer();
        waUnauthTimeoutCount = 0;
        wa405RetryCount = 0;
        waCachedVersion = null;
        waCachedVersionAt = 0;
        isExplicitlyClosingWa = true;
        if (waSocket) {
            try {
                waSocket.ev.removeAllListeners('connection.update');
                waSocket.ev.removeAllListeners('creds.update');
                waSocket.ev.removeAllListeners('messages.upsert');
                waSocket.end(undefined);
            } catch (_) {}
            waSocket = null;
        }
        waQrCode = null;
        isWaConnected = false;
        isExplicitlyClosingWa = false;
        await initWhatsApp();
        res.json({ success: true, message: 'WhatsApp servisi başlatıldı.' });
    } catch (e) {
        isExplicitlyClosingWa = false;
        res.status(500).json({ error: 'WhatsApp başlatılamadı: ' + e.message });
    }
});

// WhatsApp Bağlantısını Kes
app.post('/api/whatsapp/disconnect', authenticateToken, requireAdmin, async (req, res) => {
    try {
        clearWaReconnectTimer();
        isExplicitlyClosingWa = true;
        if (waSocket) {
            try {
                waSocket.ev.removeAllListeners('connection.update');
                waSocket.ev.removeAllListeners('creds.update');
                waSocket.ev.removeAllListeners('messages.upsert');
                await waSocket.logout().catch(() => {});
                waSocket.end(undefined);
            } catch (_) {}
            waSocket = null;
        }
        isWaConnected = false;
        waQrCode = null;
        waUserPhone = null;
        try { fs.rmSync(waAuthDir, { recursive: true, force: true }); } catch (_) {}
        fs.mkdirSync(waAuthDir, { recursive: true });
        isExplicitlyClosingWa = false;
        io.emit('wa_status', { isConnected: false, qrCode: null, phoneNumber: null });
        res.json({ success: true, message: 'WhatsApp bağlantısı kesildi.' });
    } catch (e) {
        isExplicitlyClosingWa = false;
        res.status(500).json({ error: 'Bağlantı kesilemedi: ' + e.message });
    }
});

// Sadece aynı makineden (localhost) gelen isteklere izin ver - Tetkik köprüsü için
function requireLocalhost(req, res, next) {
    const ip = String(req.socket?.remoteAddress || '');
    const isLocal = ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
    const forwarded = req.headers['x-forwarded-for'];
    if (!isLocal || forwarded) {
        return res.status(403).json({ success: false, error: 'Bu uç nokta yalnızca yerel servisler içindir.' });
    }
    next();
}

// Firma Pasif/Aktif Durumunu Tetkik Takip Sistemine Bildir (Tek Tıkla İki Sistemde Birden Gizleme)
app.post('/api/firms/sync-passive', authenticateToken, async (req, res) => {
    try {
        const { firmId, firmName, isPassive } = req.body;
        const tetkikUrl = process.env.TETKIK_API_URL || 'http://127.0.0.1:4000';
        try {
            await fetch(`${tetkikUrl}/api/internal/firm-passive-sync`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                signal: AbortSignal.timeout(4000),
                body: JSON.stringify({ firmId, firmName, isPassive: Boolean(isPassive) })
            });
        } catch (syncErr) {
            console.warn('[Pasif Senkron] Tetkik sunucusuna ulaşılamadı (kapalı olabilir):', syncErr.message);
        }
        res.json({ success: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// Tek Merkez Uzman & Hekim Listesi (1: Tetkik HTTP, 2: Tetkik global_data.json, 3: Fatura SQLite fallback)
app.get('/api/personnel/from-tetkik', authenticateToken, async (req, res) => {
    const cleanUniqueSorted = (arr) => {
        const seen = new Set();
        const out = [];
        for (const item of arr) {
            const val = typeof item === 'string'
                ? item.trim()
                : String(item?.name || item?.fullName || '').trim();
            if (!val) continue;
            const key = val.toLocaleLowerCase('tr-TR');
            if (!seen.has(key)) {
                seen.add(key);
                out.push(val);
            }
        }
        return out.sort((a, b) => a.localeCompare(b, 'tr'));
    };

    // 1. Birincil kaynak: Tetkik HTTP köprüsü (:4000)
    try {
        const tetkikUrl = process.env.TETKIK_API_URL || 'http://127.0.0.1:4000';
        const r = await fetch(`${tetkikUrl}/api/internal/personnel`, { signal: AbortSignal.timeout(4000) });
        if (r.ok) {
            const data = await r.json().catch(() => ({}));
            const specialists = cleanUniqueSorted(Array.isArray(data.specialists) ? data.specialists : []);
            const doctors = cleanUniqueSorted(Array.isArray(data.doctors) ? data.doctors : []);
            if (specialists.length > 0 || doctors.length > 0) {
                return res.json({ success: true, source: 'tetkik-http', specialists, doctors });
            }
        }
    } catch (_) {}

    // 2. Yedek kaynak: Tetkik global_data.json dosyası (:4000 kapalı olsa da çalışır)
    try {
        const candidatePaths = [
            path.join(__dirname, 'osgb-tetkik-takip', 'global_data.json'),
            path.join(__dirname, '..', 'osgb-tetkik-takip', 'global_data.json'),
            'C:\\osgb-tetkik\\extracted\\osgb-tetkik-takip-sistemi-main\\global_data.json',
            'C:\\osgb-tetkik\\app\\global_data.json',
            'C:\\osgb-tetkik\\global_data.json'
        ];
        const foundPath = candidatePaths.find(p => {
            try { return fs.existsSync(p); } catch (_) { return false; }
        });
        if (foundPath) {
            const raw = JSON.parse(fs.readFileSync(foundPath, 'utf8'));
            const specList = [];
            const docList = [];
            if (Array.isArray(raw.appSettings?.specialists)) specList.push(...raw.appSettings.specialists);
            if (Array.isArray(raw.appSettings?.doctors)) docList.push(...raw.appSettings.doctors);
            if (Array.isArray(raw.companies)) {
                for (const c of raw.companies) {
                    if (c?.assignedSpecialist) specList.push(c.assignedSpecialist);
                    if (c?.assignedDoctor) docList.push(c.assignedDoctor);
                }
            }
            const specialists = cleanUniqueSorted(specList);
            const doctors = cleanUniqueSorted(docList);
            if (specialists.length > 0 || doctors.length > 0) {
                return res.json({ success: true, source: 'tetkik-file', specialists, doctors });
            }
        }
    } catch (_) {}

    // 3. Son yedek kaynak: Fatura SQLite firms tablosu
    try {
        const rows = await db.all('SELECT data FROM firms');
        const specList = [];
        const docList = [];
        for (const row of rows) {
            try {
                const f = JSON.parse(row.data);
                if (f?.assignedSpecialist) specList.push(f.assignedSpecialist);
                if (f?.assignedDoctor) docList.push(f.assignedDoctor);
            } catch (_) {}
        }
        const specialists = cleanUniqueSorted(specList);
        const doctors = cleanUniqueSorted(docList);
        return res.json({ success: specialists.length > 0 || doctors.length > 0, source: 'fatura-db', specialists, doctors });
    } catch (err) {
        return res.json({ success: false, source: 'none', specialists: [], doctors: [] });
    }
});

// İSG-KATİP Toplu Uzman / Hekim / Tehlike Sınıfı Senkronizasyonu (Tetkik → Fatura SQLite, Localhost-only)
app.post('/api/internal/sync-firms-personnel', requireLocalhost, async (req, res) => {
    try {
        const { bySgk = {}, byNormName = {}, byCoreName = {}, doctorNormNames = [] } = req.body || {};

        const normTrAlphaNum = (s) => String(s || '')
            .replace(/İ/g, 'i').replace(/I/g, 'i').replace(/ı/g, 'i')
            .replace(/Ş/g, 's').replace(/ş/g, 's')
            .replace(/Ğ/g, 'g').replace(/ğ/g, 'g')
            .replace(/Ü/g, 'u').replace(/ü/g, 'u')
            .replace(/Ö/g, 'o').replace(/ö/g, 'o')
            .replace(/Ç/g, 'c').replace(/ç/g, 'c')
            .toLowerCase().replace(/\u0307/g, '')
            .replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();

        const stripLegalSuffixes = (s) => normTrAlphaNum(s)
            .replace(/\b(sanayi|san|ticaret|tic|limited|ltd|sirketi|sti|anonim|as|ve)\b/g, ' ')
            .replace(/\s+/g, ' ').trim();

        const VALID_HAZARD = new Set(['Az Tehlikeli', 'Tehlikeli', 'Çok Tehlikeli']);
        const doctorSet = new Set((Array.isArray(doctorNormNames) ? doctorNormNames : []).map(normTrAlphaNum).filter(Boolean));

        const rows = await db.all('SELECT id, data FROM firms');
        let matchedFirms = 0;
        let updatedFirms = 0;

        for (const row of rows) {
            let firm;
            try {
                firm = JSON.parse(row.data);
            } catch (_) {
                continue;
            }
            if (!firm || typeof firm !== 'object') continue;

            const sgkDigits = String(firm.sgkNumber || '').replace(/\D/g, '');
            const normName = normTrAlphaNum(firm.name);
            const coreName = stripLegalSuffixes(firm.name);

            const info =
                (sgkDigits && bySgk[sgkDigits]) ||
                (normName && byNormName[normName]) ||
                (coreName.length >= 6 && byCoreName[coreName]) ||
                null;

            let changed = false;
            if (info) {
                matchedFirms++;
                if (info.specialist && firm.assignedSpecialist !== info.specialist) {
                    firm.assignedSpecialist = info.specialist;
                    changed = true;
                }
                if (info.doctor && firm.assignedDoctor !== info.doctor) {
                    firm.assignedDoctor = info.doctor;
                    changed = true;
                }
                if (info.hazardClass && VALID_HAZARD.has(info.hazardClass) && firm.dangerClass !== info.hazardClass) {
                    firm.dangerClass = info.hazardClass;
                    changed = true;
                }
            }

            if (firm.assignedSpecialist && doctorSet.has(normTrAlphaNum(firm.assignedSpecialist))) {
                firm.assignedSpecialist = '';
                changed = true;
            }

            if (changed) {
                await db.run('UPDATE firms SET data = ? WHERE id = ?', [JSON.stringify(firm), row.id]);
                updatedFirms++;
            }
        }

        res.json({ success: true, totalFirms: rows.length, matchedFirms, updatedFirms });
    } catch (err) {
        console.error('[Fatura İSG-KATİP Sync] Hata:', err);
        res.status(500).json({ success: false, error: err.message });
    }
});

// Tek Merkez Firma Kaydı: Fatura'da eklenen/güncellenen firmayı Tetkik/Sevk + ProCertify Sertifika sistemlerine otomatik senkronize et
app.post('/api/firms/sync-all-systems', authenticateToken, async (req, res) => {
    try {
        const {
            id,
            name,
            shortName,
            dangerClass,
            hazardClass,
            assignedDoctor,
            assignedSpecialist,
            defaultPaymentMethod,
            isPassive
        } = req.body || {};

        const cleanName = String(name || '').trim();
        if (!cleanName) {
            return res.status(400).json({ success: false, error: 'Firma adı gereklidir.' });
        }

        const tetkikUrl = process.env.TETKIK_API_URL || 'http://127.0.0.1:4000';
        const sertifikaUrl = process.env.SERTIFIKA_API_URL || 'http://127.0.0.1:3000';

        const results = {
            tetkik: { ok: false, status: 'offline' },
            sertifika: { ok: false, status: 'offline' }
        };

        // 1. Tetkik / Sevk Sistemine Gönder
        try {
            const tRes = await fetch(`${tetkikUrl}/api/internal/firm-sync`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                signal: AbortSignal.timeout(4000),
                body: JSON.stringify({
                    id,
                    name: cleanName,
                    hazardClass: hazardClass || dangerClass || 'Tehlikeli',
                    assignedDoctor: assignedDoctor || '',
                    assignedSpecialist: assignedSpecialist || '',
                    defaultPaymentMethod: defaultPaymentMethod || 'INVOICE',
                    isPassive: Boolean(isPassive)
                })
            });
            const tData = await tRes.json().catch(() => ({}));
            results.tetkik = { ok: tRes.ok && Boolean(tData.success), status: tData.action || (tRes.ok ? 'synced' : 'error') };
        } catch (err) {
            console.warn('[Tek Merkez Firma Senkron] Tetkik sunucusuna ulaşılamadı:', err.message);
        }

        // 2. ProCertify Sertifika Sistemine Gönder (firmayı + otomatik eşleştirmeyi oluşturur)
        try {
            const sRes = await fetch(`${sertifikaUrl}/api/internal/firm-sync`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                signal: AbortSignal.timeout(4000),
                body: JSON.stringify({
                    id,
                    name: cleanName,
                    shortName: shortName || ''
                })
            });
            const sData = await sRes.json().catch(() => ({}));
            results.sertifika = { ok: sRes.ok && Boolean(sData.success), status: sData.action || (sRes.ok ? 'synced' : 'error') };
        } catch (err) {
            console.warn('[Tek Merkez Firma Senkron] Sertifika sunucusuna ulaşılamadı:', err.message);
        }

        res.json({ success: true, results });
    } catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
});

// WhatsApp Dahili Durum (Tetkik Sistemi veya yerel servisler için)
app.get('/api/whatsapp/internal-status', requireLocalhost, (req, res) => {
    res.json({
        ready: isWaConnected,
        qr: waQrCode,
        phone: waUserPhone
    });
});

// WhatsApp Dahili Bağlantı Kesme (Tetkik Sistemi veya yerel servisler için)
app.post('/api/whatsapp/internal-disconnect', requireLocalhost, async (req, res) => {
    try {
        clearWaReconnectTimer();
        isExplicitlyClosingWa = true;
        if (waSocket) {
            try {
                waSocket.ev.removeAllListeners('connection.update');
                waSocket.ev.removeAllListeners('creds.update');
                waSocket.ev.removeAllListeners('messages.upsert');
                await waSocket.logout().catch(() => {});
                waSocket.end(undefined);
            } catch (_) {}
            waSocket = null;
        }
        isWaConnected = false;
        waQrCode = null;
        waUserPhone = null;
        try { fs.rmSync(waAuthDir, { recursive: true, force: true }); } catch (_) {}
        fs.mkdirSync(waAuthDir, { recursive: true });
        isExplicitlyClosingWa = false;
        io.emit('wa_status', { isConnected: false, qrCode: null, phoneNumber: null });
        res.json({ success: true, message: 'WhatsApp bağlantısı kesildi.' });
    } catch (e) {
        isExplicitlyClosingWa = false;
        res.status(500).json({ error: 'Bağlantı kesilemedi: ' + e.message });
    }
});

// Tetkik Sistemi vb. harici modüllerden WhatsApp mesajı gönderme (Tek WhatsApp hattı köprüsü)
app.post('/api/whatsapp/send-external', requireLocalhost, async (req, res) => {
    try {
        const { system = 'tetkik', phone, message } = req.body;
        if (!phone || !message) {
            return res.status(400).json({ success: false, error: 'Telefon numarası ve mesaj metni gereklidir.' });
        }
        if (!isWaConnected || !waSocket) {
            return res.status(503).json({ success: false, error: 'WhatsApp bağlantısı aktif değil. Lütfen Fatura Sistemi üzerinden QR kodu okutun.' });
        }

        const formattedPhone = formatPhoneForWhatsApp(phone);
        if (!formattedPhone) {
            return res.status(400).json({ success: false, error: 'Geçersiz telefon numarası.' });
        }

        const jid = `${formattedPhone}@s.whatsapp.net`;
        await waSocket.sendMessage(jid, { text: String(message) });

        // Tetkik/Sertifika mesajını da logla (ancak Fatura Inbox'a karışmaması için system = 'tetkik' / 'sertifika_otp' olarak işaretle)
        const isOtp = system === 'tetkik_admin_otp' || system === 'sertifika_otp';
        await logOutgoingWhatsAppMessage({
            firmId: null,
            firmName: system === 'sertifika_otp' ? 'Sertifika OTP' : (system === 'tetkik_admin_otp' ? 'Sistem OTP' : 'Tetkik Takip Bildirimi'),
            phone: formattedPhone,
            messageType: isOtp ? 'OTP' : 'TEXT',
            content: String(message),
            system: system || 'tetkik'
        });

        res.json({ success: true });
    } catch (err) {
        console.error('[WhatsApp External Send] Hata:', err.message);
        res.status(500).json({ success: false, error: err.message || 'Mesaj gönderilemedi.' });
    }
});

// =========================================================================
// WHATSAPP INBOX (GELEN KUTUSU VE MÜŞTERİ YANITLARI) API
// =========================================================================

// Gelen Kutusu Sohbet Listesi
app.get('/api/whatsapp/inbox', authenticateToken, async (req, res) => {
    try {
        if (!db) return res.status(500).json({ error: 'Veritabanı hazır değil.' });
        const { search, filter } = req.query;

        // Fatura sistemine ait mesajları son 10 hanesine göre gruplayarak son mesajı ve okunmamış sayısını al
        const rows = await db.all(`
            SELECT 
                clean_phone,
                phone,
                firm_id,
                firm_name,
                content as last_content,
                direction as last_direction,
                message_type as last_message_type,
                timestamp as last_timestamp,
                (SELECT COUNT(*) FROM whatsapp_messages wm2 
                 WHERE (wm2.clean_phone = wm1.clean_phone OR wm2.clean_phone LIKE '%' || SUBSTR(wm1.clean_phone, -10)) 
                   AND wm2.direction = 'INCOMING' AND wm2.is_read = 0 AND wm2.system = 'fatura') as unread_count,
                (SELECT COUNT(*) FROM whatsapp_messages wm3 
                 WHERE (wm3.clean_phone = wm1.clean_phone OR wm3.clean_phone LIKE '%' || SUBSTR(wm1.clean_phone, -10)) 
                   AND wm3.system = 'fatura') as total_messages
            FROM whatsapp_messages wm1
            WHERE wm1.system = 'fatura'
              AND wm1.id IN (
                SELECT id FROM (
                    SELECT id, MAX(timestamp) 
                    FROM whatsapp_messages 
                    WHERE system = 'fatura'
                    GROUP BY SUBSTR(clean_phone, -10)
                )
            )
            ORDER BY last_timestamp DESC
        `);

        // Eksik firma isimleri varsa firmalar tablosundan zenginleştir
        const firmRows = await db.all("SELECT id, data FROM firms");
        const firmMap = new Map();
        for (const fr of firmRows) {
            try {
                const fd = JSON.parse(fr.data);
                firmMap.set(fr.id, fd.name);
                const pList = [fd.phone, fd.authorizedPhone, fd.accountingPhone, fd.companyPhone]
                    .filter(Boolean)
                    .map(p => String(p).replace(/[^0-9]/g, '').slice(-10));
                for (const p of pList) {
                    if (p.length >= 7) firmMap.set(p, fd.name);
                }
            } catch (_) {}
        }

        let threads = rows.map(r => {
            let firmName = r.firm_name;
            const last10 = String(r.clean_phone || '').slice(-10);
            if (!firmName || firmName === 'Kayıtlı Müşteri') {
                if (r.firm_id && firmMap.has(r.firm_id)) firmName = firmMap.get(r.firm_id);
                else if (firmMap.has(last10)) firmName = firmMap.get(last10);
            }
            return {
                ...r,
                firm_name: firmName || 'Cari Müşteri'
            };
        });

        // Filtreleme
        if (filter === 'unread') {
            threads = threads.filter(t => t.unread_count > 0);
        }

        if (search) {
            const s = String(search).toLowerCase().trim();
            threads = threads.filter(t => 
                (t.firm_name && t.firm_name.toLowerCase().includes(s)) ||
                (t.clean_phone && t.clean_phone.includes(s)) ||
                (t.last_content && t.last_content.toLowerCase().includes(s))
            );
        }

        res.json({ threads });
    } catch (e) {
        console.error('WhatsApp inbox listeleme hatası:', e);
        res.status(500).json({ error: 'Gelen kutusu alınamadı: ' + e.message });
    }
});

// Belirli bir telefon numarasına ait mesajlaşma geçmişi
app.get('/api/whatsapp/thread/:phone', authenticateToken, async (req, res) => {
    try {
        if (!db) return res.status(500).json({ error: 'Veritabanı hazır değil.' });
        const { phone } = req.params;
        const clean = String(phone).replace(/[^0-9]/g, '');
        const last10 = clean.slice(-10);

        if (last10.length < 7) {
            return res.status(400).json({ error: 'Geçersiz telefon numarası.' });
        }

        const messages = await db.all(
            `SELECT * FROM whatsapp_messages 
             WHERE (clean_phone = ? OR clean_phone LIKE ?) AND system = 'fatura'
             ORDER BY timestamp ASC`,
            [clean, `%${last10}`]
        );

        // Bu sohbetteki okunmamış gelen mesajları okundu olarak işaretle
        await db.run(
            `UPDATE whatsapp_messages SET is_read = 1 
             WHERE (clean_phone = ? OR clean_phone LIKE ?) AND direction = 'INCOMING' AND system = 'fatura'`,
            [clean, `%${last10}`]
        );

        const unreadCountRow = await db.get("SELECT COUNT(*) as count FROM whatsapp_messages WHERE direction = 'INCOMING' AND is_read = 0 AND system = 'fatura'");
        io.emit('wa_unread_count', { count: unreadCountRow?.count || 0 });

        res.json({ messages });
    } catch (e) {
        console.error('WhatsApp mesaj geçmişi hatası:', e);
        res.status(500).json({ error: 'Mesaj geçmişi alınamadı: ' + e.message });
    }
});

// Fatura Sisteminden Manuel Yanıt / Mesaj Gönderme
app.post('/api/whatsapp/send', authenticateToken, async (req, res) => {
    try {
        const { phone, message, firmId, firmName } = req.body;
        if (!phone || !message || !String(message).trim()) {
            return res.status(400).json({ error: 'Telefon numarası ve mesaj metni zorunludur.' });
        }
        if (!isWaConnected || !waSocket) {
            return res.status(503).json({ error: 'WhatsApp bağlı değil! Lütfen önce QR kodunu okutarak bağlantı sağlayın.' });
        }

        const formattedPhone = formatPhoneForWhatsApp(phone);
        if (!formattedPhone) {
            return res.status(400).json({ error: 'Geçersiz telefon numarası.' });
        }

        const jid = `${formattedPhone}@s.whatsapp.net`;
        await waSocket.sendMessage(jid, { text: String(message).trim() });

        const savedMsg = await logOutgoingWhatsAppMessage({
            firmId: firmId || null,
            firmName: firmName || null,
            phone: formattedPhone,
            messageType: 'TEXT',
            content: String(message).trim(),
            system: 'fatura'
        });

        res.json({ success: true, message: savedMsg });
    } catch (err) {
        console.error('[WhatsApp Send API] Mesaj gönderme hatası:', err);
        res.status(500).json({ error: 'Mesaj iletilemedi: ' + err.message });
    }
});

// Belirli bir sohbeti okundu olarak işaretle
app.post('/api/whatsapp/mark-read', authenticateToken, async (req, res) => {
    try {
        if (!db) return res.status(500).json({ error: 'Veritabanı hazır değil.' });
        const { phone } = req.body;
        if (!phone) return res.status(400).json({ error: 'Telefon numarası zorunludur.' });

        const clean = String(phone).replace(/[^0-9]/g, '');
        const last10 = clean.slice(-10);

        await db.run(
            `UPDATE whatsapp_messages SET is_read = 1 
             WHERE (clean_phone = ? OR clean_phone LIKE ?) AND direction = 'INCOMING' AND system = 'fatura'`,
            [clean, `%${last10}`]
        );

        const unreadCountRow = await db.get("SELECT COUNT(*) as count FROM whatsapp_messages WHERE direction = 'INCOMING' AND is_read = 0 AND system = 'fatura'");
        io.emit('wa_unread_count', { count: unreadCountRow?.count || 0 });

        res.json({ success: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// Toplam Okunmamış Fatura Mesajı Sayısı
app.get('/api/whatsapp/unread-count', authenticateToken, async (req, res) => {
    try {
        if (!db) return res.json({ unreadCount: 0 });
        const unreadCountRow = await db.get("SELECT COUNT(*) as count FROM whatsapp_messages WHERE direction = 'INCOMING' AND is_read = 0 AND system = 'fatura'");
        res.json({ unreadCount: unreadCountRow?.count || 0 });
    } catch (e) {
        res.json({ unreadCount: 0 });
    }
});

// =========================================================================
// SMTP / E-POSTA SERVİSİ (NODEMAILER)
// =========================================================================

async function getSmtpSettings() {
    if (!db) return null;
    return await db.get("SELECT * FROM smtp_settings WHERE id = 1");
}

function createMailTransporter(settings) {
    if (!settings || !settings.host || !settings.user) return null;
    const cleanUser = settings.user ? settings.user.replace(/[\r\n\t]/g, '').trim() : '';
    const rawPass = settings.pass ? (decryptSecret(settings.pass) || settings.pass) : '';
    const cleanPass = rawPass ? rawPass.replace(/\s+/g, '') : '';

    return nodemailer.createTransport({
        host: settings.host ? settings.host.replace(/[\r\n\t]/g, '').trim() : '',
        port: Number(settings.port) || 587,
        secure: Number(settings.secure) === 1 || Number(settings.port) === 465,
        auth: {
            user: cleanUser,
            pass: cleanPass
        },
        tls: {
            rejectUnauthorized: false
        }
    });
}

async function sendReconciliationEmail(firm, rec, approvalUrl, pdfBuffer, filename, stage = 'INITIAL') {
    const smtp = await getSmtpSettings();
    if (!smtp || !smtp.host || !smtp.user) {
        throw new Error('E-posta (SMTP) sunucu ayarları yapılandırılmamış. Lütfen SMTP Ayarları menüsünden bilgilerinizi kaydedin.');
    }

    const targetEmail = (rec.email || firm.email || '').replace(/[\r\n\t]/g, '').trim();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!targetEmail || !emailRegex.test(targetEmail)) {
        throw new Error(`"${firm.name}" firmasına ait geçerli bir e-posta adresi bulunamadı.`);
    }

    const transporter = createMailTransporter(smtp);
    if (!transporter) {
        throw new Error('E-posta bağlantısı kurulamadı. Lütfen SMTP ayarlarını kontrol ediniz.');
    }

    const balanceNum = Number(rec.balance) || 0;
    const balanceFormatted = Math.abs(balanceNum).toLocaleString('tr-TR', { minimumFractionDigits: 2 });
    let statusLabel = '0.00 TL (Hesabımız Denktir)';
    let statusColor = '#475569';
    let statusBg = '#f8fafc';

    if (balanceNum > 0) {
        statusLabel = `${balanceFormatted} TL BORÇLU (Şirketimize Ödenmesi Gereken)`;
        statusColor = '#e11d48';
        statusBg = '#fff1f2';
    } else if (balanceNum < 0) {
        statusLabel = `${balanceFormatted} TL ALACAKLI (Şirketimizden Alacağınız)`;
        statusColor = '#059669';
        statusBg = '#ecfdf5';
    }

    const approveLink = `${approvalUrl}?action=approve`;
    const disputeLink = `${approvalUrl}?action=dispute`;
    const pdfLink = `${approvalUrl}/pdf`;

    const htmlContent = `
    <!DOCTYPE html>
    <html lang="tr">
    <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Cari Hesap Mutabakat Mektubu</title>
    </head>
    <body style="margin: 0; padding: 0; background-color: #0f172a; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #334155;">
        <table align="center" border="0" cellpadding="0" cellspacing="0" width="100%" style="max-width: 620px; margin: 30px auto; background-color: #ffffff; border-radius: 16px; overflow: hidden; box-shadow: 0 10px 25px rgba(0,0,0,0.25);">
            <!-- Üst Başlık -->
            <tr>
                <td style="background: linear-gradient(135deg, #0f172a 0%, #1e293b 100%); padding: 32px 28px; text-align: center; border-bottom: 4px solid #3b82f6;">
                    <div style="font-size: 12px; font-weight: 700; color: #38bdf8; text-transform: uppercase; letter-spacing: 1px; margin-bottom: 6px;">
                        🛡️ OSGB ProFinans Cari Yönetimi
                    </div>
                    <h1 style="color: #ffffff; margin: 0; font-size: 22px; font-weight: 800; letter-spacing: -0.5px;">
                        Cari Hesap Mutabakat Formu
                    </h1>
                    <div style="color: #94a3b8; font-size: 12px; margin-top: 6px;">
                        Dönem: <strong>${escapeHtml(rec.period)}</strong> &bull; Tarih: <strong>${new Date().toLocaleDateString('tr-TR')}</strong>
                    </div>
                </td>
            </tr>

            <!-- Gövde -->
            <tr>
                <td style="padding: 32px 28px;">
                    ${stage === 'REMINDER_1' ? `
                    <div style="background-color: #fef3c7; border: 1px solid #f59e0b; border-radius: 8px; padding: 14px 18px; margin-bottom: 20px; font-size: 13px; color: #92400e; line-height: 1.5;">
                        🔔 <strong>1. MUTABAKAT HATIRLATMASI:</strong> ${escapeHtml(formatPeriodDisplay(rec.period))} çeyrek dönem kapanışına istinaden tarafınıza iletilen mutabakat mektubumuza henüz yanıtınız ulaşmamıştır. Kayıtlarımızın karşılıklı mutabakatı için lütfen kontrol ediniz.
                    </div>
                    ` : stage === 'REMINDER_2' ? `
                    <div style="background-color: #ffedd5; border: 1px solid #f97316; border-radius: 8px; padding: 14px 18px; margin-bottom: 20px; font-size: 13px; color: #9a3412; line-height: 1.5;">
                        ⚠️ <strong>ÖNEMLİ (KDV BEYAN ÖNCESİ):</strong> Yaklaşan KDV beyannamesi ve dönem kayıt kapanışları öncesinde cari mutabakatımızın netleştirilmesi gerekmektedir. Fark bulunması halinde ekstre/muavin defter yükleyerek dönüş yapabilirsiniz.
                    </div>
                    ` : stage === 'FINAL_NOTICE' ? `
                    <div style="background-color: #ffe4e6; border: 2px solid #e11d48; border-radius: 8px; padding: 14px 18px; margin-bottom: 20px; font-size: 13px; color: #9f1239; line-height: 1.5;">
                        🚨 <strong>DİKKAT (SON UYARI - TTK m. 94):</strong> 6102 sayılı TTK 94. maddesi gereğince 1 aylık yasal itiraz süresi dolmak üzeredir. Ay sonu mesai bitimine kadar dönüş yapılmaması halinde yasal muhasebe kayıtlarımızdaki bakiye kanunen kesinleşmiş sayılacaktır.
                    </div>
                    ` : ''}
                    <p style="font-size: 15px; color: #1e293b; margin: 0 0 16px; font-weight: 700;">
                        Sayın Yetkili (<strong>${escapeHtml(firm.name || 'Değerli Müşterimiz')}</strong>),
                    </p>
                    <p style="font-size: 13.5px; line-height: 1.6; color: #475569; margin: 0 0 20px;">
                        6102 sayılı Türk Ticaret Kanunu'nun (TTK) 94. maddesi ve 213 sayılı Vergi Usul Kanunu (VUK) hükümleri uyarınca, şirketimiz yasal muhasebe kayıtlarına göre <strong>${escapeHtml(formatPeriodDisplay(rec.period))}</strong> tarihi itibarıyla firmanız cari hesap bakiyesi aşağıda ve ekteki resmi hesap özetinde yer almaktadır:
                    </p>

                    <!-- Finansal Kart -->
                    <table width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color: ${statusBg}; border: 1px solid ${statusColor}40; border-radius: 12px; margin-bottom: 24px;">
                        <tr>
                            <td style="padding: 22px; text-align: center;">
                                <div style="font-size: 11px; font-weight: 700; color: #64748b; text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 4px;">
                                    YASAL KAYITLARIMIZDAKİ BAKİYE
                                </div>
                                <div style="font-size: 32px; font-weight: 800; color: ${statusColor}; font-family: 'Courier New', monospace; letter-spacing: -1px; margin-bottom: 4px;">
                                    ${balanceFormatted} TL
                                </div>
                                <div style="font-size: 13px; font-weight: 700; color: ${statusColor};">
                                    ${statusLabel}
                                </div>
                            </td>
                        </tr>
                    </table>

                    <p style="font-size: 13px; line-height: 1.5; color: #475569; margin: 0 0 18px; text-align: center;">
                        Muhasebe kayıtlarınızı tetkik ederek mutabakat durumunuzu aşağıdaki butonlardan biriyle resmi olarak onaylamanızı veya varsa itirazınızı bildirmenizi rica ederiz:
                    </p>

                    <!-- Aksiyon Butonları -->
                    <table width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-bottom: 22px;">
                        <tr>
                            <td align="center" style="padding-bottom: 12px;">
                                <a href="${approveLink}" target="_blank" style="display: block; width: 85%; background-color: #10b981; color: #ffffff; text-decoration: none; padding: 14px 20px; border-radius: 10px; font-weight: 700; font-size: 14px; text-align: center; box-shadow: 0 4px 12px rgba(16, 185, 129, 0.35);">
                                    ✅ Kayıtlarımız Mutabıktır (Resmi Onay)
                                </a>
                            </td>
                        </tr>
                        <tr>
                            <td align="center" style="padding-bottom: 12px;">
                                <a href="${disputeLink}" target="_blank" style="display: block; width: 85%; background-color: #f43f5e; color: #ffffff; text-decoration: none; padding: 14px 20px; border-radius: 10px; font-weight: 700; font-size: 14px; text-align: center; box-shadow: 0 4px 12px rgba(244, 63, 94, 0.25);">
                                    ❌ Fark Var / İtiraz Bildir
                                </a>
                            </td>
                        </tr>
                        <tr>
                            <td align="center">
                                <a href="${pdfLink}" target="_blank" style="display: inline-block; background-color: #f1f5f9; color: #334155; text-decoration: none; padding: 10px 18px; border-radius: 8px; font-weight: 600; font-size: 12.5px; border: 1px solid #cbd5e1;">
                                    📄 Resmi Mutabakat Mektubunu İncele (PDF)
                                </a>
                            </td>
                        </tr>
                    </table>

                    <!-- Yasal Bilgilendirme ve Ek Dosya Notu -->
                    <div style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-left: 4px solid #3b82f6; padding: 14px 16px; border-radius: 6px; font-size: 11.5px; color: #334155; line-height: 1.5; margin-bottom: 10px;">
                        ⚖️ <strong>Yasal Bildirim (6102 sayılı TTK m. 94):</strong> İşbu cari hesap mutabakat mektubunun tebliğ tarihinden itibaren 1 (bir) ay içerisinde itiraz edilmemesi halinde bakiye kesinleşmiş sayılır. Elektronik ortamda onaylanan bildirimler yetkili adı, unvanı, zaman damgası ve IP bilgisiyle resmi delil niteliğinde saklanmaktadır.
                    </div>
                    <div style="background-color: #eff6ff; border-left: 4px solid #0284c7; padding: 10px 16px; border-radius: 4px; font-size: 11.5px; color: #0369a1; line-height: 1.5;">
                        📌 <strong>Ek Dosya:</strong> Ayrıntılı cari hesap hareket dökümünüz bu e-postanın ekinde <strong>${escapeHtml(filename)}</strong> adıyla yer almaktadır.
                    </div>
                </td>
            </tr>

            <!-- Alt Bilgi -->
            <tr>
                <td style="background-color: #f8fafc; padding: 20px 28px; text-align: center; border-top: 1px solid #e2e8f0; font-size: 11.5px; color: #94a3b8; line-height: 1.6;">
                    Bu e-posta <strong>OSGB Fatura & Cari Yönetim Sistemi</strong> tarafından otomatik iletilmiştir.<br>
                    Tüm hakları saklıdır &bull; &copy; ${new Date().getFullYear()} OSGB Finans & Muhasebe
                </td>
            </tr>
        </table>
    </body>
    </html>
    `;

    const rawFrom = smtp.from_address || `"OSGB ProFinans" <${smtp.user}>`;
    const fromAddress = rawFrom.replace(/[\r\n\t]/g, '').trim();
    const safeAttachmentFilename = filename ? filename.replace(/[^\w.-]/g, '_') : 'mutabakat.pdf';

    const mailOptions = {
        from: fromAddress,
        to: targetEmail,
        subject: (() => {
        if (stage === 'REMINDER_1') return `[HATIRLATMA] Cari Hesap Mutabakat Formu - ${formatPeriodDisplay(rec.period)} - ${firm.name}`;
        if (stage === 'REMINDER_2') return `[2. HATIRLATMA / ÖNEMLİ] Cari Hesap Mutabakatı - ${formatPeriodDisplay(rec.period)} - ${firm.name}`;
        if (stage === 'FINAL_NOTICE') return `[SON HATIRLATMA] Yasal Cari Hesap Mutabakatı - ${formatPeriodDisplay(rec.period)} - ${firm.name}`;
        return `Cari Hesap Mutabakat Mektubu - ${formatPeriodDisplay(rec.period)} - ${firm.name}`;
    })().replace(/[\r\n\t]/g, ' '),
        html: htmlContent,
        attachments: [
            {
                filename: safeAttachmentFilename,
                content: pdfBuffer,
                contentType: 'application/pdf'
            }
        ]
    };

    return await transporter.sendMail(mailOptions);
}

// Birleşik Çoklu Kanal Gönderim Fonksiyonu (WhatsApp + E-Posta)
async function dispatchReconciliationItem(rec, req, stage = 'INITIAL', opts = {}) {
    const firm = await getFirmById(rec.firm_id);
    if (!firm) throw new Error('Firma kaydı bulunamadı.');

    const targetPhone = formatPhoneForWhatsApp(rec.phone || firm.phone);
    const targetEmail = ((rec.email || firm.email || '')).trim();

    const hasPhone = Boolean(targetPhone);
    const hasEmail = Boolean(targetEmail && targetEmail.includes('@'));

    if (!hasPhone && !hasEmail) {
        throw new Error(`"${firm.name}" firmasına ait ne telefon ne de e-posta adresi kayıtlı.`);
    }

    // PDF Üret (Kesim tarihine kadar olan hareketleri filtrele)
    const transactions = await getTransactionsForFirm(rec.firm_id, rec.period);
    const pdfBuffer = generateReconciliationPDF(firm, rec.period, rec.balance, rec.total_billed, rec.total_paid, transactions);
    const safeName = replaceTR(firm.name || 'Firma').replace(/[^a-zA-Z0-9_-]/g, '_');
    const filename = `${safeName}_Cari_Mutabakat_${rec.period}.pdf`;

    const baseUrl = getBaseUrl(req);
    const approvalUrl = `${baseUrl}/mutabakat/${rec.token}`;

    const sentChannelsList = [];
    const errors = [];

    const preferEmailFirst = Boolean(opts && opts.preferEmailFirst);
    const varyText = Boolean(opts && opts.varyText);
    const itemIndex = Number(opts && opts.itemIndex) || 0;

    // E-posta Öncelikli Mod: E-posta varsa önce E-posta gönder; başarılı olursa WhatsApp hakkını koru
    if (preferEmailFirst && hasEmail) {
        try {
            await sendReconciliationEmail(firm, rec, approvalUrl, pdfBuffer, filename, stage);
            sentChannelsList.push('EMAIL');
        } catch (mailErr) {
            console.error(`E-posta gönderim hatası (${targetEmail}):`, mailErr.message);
            errors.push(`E-Posta: ${mailErr.message}`);
        }
    }

    // WhatsApp Gönderimi (E-posta öncelikli modda e-posta gittiyse atlanır)
    if (hasPhone && !(preferEmailFirst && sentChannelsList.includes('EMAIL'))) {
        if (isWaConnected && waSocket) {
            try {
                const rawCaption = buildReconciliationCaption(firm, rec, approvalUrl, stage);
                const caption = varyText ? applyAntiBanTextVariation(rawCaption, itemIndex) : rawCaption;
                const jid = `${targetPhone}@s.whatsapp.net`;
                await waSocket.sendMessage(jid, {
                    document: pdfBuffer,
                    mimetype: 'application/pdf',
                    fileName: filename,
                    caption: caption
                });
                sentChannelsList.push('WHATSAPP');
                await logOutgoingWhatsAppMessage({
                    firmId: rec.firm_id,
                    firmName: firm.name,
                    phone: targetPhone,
                    messageType: 'RECONCILIATION',
                    content: caption,
                    mediaUrl: filename,
                    mediaName: filename,
                    system: 'fatura',
                    metadata: { reconciliationId: rec.id, period: rec.period, stage }
                });
            } catch (waErr) {
                console.error(`WhatsApp gönderim hatası (${targetPhone}):`, waErr.message);
                errors.push(`WhatsApp: ${waErr.message}`);
            }
        } else {
            errors.push('WhatsApp bağlı değil.');
        }
    }

    // E-Posta Gönderimi (Standart modda telefonla birlikte gönderilir)
    if (hasEmail && !sentChannelsList.includes('EMAIL') && !(preferEmailFirst && hasEmail)) {
        try {
            await sendReconciliationEmail(firm, rec, approvalUrl, pdfBuffer, filename, stage);
            sentChannelsList.push('EMAIL');
        } catch (mailErr) {
            console.error(`E-posta gönderim hatası (${targetEmail}):`, mailErr.message);
            errors.push(`E-Posta: ${mailErr.message}`);
        }
    }

    if (sentChannelsList.length === 0) {
        throw new Error(`Gönderim yapılamadı: ${errors.join(', ')}`);
    }

    let channelCode = 'WHATSAPP';
    if (sentChannelsList.includes('WHATSAPP') && sentChannelsList.includes('EMAIL')) {
        channelCode = 'BOTH';
    } else if (sentChannelsList.includes('EMAIL')) {
        channelCode = 'EMAIL';
    }

    const now = new Date().toISOString();
    const isReminder = stage !== 'INITIAL';
    await db.run(
        `UPDATE reconciliations 
         SET status = 'SENT', 
             sent_at = COALESCE(sent_at, ?), 
             sent_channels = ?, 
             reminder_stage = ?,
             reminder_count = COALESCE(reminder_count, 0) + ?,
             updated_at = ? 
         WHERE id = ?`,
        [now, channelCode, stage, isReminder ? 1 : 0, now, rec.id]
    );

    await logAuditEvent(req, isReminder ? `RECONCILIATION_${stage}` : 'RECONCILIATION_SENT', {
        firmId: rec.firm_id,
        channels: sentChannelsList,
        phone: hasPhone ? targetPhone : null,
        email: hasEmail ? targetEmail : null
    }, 'SUCCESS');

    return {
        success: true,
        sentChannels: channelCode,
        channelsList: sentChannelsList,
        warnings: errors.length > 0 ? errors.join(' | ') : null
    };
}

// Yönetici Telefon Numarasını Al
async function getReconciliationManagerPhone() {
    if (!db) return null;
    try {
        const row = await db.get("SELECT data FROM global_settings WHERE id = 1");
        if (row && row.data) {
            const data = JSON.parse(row.data);
            return data.reconciliationManagerPhone || data.managerPhone || null;
        }
    } catch (_) {}
    return null;
}

// Mutabakata Yanıt Geldiğinde Yöneticiye WhatsApp Bildirimi İlet
async function notifyManagerOnReconciliationResponse({ rec, firm, dbStatus, status, cleanBalance, cleanNote, cleanName, cleanTitle, clientIp, req, disputeFileName, disputeFilePath }) {
    try {
        if (!isWaConnected || !waSocket) {
            console.log('[Yönetici Bildirimi] WhatsApp bağlı olmadığı için bildirim gönderilemedi.');
            return;
        }

        const rawManagerPhone = await getReconciliationManagerPhone();
        if (!rawManagerPhone) {
            console.log('[Yönetici Bildirimi] Yönetici telefon numarası tanımlanmadığı için bildirim atlandı.');
            return;
        }

        const targetPhone = formatPhoneForWhatsApp(rawManagerPhone);
        if (!targetPhone) {
            console.log('[Yönetici Bildirimi] Geçerli bir yönetici WhatsApp numarası bulunamadı:', rawManagerPhone);
            return;
        }

        const firmName = firm?.name || 'Bilinmeyen Firma';
        const displayPeriod = formatPeriodDisplay(rec.period);
        const systemBalance = Number(rec.balance) || 0;
        let systemBakiyeStr = "0.00 TL (HESABIMIZ DENKTİR)";
        if (systemBalance > 0) systemBakiyeStr = `${systemBalance.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL BORÇLU`;
        else if (systemBalance < 0) systemBakiyeStr = `${Math.abs(systemBalance).toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL ALACAKLI`;

        const isApproved = dbStatus === 'APPROVED' || status === 'MUTABIK';
        const statusHeader = isApproved 
            ? "✅ *YENİ MUTABAKAT ONAYLANDI*" 
            : "⚠️ *MUTABAKATA İTİRAZ / FARK BİLDİRİLDİ*";

        let message = 
            `${statusHeader}\n` +
            `━━━━━━━━━━━━━━━━━━━━━\n` +
            `🏢 *Firma:* ${firmName}\n` +
            `🗓️ *Kesim Tarihi:* ${displayPeriod}\n` +
            `📊 *Sistem Cari Bakiyesi:* ${systemBakiyeStr}\n` +
            `━━━━━━━━━━━━━━━━━━━━━\n` +
            `👤 *Yanıtlayan Yetkili:* ${cleanName}\n` +
            `💼 *Görevi / Unvanı:* ${cleanTitle}\n` +
            `⏰ *Yanıt Zamanı:* ${new Date().toLocaleString('tr-TR')}\n`;

        if (isApproved && cleanNote) {
            message += 
                `━━━━━━━━━━━━━━━━━━━━━\n` +
                `📝 *Yetkili Onay Notu:*\n"${cleanNote}"\n`;
        }

        if (!isApproved) {
            let musteriBakiyeStr = "Belirtilmedi";
            if (cleanBalance !== null && cleanBalance !== undefined) {
                musteriBakiyeStr = `${Number(cleanBalance).toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL`;
            }
            message += 
                `━━━━━━━━━━━━━━━━━━━━━\n` +
                `💵 *Firmanın İddia Ettiği Bakiye:* ${musteriBakiyeStr}\n` +
                `📝 *İtiraz / Fark Açıklaması:*\n"${cleanNote || 'Açıklama belirtilmedi'}"\n`;
        }

        const baseUrl = getBaseUrl(req);
        if (disputeFileName && disputeFilePath) {
            message += 
                `━━━━━━━━━━━━━━━━━━━━━\n` +
                `📎 *Müşteri Ekstre Belgesi:* ${disputeFileName}\n` +
                `🔗 *Belgeyi İndir / Aç:*\n${baseUrl}/api/mutabakat/dispute-file/${rec.token}\n`;
        }
        message += 
            `━━━━━━━━━━━━━━━━━━━━━\n` +
            `🌐 *Müşteri IP:* ${clientIp || 'Bilinmiyor'}\n` +
            `📄 *Mutabakat Web & PDF:*\n${baseUrl}/mutabakat/${rec.token}\n\n` +
            `_OSGB Finans Otomasyon Bildirimi_`;

        const jid = `${targetPhone}@s.whatsapp.net`;
        await waSocket.sendMessage(jid, { text: message });
        console.log(`[Yönetici Bildirimi] ${firmName} mutabakat yanıtı (${dbStatus}) yöneticiye iletildi (${targetPhone}).`);
    } catch (err) {
        console.error('[Yönetici Bildirimi] WhatsApp mesaj gönderme hatası:', err.message);
    }
}

// SMTP Ayarlarını Getir
app.get('/api/smtp/config', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const smtp = await getSmtpSettings();
        if (!smtp) {
            return res.json({
                configured: false,
                host: '',
                port: 587,
                secure: false,
                user: '',
                pass: '',
                from_address: ''
            });
        }
        res.json({
            configured: Boolean(smtp.host && smtp.user),
            host: smtp.host || '',
            port: smtp.port || 587,
            secure: Boolean(smtp.secure),
            user: smtp.user || '',
            pass: smtp.pass ? '********' : '',
            from_address: smtp.from_address || ''
        });
    } catch (e) {
        res.status(500).json({ error: 'SMTP ayarları alınamadı: ' + e.message });
    }
});

// SMTP Ayarlarını Kaydet (AES-256-GCM Şifrelemeli)
app.post('/api/smtp/config', authenticateToken, requireAdmin, async (req, res) => {
    try {
        if (!db) return res.status(500).json({ error: 'Veritabanı hazır değil.' });
        const { host, port, secure, user, pass, from_address } = req.body;

        const current = await getSmtpSettings();
        const now = new Date().toISOString();
        let finalPass = pass;
        if ((!pass || pass === '********') && current && current.pass) {
            finalPass = current.pass;
        } else if (pass) {
            finalPass = encryptSecret(pass.replace(/\s+/g, ''));
        }

        const cleanHost = host ? host.replace(/[\r\n\t]/g, '').trim() : '';
        const cleanUser = user ? user.replace(/[\r\n\t]/g, '').trim() : '';
        const cleanFrom = from_address ? from_address.replace(/[\r\n\t]/g, '').trim() : '';
        const cleanPort = Number(port) || 587;

        if (current) {
            await db.run(
                `UPDATE smtp_settings 
                 SET host = ?, port = ?, secure = ?, user = ?, pass = ?, from_address = ?, updated_at = ? 
                 WHERE id = 1`,
                [cleanHost, cleanPort, secure ? 1 : 0, cleanUser, finalPass, cleanFrom, now]
            );
        } else {
            await db.run(
                `INSERT INTO smtp_settings (id, host, port, secure, user, pass, from_address, created_at, updated_at) 
                 VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [cleanHost, cleanPort, secure ? 1 : 0, cleanUser, finalPass, cleanFrom, now, now]
            );
        }

        await logAuditEvent(req, 'SMTP_CONFIG_UPDATED', { host: cleanHost, user: cleanUser, port: cleanPort }, 'SUCCESS');
        res.json({ success: true, message: 'SMTP ayarları başarıyla kaydedildi.' });
    } catch (e) {
        res.status(500).json({ error: 'SMTP ayarları kaydedilemedi: ' + e.message });
    }
});

// Test E-Postası Gönder (Hız Sınırlamalı & CRLF Korumalı)
app.post('/api/smtp/test', authenticateToken, requireAdmin, smtpTestLimiter, async (req, res) => {
    try {
        const rawEmail = (req.body.toEmail || '').replace(/[\r\n\t]/g, '').trim();
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        if (!rawEmail || !emailRegex.test(rawEmail)) {
            return res.status(400).json({ error: 'Geçerli bir test alıcı e-posta adresi giriniz.' });
        }

        const smtp = await getSmtpSettings();
        if (!smtp || !smtp.host || !smtp.user) {
            return res.status(400).json({ error: 'SMTP ayarları henüz yapılandırılmamış.' });
        }

        const transporter = createMailTransporter(smtp);
        const rawFrom = smtp.from_address || `"OSGB Test" <${smtp.user}>`;
        const fromAddress = rawFrom.replace(/[\r\n\t]/g, '').trim();

        await transporter.sendMail({
            from: fromAddress,
            to: rawEmail,
            subject: 'OSGB ProFinans - SMTP Bağlantı Testi',
            html: `
                <div style="font-family: Arial, sans-serif; padding: 24px; color: #1e293b; background-color: #f8fafc; border-radius: 12px; border: 1px solid #e2e8f0; max-width: 500px;">
                    <h2 style="color: #059669; margin-top: 0;">✅ SMTP E-Posta Bağlantısı Başarılı!</h2>
                    <p style="font-size: 14px; line-height: 1.5;">Bu test mesajı, OSGB Fatura & Cari Yönetim Sisteminizin e-posta (SMTP) ayarlarının eksiksiz çalıştığını doğrulamaktadır.</p>
                    <p style="font-size: 12px; color: #64748b; margin-bottom: 0;">Tarih: ${new Date().toLocaleString('tr-TR')}</p>
                </div>
            `
        });

        res.json({ success: true, message: `Test e-postası başarıyla "${rawEmail}" adresine iletildi.` });
    } catch (e) {
        console.error('SMTP test hatası:', e);
        let errorMsg = e.message || 'Bilinmeyen hata';
        if (errorMsg.includes('534-5.7.9') || errorMsg.includes('Application-specific password required') || errorMsg.includes('InvalidSecondFactor')) {
            errorMsg = "Gmail Güvenlik Uyarısı (534-5.7.9): Standart hesap şifreniz yerine Google Hesabınızdan (myaccount.google.com/apppasswords) 16 haneli 'Uygulama Şifresi' oluşturup yapıştırmalısınız.";
        }
        res.status(500).json({ error: 'Test e-postası gönderilemedi: ' + errorMsg });
    }
});

// Mutabakat Verilerini Getir
app.get('/api/reconciliation/data', authenticateToken, async (req, res) => {
    try {
        if (!db) return res.status(500).json({ error: 'Veritabanı hazır değil.' });
        const period = req.query.period || new Date().toISOString().slice(0, 10);

        const mapRecRow = (r) => {
            let firmName = 'Bilinmeyen Firma';
            let firmEmail = '';
            let firmPhone = '';
            try {
                if (r.firm_data) {
                    const parsed = JSON.parse(r.firm_data);
                    firmName = parsed.name || firmName;
                    firmEmail = parsed.email || '';
                    firmPhone = parsed.phone || '';
                }
            } catch (_) {}

            return {
                id: r.id,
                firm_id: r.firm_id,
                firm_name: firmName,
                period: r.period,
                balance: r.balance,
                total_billed: r.total_billed,
                total_paid: r.total_paid,
                status: r.status,
                phone: r.phone || firmPhone,
                email: r.email || firmEmail,
                sent_channels: r.sent_channels || null,
                token: r.token,
                sent_at: r.sent_at,
                response_at: r.response_at,
                response_status: r.response_status,
                response_balance: r.response_balance,
                response_note: r.response_note,
                responder_name: r.responder_name || '',
                responder_title: r.responder_title || '',
                dispute_file_path: r.dispute_file_path || null,
                dispute_file_name: r.dispute_file_name || null,
                reminder_stage: r.reminder_stage || 'INITIAL',
                reminder_count: Number(r.reminder_count) || 0,
                client_ip: r.client_ip,
                created_at: r.created_at,
                updated_at: r.updated_at
            };
        };

        // 1. Seçilen tarihe/döneme ait kayıtlar
        const rows = await db.all(
            `SELECT r.*, f.data as firm_data 
             FROM reconciliations r 
             LEFT JOIN firms f ON r.firm_id = f.id 
             WHERE r.period = ? 
             ORDER BY r.firm_id ASC`,
            [period]
        );
        const items = rows.map(mapRecRow);

        // 2. Tarihten bağımsız, müşteri onayı bekleyen tüm kayıtlar (status = 'SENT')
        const pendingRows = await db.all(
            `SELECT r.*, f.data as firm_data 
             FROM reconciliations r 
             LEFT JOIN firms f ON r.firm_id = f.id 
             WHERE r.status = 'SENT' 
             ORDER BY r.sent_at DESC, r.updated_at DESC`
        );
        const pendingItems = pendingRows.map(mapRecRow);

        // 3. Tarihten bağımsız, müşteri tarafından onaylanmış (Mutabık) kayıtlar (status = 'APPROVED')
        const approvedRows = await db.all(
            `SELECT r.*, f.data as firm_data 
             FROM reconciliations r 
             LEFT JOIN firms f ON r.firm_id = f.id 
             WHERE r.status = 'APPROVED' 
             ORDER BY r.response_at DESC, r.period DESC`
        );

        // Tüm hareketlerden firmaların gerçek güncel (anlık) bakiyesini hesapla
        const allTransRows = await db.all("SELECT data FROM transactions");
        const currentFirmBalances = {};
        for (const trRow of allTransRows) {
            try {
                const t = JSON.parse(trRow.data);
                if (t.status && t.status !== 'APPROVED') continue;
                const fid = String(t.firmId);
                if (currentFirmBalances[fid] === undefined) currentFirmBalances[fid] = 0;
                const debt = (t.type === 'FATURA' || t.type === 'INVOICE') ? (Number(t.debt) || 0) : 0;
                const credit = Number(t.credit) || 0;
                currentFirmBalances[fid] += (debt - credit);
            } catch (_) {}
        }

        const seenApprovedFirms = new Set();
        const approvedItems = [];
        for (const r of approvedRows) {
            const item = mapRecRow(r);
            const fid = String(r.firm_id);
            item.current_balance = currentFirmBalances[fid] !== undefined ? currentFirmBalances[fid] : item.balance;
            item.is_latest = !seenApprovedFirms.has(fid);
            seenApprovedFirms.add(fid);
            approvedItems.push(item);
        }

        // 4. Tarihten bağımsız, müşteri tarafından fark bildirilmiş (İtiraz / Fark Var) tüm kayıtlar (status = 'DISPUTED')
        const disputedRows = await db.all(
            `SELECT r.*, f.data as firm_data 
             FROM reconciliations r 
             LEFT JOIN firms f ON r.firm_id = f.id 
             WHERE r.status = 'DISPUTED' 
             ORDER BY r.response_at DESC, r.updated_at DESC`
        );
        const disputedItems = disputedRows.map(mapRecRow);

        const stats = {
            total: items.length,
            sent: items.filter(i => i.status !== 'PENDING_SEND').length,
            approved: items.filter(i => i.status === 'APPROVED').length,
            allApprovedCount: approvedItems.filter(i => i.is_latest).length,
            disputed: disputedItems.length > 0 ? disputedItems.length : items.filter(i => i.status === 'DISPUTED').length,
            allDisputedCount: disputedItems.length,
            pending: items.filter(i => i.status === 'SENT').length,
            allPendingCount: pendingItems.length,
            hasPhone: items.filter(i => i.phone && i.phone.trim().length >= 10).length,
            hasEmail: items.filter(i => i.email && i.email.includes('@')).length,
            hasBoth: items.filter(i => (i.phone && i.phone.trim().length >= 10) && (i.email && i.email.includes('@'))).length,
            missingContact: items.filter(i => (!i.phone || i.phone.trim().length < 10) && (!i.email || !i.email.includes('@'))).length
        };

        res.json({ items, stats, pendingItems, approvedItems, disputedItems });
    } catch (e) {
        console.error('Mutabakat veri hatası:', e);
        res.status(500).json({ error: 'Mutabakat verileri alınamadı: ' + e.message });
    }
});

// Seçilen Dönem / Tarih İçin Tüm Firmaların Mutabakat Kayıtlarını Oluştur & Güncelle (O(Firms + Transactions))
async function prepareReconciliationsForPeriod(period) {
    if (!db || !period) return 0;
    const cutoffTime = !isNaN(Date.parse(period)) ? new Date(period + 'T23:59:59.999Z').getTime() : null;

    const [firmRows, allTransactionsRows, existingRows] = await Promise.all([
        db.all("SELECT id, data FROM firms"),
        db.all("SELECT data FROM transactions"),
        db.all("SELECT * FROM reconciliations WHERE period = ?", [period])
    ]);

    // Hareketleri firmId'ye göre tek geçişte grupla ve topla (N × M taramasını ortadan kaldır)
    const totalsByFirm = new Map();
    for (const r of allTransactionsRows) {
        let t;
        try { t = JSON.parse(r.data); } catch (_) { continue; }
        if (!t || !t.firmId) continue;
        if (t.status && t.status !== 'APPROVED') continue;
        if (cutoffTime && t.date) {
            const transTime = new Date(t.date).getTime();
            if (!isNaN(transTime) && transTime > cutoffTime) continue;
        }
        const key = String(t.firmId);
        let acc = totalsByFirm.get(key);
        if (!acc) {
            acc = { billed: 0, paid: 0 };
            totalsByFirm.set(key, acc);
        }
        if (t.type === 'FATURA' || t.type === 'INVOICE') {
            acc.billed += Number(t.debt) || 0;
        }
        acc.paid += Number(t.credit) || 0;
    }

    const existingByFirm = new Map();
    for (const er of existingRows) {
        existingByFirm.set(String(er.firm_id), er);
    }

    const now = new Date().toISOString();
    let upsertedCount = 0;

    let txStarted = false;
    let delStmt = null;
    let updStmt = null;
    let insStmt = null;
    try {
        await db.run('BEGIN IMMEDIATE TRANSACTION');
        txStarted = true;

        delStmt = await db.prepare("DELETE FROM reconciliations WHERE id = ?");
        updStmt = await db.prepare(
            `UPDATE reconciliations
             SET balance = ?, total_billed = ?, total_paid = ?, phone = ?, email = ?, updated_at = ?
             WHERE id = ?`
        );
        insStmt = await db.prepare(
            `INSERT INTO reconciliations (
                id, firm_id, period, balance, total_billed, total_paid, status, phone, email, token, created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, 'PENDING_SEND', ?, ?, ?, ?, ?)`
        );

        for (const fRow of firmRows) {
            let firm = {};
            try { firm = JSON.parse(fRow.data); } catch (_) {}
            const firmId = String(fRow.id);
            const acc = totalsByFirm.get(firmId) || { billed: 0, paid: 0 };
            const totalBilled = acc.billed;
            const totalPaid = acc.paid;
            const balance = totalBilled - totalPaid;

            const existing = existingByFirm.get(firmId);

            // SADECE BORÇLU FİRMALAR (balance > 0.01 TL): Borcu olmayanlara mutabakat hazırlanmaz ve gönderilmez
            if (balance <= 0.01) {
                if (existing && (existing.status === 'PENDING_SEND' || existing.status === 'DRAFT')) {
                    await delStmt.run([existing.id]);
                }
                continue;
            }

            const phone = firm.phone || existing?.phone || '';
            const email = firm.email || existing?.email || '';

            if (existing) {
                if (existing.status !== 'APPROVED' && existing.status !== 'DISPUTED') {
                    await updStmt.run([balance, totalBilled, totalPaid, phone, email, now, existing.id]);
                }
            } else {
                const recId = 'rec_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6);
                const token = crypto.randomBytes(16).toString('hex');
                await insStmt.run([recId, firmId, period, balance, totalBilled, totalPaid, phone, email, token, now, now]);
            }
            upsertedCount++;
        }

        await delStmt.finalize(); delStmt = null;
        await updStmt.finalize(); updStmt = null;
        await insStmt.finalize(); insStmt = null;
        await db.run('COMMIT');
        txStarted = false;
        return upsertedCount;
    } catch (e) {
        if (delStmt) { try { await delStmt.finalize(); } catch (_) {} }
        if (updStmt) { try { await updStmt.finalize(); } catch (_) {} }
        if (insStmt) { try { await insStmt.finalize(); } catch (_) {} }
        if (txStarted) { try { await db.run('ROLLBACK'); } catch (_) {} }
        throw e;
    }
}

// Ortak Atomik Cari Mutabakat Arka Plan Kuyruğu Oluşturucu (Anti-Ban işçisine bağlı)
async function enqueueReconciliationBulkJob({ title, period, stage = 'INITIAL', recs = [] }) {
    if (!db || !Array.isArray(recs) || recs.length === 0) {
        return { jobId: null, job: null, eligibleCount: 0 };
    }

    const firmRows = await db.all("SELECT id, data FROM firms");
    const firmMap = new Map();
    for (const r of firmRows) {
        try { firmMap.set(String(r.id), JSON.parse(r.data)); } catch (_) {}
    }

    const eligibleRecs = [];
    for (const r of recs) {
        if ((Number(r.balance) || 0) <= 0.01) continue;
        const firm = firmMap.get(String(r.firm_id));
        const rawPhone = r.phone || firm?.phone || '';
        const rawEmail = String(r.email || firm?.email || '').trim();
        const hasPhone = Boolean(formatPhoneForWhatsApp(rawPhone));
        const hasEmail = rawEmail.includes('@');
        if (hasPhone || hasEmail) {
            eligibleRecs.push({
                ...r,
                _firmName: firm?.name || r.firm_name || r.firm_id,
                _channel: hasPhone && hasEmail ? 'both' : (hasPhone ? 'whatsapp' : 'email'),
                _phone: rawPhone,
                _email: rawEmail
            });
        }
    }

    if (eligibleRecs.length === 0) {
        return { jobId: null, job: null, eligibleCount: 0 };
    }

    const jobId = `rc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const stageLabel = stage === 'REMINDER_1' ? '1. Hatırlatma' : (stage === 'REMINDER_2' ? '2. Hatırlatma' : (stage === 'FINAL_NOTICE' ? 'Son Uyarı' : 'İlk Gönderim'));
    const safeTitle = title || `Toplu Mutabakat (${period || ''} • ${stageLabel})`;

    let txStarted = false;
    let insItemStmt = null;
    try {
        await db.run('BEGIN IMMEDIATE TRANSACTION');
        txStarted = true;

        await db.run(
            "INSERT INTO bulk_send_jobs (id, kind, title, status, period, stage, total_count, sent_count, failed_count, current_label) VALUES (?, 'RECONCILIATION', ?, 'RUNNING', ?, ?, ?, 0, 0, 'Başlatılıyor...')",
            [jobId, safeTitle, period || null, stage, eligibleRecs.length]
        );

        insItemStmt = await db.prepare(
            `INSERT INTO bulk_send_job_items
             (job_id, firm_id, firm_name, rec_id, channel, phone, email, status)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING')`
        );
        for (const rec of eligibleRecs) {
            await insItemStmt.run([jobId, rec.firm_id, rec._firmName, String(rec.id), rec._channel, rec._phone, rec._email]);
        }

        await insItemStmt.finalize();
        insItemStmt = null;
        await db.run('COMMIT');
        txStarted = false;
    } catch (e) {
        if (insItemStmt) { try { await insItemStmt.finalize(); } catch (_) {} }
        if (txStarted) { try { await db.run('ROLLBACK'); } catch (_) {} }
        throw e;
    }

    const job = await getBulkJobWithCounts(jobId);
    processBulkSendJob(jobId).catch(err => console.error('[Toplu Mutabakat] Arka plan hatası:', err));
    io.emit('bulk_job_progress', { job });

    return { jobId, job, eligibleCount: eligibleRecs.length };
}

// Mutabakat Listesini Tarihe/Döneme Göre Hesapla & Veritabanına Yaz
app.post('/api/reconciliation/prepare', authenticateToken, requireAdmin, async (req, res) => {
    try {
        if (!db) return res.status(500).json({ error: 'Veritabanı hazır değil.' });
        const { period } = req.body;
        if (!period) return res.status(400).json({ error: 'Mutabakat tarihi seçimi zorunludur.' });

        const upsertedCount = await prepareReconciliationsForPeriod(period);
        await logAuditEvent(req, 'RECONCILIATION_PREPARED', { period, count: upsertedCount }, 'SUCCESS');
        res.json({ success: true, count: upsertedCount });
    } catch (e) {
        console.error('Mutabakat hazırlama hatası:', e);
        res.status(500).json({ error: 'Mutabakat hazırlanamadı: ' + e.message });
    }
});

// İletişim Bilgilerini Güncelle (Telefon ve E-Posta)
app.post('/api/reconciliation/update-contact', authenticateToken, requireAdmin, async (req, res) => {
    try {
        if (!db) return res.status(500).json({ error: 'Veritabanı hazır değil.' });
        const { firmId, phone, email } = req.body;
        if (!firmId) return res.status(400).json({ error: 'Firma ID zorunludur.' });

        const cleanPhone = String(phone || '').trim();
        const cleanEmail = String(email || '').trim();

        // 1. Reconciliations tablosunu güncelle
        await db.run("UPDATE reconciliations SET phone = ?, email = ? WHERE firm_id = ?", [cleanPhone, cleanEmail, firmId]);

        // 2. Firms tablosundaki data JSON'ına da işle
        const firmRow = await db.get("SELECT data FROM firms WHERE id = ?", [firmId]);
        if (firmRow) {
            try {
                const fData = JSON.parse(firmRow.data);
                fData.phone = cleanPhone;
                fData.email = cleanEmail;
                await db.run("UPDATE firms SET data = ? WHERE id = ?", [JSON.stringify(fData), firmId]);
            } catch (_) {}
        }

        io.emit('db_updated');
        res.json({ success: true, message: 'İletişim bilgileri başarıyla güncellendi.' });
    } catch (e) {
        res.status(500).json({ error: 'İletişim bilgileri güncellenemedi: ' + e.message });
    }
});

// Toplu Firma İletişim Bilgilerini Güncelle (Atomik Tek Transaction)
app.post('/api/reconciliation/bulk-update-contacts', authenticateToken, async (req, res) => {
    let txStarted = false;
    let updRecStmt = null;
    let selFirmStmt = null;
    let updFirmStmt = null;
    try {
        if (!db) return res.status(500).json({ error: 'Veritabanı hazır değil.' });
        const { updates } = req.body;
        if (!Array.isArray(updates) || updates.length === 0) {
            return res.status(400).json({ error: 'Güncellenecek firma listesi boş.' });
        }

        let updatedCount = 0;
        await db.run('BEGIN IMMEDIATE TRANSACTION');
        txStarted = true;

        updRecStmt = await db.prepare("UPDATE reconciliations SET phone = ?, email = ? WHERE firm_id = ?");
        selFirmStmt = await db.prepare("SELECT data FROM firms WHERE id = ?");
        updFirmStmt = await db.prepare("UPDATE firms SET data = ? WHERE id = ?");

        for (const item of updates) {
            if (!item || !item.firmId) continue;
            const firmId = String(item.firmId).trim();
            const cleanPhone = String(item.phone || '').trim();
            const cleanEmail = String(item.email || '').trim();

            await updRecStmt.run([cleanPhone, cleanEmail, firmId]);

            const firmRow = await selFirmStmt.get([firmId]);
            if (firmRow) {
                try {
                    const fData = JSON.parse(firmRow.data);
                    fData.phone = cleanPhone;
                    fData.email = cleanEmail;
                    await updFirmStmt.run([JSON.stringify(fData), firmId]);
                    updatedCount++;
                } catch (_) {}
            }
        }

        await updRecStmt.finalize(); updRecStmt = null;
        await selFirmStmt.finalize(); selFirmStmt = null;
        await updFirmStmt.finalize(); updFirmStmt = null;
        await db.run('COMMIT');
        txStarted = false;

        io.emit('db_updated');
        res.json({ success: true, updatedCount, message: `${updatedCount} firmanın iletişim bilgileri güncellendi.` });
    } catch (e) {
        if (updRecStmt) { try { await updRecStmt.finalize(); } catch (_) {} }
        if (selFirmStmt) { try { await selFirmStmt.finalize(); } catch (_) {} }
        if (updFirmStmt) { try { await updFirmStmt.finalize(); } catch (_) {} }
        if (txStarted) { try { await db.run('ROLLBACK'); } catch (_) {} }
        console.error('Toplu iletişim güncelleme hatası:', e);
        res.status(500).json({ error: 'Toplu iletişim bilgileri güncellenemedi: ' + e.message });
    }
});

// Fiyat Teklifini WhatsApp ve/veya E-Posta ile PDF Ekli Gönder
// Sunucu Taraflı Fiyat Teklifi PDF Üreticisi (Tarayıcıyı hiç yormadan anında ~165 KB PDF üretir)
let cachedServerArialB64 = null;
let cachedServerLogoB64 = null;

function getServerArialBase64() {
    if (cachedServerArialB64) return cachedServerArialB64;
    const candidates = [
        path.join(__dirname, 'public', 'arialBase64.txt'),
        path.join(__dirname, 'build', 'arialBase64.txt')
    ];
    for (const p of candidates) {
        if (fs.existsSync(p)) {
            cachedServerArialB64 = fs.readFileSync(p, 'utf8').trim();
            return cachedServerArialB64;
        }
    }
    throw new Error('Arial font dosyası (arialBase64.txt) bulunamadı.');
}

function getServerCompanyLogoBase64() {
    if (cachedServerLogoB64 !== null) return cachedServerLogoB64;
    try {
        const logoTsPath = path.join(__dirname, 'src', 'assets', 'logoBase64.ts');
        if (fs.existsSync(logoTsPath)) {
            const raw = fs.readFileSync(logoTsPath, 'utf8');
            const m = /data:image\/[a-zA-Z+]+;base64,[A-Za-z0-9+/=]+/.exec(raw);
            cachedServerLogoB64 = m ? m[0] : '';
            return cachedServerLogoB64;
        }
    } catch (_) {}
    cachedServerLogoB64 = '';
    return cachedServerLogoB64;
}

function htmlToPlainParagraphs(html) {
    let text = String(html || '')
        .replace(/<\s*br\s*\/?\s*>/gi, '\n')
        .replace(/<\/\s*(p|div|li|h[1-6]|tr)\s*>/gi, '\n')
        .replace(/<[^>]+>/g, '')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;|&apos;/gi, "'");
    return text
        .split(/\r?\n/)
        .map(line => line.replace(/\s+/g, ' ').trim())
        .filter((line, idx, arr) => line !== '' || (idx > 0 && arr[idx - 1] !== ''));
}

function generateQuotePdfBufferOnServer({ firmName, quoteYear, introText, footerText, quote }) {
    const { jsPDF } = require('jspdf');
    require('jspdf-autotable');

    const safeName = String(firmName || '').trim();
    const yr = parseInt(quoteYear, 10) || (new Date().getFullYear() + 1);
    const q = quote || {};
    const curLimit = Number(q.currentBasePersonLimit) || 0;
    const newLimit = Number(q.newBasePersonLimit) || curLimit;
    const curBase = Number(q.currentBaseFee) || 0;
    const newBase = Number(q.newBaseFee) || 0;
    const curExtra = Number(q.currentExtraPersonFee) || 0;
    const newExtra = Number(q.newExtraPersonFee) || 0;

    const applyVars = (tpl) => String(tpl || '')
        .replace(/\{\{FIRMA_ADI\}\}/g, safeName)
        .replace(/\{\{YIL\}\}/g, String(yr))
        .replace(/\{\{ESKI_YIL\}\}/g, String(yr - 1));

    const doc = new jsPDF({ compress: true });
    doc.setProperties({
        author: 'Mehmet Emin Sezgin',
        creator: 'OSGB ProFinans — © 2026 Mehmet Emin Sezgin (PolyForm Noncommercial 1.0.0)',
        subject: 'OSGB Finans ve Fatura Çıktısı',
        title: `${yr} Yılı OSGB Fiyat Teklifi - ${safeName}`
    });

    const arialB64 = getServerArialBase64();
    doc.addFileToVFS('Arial.ttf', arialB64);
    doc.addFont('Arial.ttf', 'Arial', 'normal');
    doc.setFont('Arial', 'normal');

    let currentY = 15;
    const logoB64 = getServerCompanyLogoBase64();
    if (logoB64) {
        try {
            const imgProps = doc.getImageProperties(logoB64);
            const maxW = 40;
            let finalW = maxW;
            let finalH = (imgProps.height * maxW) / imgProps.width;
            if (finalH > 25) {
                finalH = 25;
                finalW = (imgProps.width * finalH) / imgProps.height;
            }
            doc.addImage(logoB64, 'PNG', 14, currentY, finalW, finalH, 'logo', 'FAST');
            currentY += finalH + 12;
        } catch (_) {
            currentY += 15;
        }
    } else {
        currentY += 10;
    }

    const today = new Date().toLocaleDateString('tr-TR');
    doc.setFontSize(11);
    doc.setTextColor(0, 0, 0);
    doc.text(`Tarih: ${today}`, 196, 25, { align: 'right' });

    const renderParagraphs = (rawHtml, fontSize = 10.5, lineGap = 5.4) => {
        doc.setFontSize(fontSize);
        doc.setTextColor(0, 0, 0);
        const lines = htmlToPlainParagraphs(applyVars(rawHtml));
        for (const p of lines) {
            if (!p) {
                currentY += lineGap * 0.65;
                continue;
            }
            const wrapped = doc.splitTextToSize(p, 182);
            for (const wl of wrapped) {
                if (currentY > 278) {
                    doc.addPage();
                    currentY = 18;
                    doc.setFont('Arial', 'normal');
                    doc.setFontSize(fontSize);
                }
                doc.text(wl, 14, currentY);
                currentY += lineGap;
            }
        }
    };

    renderParagraphs(introText, 10.5, 5.4);
    currentY += 6;

    doc.autoTable({
        startY: currentY,
        head: [['Kalem', 'Eski Değer / Fiyat', 'Yeni Değer / Fiyat']],
        body: [
            ['Taban Kişi Limiti', `${curLimit} Kişi`, `${newLimit} Kişi`],
            ['Taban Ücret (Aylık)', `${curBase.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL`, `${newBase.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL`],
            ['Ekstra Kişi Başı Ücret', `${curExtra.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL`, `${newExtra.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL`]
        ],
        styles: { font: 'Arial', fontStyle: 'normal', fontSize: 10.5, cellPadding: 4.5, textColor: [0, 0, 0], lineColor: [0, 0, 0], lineWidth: 0.15 },
        headStyles: { fillColor: [241, 245, 249], textColor: [0, 0, 0] },
        bodyStyles: { fillColor: [255, 255, 255] },
        margin: { left: 14, right: 14 },
        theme: 'grid'
    });

    currentY = (doc.lastAutoTable?.finalY || currentY + 30) + 10;
    renderParagraphs(footerText, 10, 5.2);

    return Buffer.from(doc.output('arraybuffer'));
}

// Ortak Teklif Gönderim Fonksiyonu (Hem anlık /api/quotes/send hem arka plan işçisi kullanır)
async function dispatchQuotePayload({ firmId, firmName, phone, email, channel = 'whatsapp', subject, message, pdfBuffer, fileName }) {
    const safeFileName = String(fileName || 'Fiyat_Teklifi.pdf').replace(/[^\w.-çğıöşüÇĞİÖŞÜ]/g, '_');
    const cleanPhone = String(phone || '').trim();
    const cleanEmail = String(email || '').trim();
    const sendWa = channel === 'whatsapp' || channel === 'both';
    const sendMail = channel === 'email' || channel === 'both';
    const sentChannels = [];
    const errors = [];

    if (!sendWa && !sendMail) {
        return { sentChannels, errors: ['En az bir gönderim kanalı (WhatsApp veya E-Posta) seçilmelidir.'] };
    }

    // 1. WhatsApp Gönderimi
    if (sendWa) {
        const formattedPhone = formatPhoneForWhatsApp(cleanPhone);
        if (!formattedPhone) {
            errors.push('WhatsApp: Geçerli bir telefon numarası girilmemiş.');
        } else if (!isWaConnected || !waSocket) {
            errors.push('WhatsApp: WhatsApp bağlı değil. Lütfen Cari Mutabakat ekranından QR kodu okutun.');
        } else {
            try {
                const jid = `${formattedPhone}@s.whatsapp.net`;
                const caption = String(message || `Sayın Yetkili, ${firmName || ''} firmasına ait fiyat teklifimiz ekte sunulmuştur.`).trim();
                await waSocket.sendMessage(jid, {
                    document: pdfBuffer,
                    mimetype: 'application/pdf',
                    fileName: safeFileName,
                    caption
                });
                sentChannels.push('WHATSAPP');
                await logOutgoingWhatsAppMessage({
                    firmId: firmId || null,
                    firmName: firmName || null,
                    phone: formattedPhone,
                    messageType: 'QUOTE',
                    content: caption,
                    mediaUrl: safeFileName,
                    mediaName: safeFileName,
                    system: 'fatura',
                    metadata: { type: 'QUOTE' }
                });
            } catch (waErr) {
                console.error('[Fiyat Teklifi WhatsApp] Hata:', waErr.message);
                errors.push(`WhatsApp: ${waErr.message}`);
            }
        }
    }

    // 2. E-Posta Gönderimi
    if (sendMail) {
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        if (!cleanEmail || !emailRegex.test(cleanEmail)) {
            errors.push('E-Posta: Geçerli bir e-posta adresi girilmemiş.');
        } else {
            try {
                const smtp = await getSmtpSettings();
                if (!smtp || !smtp.host || !smtp.user) {
                    throw new Error('SMTP sunucu ayarları yapılandırılmamış. Lütfen Cari Mutabakat > SMTP bölümünden ayarları kaydedin.');
                }
                const transporter = createMailTransporter(smtp);
                if (!transporter) {
                    throw new Error('SMTP bağlantısı kurulamadı.');
                }
                const mailSubject = String(subject || `${firmName || ''} - Fiyat Teklifi`).trim();
                const mailText = String(message || `Sayın Yetkili,\n\n${firmName || ''} firmasına ait fiyat teklifimiz ekte PDF olarak sunulmuştur.\n\nSaygılarımızla.`).trim();
                const mailHtml = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#1e293b;line-height:1.6;">${mailText.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br/>')}</div>`;

                await transporter.sendMail({
                    from: `"OSGB Finans & Teklif" <${(smtp.from_address || smtp.user).trim()}>`,
                    to: cleanEmail,
                    subject: mailSubject,
                    text: mailText,
                    html: mailHtml,
                    attachments: [
                        {
                            filename: safeFileName,
                            content: pdfBuffer,
                            contentType: 'application/pdf'
                        }
                    ]
                });
                sentChannels.push('EMAIL');
            } catch (mailErr) {
                console.error('[Fiyat Teklifi E-Posta] Hata:', mailErr.message);
                errors.push(`E-Posta: ${mailErr.message}`);
            }
        }
    }

    return { sentChannels, errors };
}

async function getBulkJobWithCounts(jobId) {
    if (!db || !jobId) return null;
    const job = await db.get("SELECT * FROM bulk_send_jobs WHERE id = ?", [jobId]);
    if (!job) return null;
    const stats = await db.get(
        `SELECT
            COUNT(*) AS total,
            SUM(CASE WHEN status = 'SENT' THEN 1 ELSE 0 END) AS sent,
            SUM(CASE WHEN status = 'FAILED' THEN 1 ELSE 0 END) AS failed,
            SUM(CASE WHEN status = 'PENDING' THEN 1 ELSE 0 END) AS pending
         FROM bulk_send_job_items WHERE job_id = ?`,
        [jobId]
    );
    return {
        ...job,
        total_count: Number(stats?.total ?? job.total_count) || 0,
        sent_count: Number(stats?.sent ?? job.sent_count) || 0,
        failed_count: Number(stats?.failed ?? job.failed_count) || 0,
        pending_count: Number(stats?.pending ?? 0) || 0
    };
}

// Akıllı WhatsApp Anti-Ban Koruması (Ayarlanabilir Hız Limiti, Parti Molası, Günlük Kota, Mesai Saati, E-Posta Önceliği)
const DEFAULT_WA_ANTIBAN_CONFIG = {
    enabled: true,
    minDelaySec: 25,
    maxDelaySec: 55,
    batchSize: 10,
    batchPauseMin: 5,
    dailyLimit: 35,
    workingHoursOnly: true,
    workStartHour: 9,
    workEndHour: 18,
    preferEmailFirst: false,
    varyText: true
};

function normalizeWaAntiBanConfig(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const clampInt = (v, min, max, fallback) => {
        const n = parseInt(v, 10);
        if (!Number.isFinite(n)) return fallback;
        return Math.min(max, Math.max(min, n));
    };
    const minDelaySec = clampInt(src.minDelaySec, 5, 300, DEFAULT_WA_ANTIBAN_CONFIG.minDelaySec);
    const maxDelaySec = Math.max(minDelaySec, clampInt(src.maxDelaySec, minDelaySec, 600, DEFAULT_WA_ANTIBAN_CONFIG.maxDelaySec));
    const workStartHour = clampInt(src.workStartHour, 0, 23, DEFAULT_WA_ANTIBAN_CONFIG.workStartHour);
    const workEndHour = Math.max(workStartHour + 1, clampInt(src.workEndHour, 1, 24, DEFAULT_WA_ANTIBAN_CONFIG.workEndHour));
    return {
        enabled: src.enabled !== false,
        minDelaySec,
        maxDelaySec,
        batchSize: clampInt(src.batchSize, 0, 100, DEFAULT_WA_ANTIBAN_CONFIG.batchSize),
        batchPauseMin: clampInt(src.batchPauseMin, 1, 60, DEFAULT_WA_ANTIBAN_CONFIG.batchPauseMin),
        dailyLimit: clampInt(src.dailyLimit, 1, 500, DEFAULT_WA_ANTIBAN_CONFIG.dailyLimit),
        workingHoursOnly: src.workingHoursOnly !== false,
        workStartHour,
        workEndHour,
        preferEmailFirst: src.preferEmailFirst === true,
        varyText: src.varyText !== false
    };
}

async function getWaAntiBanConfig() {
    if (!db) return { ...DEFAULT_WA_ANTIBAN_CONFIG };
    try {
        const row = await db.get("SELECT data FROM global_settings WHERE id = 1");
        if (!row?.data) return { ...DEFAULT_WA_ANTIBAN_CONFIG };
        const parsed = JSON.parse(row.data);
        return normalizeWaAntiBanConfig(parsed.waAntiBanConfig);
    } catch (_) {
        return { ...DEFAULT_WA_ANTIBAN_CONFIG };
    }
}

function getIstanbulTodayStr() {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/Istanbul',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).formatToParts(new Date());
    const map = {};
    for (const p of parts) map[p.type] = p.value;
    return `${map.year}-${map.month}-${map.day}`;
}

function getIstanbulCurrentHour() {
    const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Europe/Istanbul',
        hour: '2-digit',
        hour12: false
    }).formatToParts(new Date());
    const h = parts.find(p => p.type === 'hour')?.value || '12';
    return parseInt(h, 10) % 24;
}

function isWithinWorkingHours(cfg) {
    if (!cfg || !cfg.workingHoursOnly) return true;
    const hour = getIstanbulCurrentHour();
    return hour >= cfg.workStartHour && hour < cfg.workEndHour;
}

async function getTodayOutgoingWaCount() {
    if (!db) return 0;
    try {
        const today = getIstanbulTodayStr();
        const row = await db.get(
            "SELECT COUNT(*) AS cnt FROM whatsapp_messages WHERE direction = 'OUTGOING' AND system = 'fatura' AND substr(timestamp, 1, 10) = ?",
            [today]
        );
        return Number(row?.cnt) || 0;
    } catch (_) {
        return 0;
    }
}

const ANTIBAN_CLOSINGS = [
    'İyi çalışmalar dileriz.',
    'Bilgilerinize sunar, iyi günler dileriz.',
    'Herhangi bir sorunuz olursa bizimle iletişime geçebilirsiniz.',
    'Geri dönüşünüz için şimdiden teşekkür ederiz.',
    'Sağlıklı ve verimli çalışmalar dileriz.'
];

function applyAntiBanTextVariation(text, idx = 0) {
    const base = String(text || '').trim();
    const closing = ANTIBAN_CLOSINGS[Math.abs(parseInt(idx, 10) || 0) % ANTIBAN_CLOSINGS.length];
    const refCode = `${String((parseInt(idx, 10) || 0) + 1).padStart(2, '0')}${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
    return `${base}\n\n${closing}\n_Ref: ${refCode}_`;
}

async function sleepInterruptible(ms, jobId) {
    const totalMs = Math.max(0, Number(ms) || 0);
    const sliceMs = 1000;
    let elapsed = 0;
    while (elapsed < totalMs) {
        if (pausedBulkJobs.has(jobId)) return false;
        const step = Math.min(sliceMs, totalMs - elapsed);
        await new Promise(r => setTimeout(r, step));
        elapsed += step;
    }
    return !pausedBulkJobs.has(jobId);
}

// Arka Plan Toplu Gönderim İşçisi (Teklif & Mutabakat — Tarayıcı/Oturum bağımsız)
async function processBulkSendJob(jobId) {
    if (!db || !jobId || activeBulkJobWorkers.has(jobId)) return;
    activeBulkJobWorkers.add(jobId);
    pausedBulkJobs.delete(jobId);

    let waSentInRun = 0;
    let itemIndex = 0;

    try {
        while (true) {
            if (pausedBulkJobs.has(jobId)) {
                await db.run(
                    "UPDATE bulk_send_jobs SET status = 'PAUSED', current_label = '', updated_at = CURRENT_TIMESTAMP WHERE id = ?",
                    [jobId]
                );
                const pausedSnap = await getBulkJobWithCounts(jobId);
                io.emit('bulk_job_progress', { job: pausedSnap });
                break;
            }

            const job = await db.get("SELECT * FROM bulk_send_jobs WHERE id = ?", [jobId]);
            if (!job || job.status !== 'RUNNING') {
                break;
            }

            const item = await db.get(
                "SELECT * FROM bulk_send_job_items WHERE job_id = ? AND status = 'PENDING' ORDER BY id ASC LIMIT 1",
                [jobId]
            );

            if (!item) {
                const doneStats = await getBulkJobWithCounts(jobId);
                await db.run(
                    "UPDATE bulk_send_jobs SET status = 'COMPLETED', sent_count = ?, failed_count = ?, total_count = ?, current_label = '', updated_at = CURRENT_TIMESTAMP WHERE id = ?",
                    [doneStats.sent_count, doneStats.failed_count, doneStats.total_count, jobId]
                );
                if (job.kind === 'QUOTE' && doneStats.failed_count === 0) {
                    const jobDir = path.join(bulkQuotePdfsDir, jobId);
                    try { fs.rmSync(jobDir, { recursive: true, force: true }); } catch (_) {}
                }
                const finalSnap = await getBulkJobWithCounts(jobId);
                io.emit('bulk_job_progress', { job: finalSnap });
                console.log(`[Arka Plan Toplu Gönderim] Tamamlandı (${job.kind} / ${jobId}): ${finalSnap.sent_count} gönderildi, ${finalSnap.failed_count} hata.`);
                break;
            }

            const antiBan = await getWaAntiBanConfig();
            const mayUseWhatsApp = item.channel !== 'email' && !(antiBan.enabled && antiBan.preferEmailFirst && item.email && String(item.email).includes('@'));
            if (antiBan.enabled && mayUseWhatsApp) {
                if (antiBan.workingHoursOnly && !isWithinWorkingHours(antiBan)) {
                    const pauseMsg = `Mesai saatleri (${String(antiBan.workStartHour).padStart(2, '0')}:00-${String(antiBan.workEndHour).padStart(2, '0')}:00) dışında — mesai başlayınca devam edebilirsiniz.`;
                    await db.run(
                        "UPDATE bulk_send_jobs SET status = 'PAUSED', current_label = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
                        [pauseMsg, jobId]
                    );
                    io.emit('bulk_job_progress', { job: await getBulkJobWithCounts(jobId) });
                    break;
                }
                const todayWaCount = await getTodayOutgoingWaCount();
                if (todayWaCount >= antiBan.dailyLimit) {
                    const pauseMsg = `Günlük WhatsApp limiti (${todayWaCount}/${antiBan.dailyLimit}) doldu — yarın kaldığı yerden devam edebilirsiniz.`;
                    await db.run(
                        "UPDATE bulk_send_jobs SET status = 'PAUSED', current_label = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
                        [pauseMsg, jobId]
                    );
                    io.emit('bulk_job_progress', { job: await getBulkJobWithCounts(jobId) });
                    break;
                }
            }

            const chLabel = item.channel === 'email' ? 'E-Posta' : (item.channel === 'both' ? 'WP + Mail' : 'WhatsApp');
            await db.run(
                "UPDATE bulk_send_jobs SET current_label = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
                [`${item.firm_name || item.firm_id || ''} (${chLabel})`, jobId]
            );
            io.emit('bulk_job_progress', { job: await getBulkJobWithCounts(jobId) });

            let usedWhatsApp = false;
            try {
                if (job.kind === 'QUOTE') {
                    const qMeta = item.quote_meta ? JSON.parse(item.quote_meta) : {};
                    const qData = qMeta.quote || qMeta;
                    let pdfBuffer = null;
                    if (item.pdf_path && fs.existsSync(item.pdf_path)) {
                        pdfBuffer = fs.readFileSync(item.pdf_path);
                    } else {
                        pdfBuffer = generateQuotePdfBufferOnServer({
                            firmName: item.firm_name,
                            quoteYear: qMeta.quoteYear,
                            introText: qMeta.introText,
                            footerText: qMeta.footerText,
                            quote: qData
                        });
                    }
                    const effectiveChannel = (antiBan.enabled && antiBan.preferEmailFirst && item.email && String(item.email).includes('@'))
                        ? 'email'
                        : (item.channel || 'whatsapp');
                    const messageText = (antiBan.enabled && antiBan.varyText && effectiveChannel !== 'email')
                        ? applyAntiBanTextVariation(item.message, itemIndex)
                        : item.message;

                    const result = await dispatchQuotePayload({
                        firmId: item.firm_id,
                        firmName: item.firm_name,
                        phone: item.phone,
                        email: item.email,
                        channel: effectiveChannel,
                        subject: item.subject,
                        message: messageText,
                        pdfBuffer,
                        fileName: item.file_name || 'Fiyat_Teklifi.pdf'
                    });
                    if (result.sentChannels.length === 0) {
                        throw new Error(result.errors.join(' | ') || 'Teklif gönderilemedi.');
                    }
                    usedWhatsApp = result.sentChannels.includes('WHATSAPP');

                    // Firma teklif durumunu ve teklif tutarlarını SQLite'ta kalıcı olarak güncelle
                    if (item.firm_id) {
                        const firmRow = await db.get("SELECT data FROM firms WHERE id = ?", [item.firm_id]);
                        if (firmRow?.data) {
                            try {
                                const fData = JSON.parse(firmRow.data);
                                fData.quoteStatus = fData.quoteStatus === 'ONAYLANDI' ? 'ONAYLANDI' : 'ONAYDA';
                                if (qData.newBasePersonLimit !== undefined) fData.proposedBasePersonLimit = qData.newBasePersonLimit;
                                if (qData.newBaseFee !== undefined) fData.proposedBaseFee = qData.newBaseFee;
                                if (qData.newExtraPersonFee !== undefined) fData.proposedExtraPersonFee = qData.newExtraPersonFee;
                                await db.run("UPDATE firms SET data = ? WHERE id = ?", [JSON.stringify(fData), item.firm_id]);
                            } catch (_) {}
                        }
                    }

                    await db.run(
                        "UPDATE bulk_send_job_items SET status = 'SENT', error_msg = NULL, sent_at = ? WHERE id = ?",
                        [new Date().toISOString(), item.id]
                    );
                    if (item.pdf_path) {
                        try { fs.unlinkSync(item.pdf_path); } catch (_) {}
                    }
                    io.emit('db_updated');
                } else if (job.kind === 'RECONCILIATION') {
                    const rec = await db.get("SELECT * FROM reconciliations WHERE id = ?", [item.rec_id]);
                    if (!rec) throw new Error('Mutabakat kaydı bulunamadı.');
                    const result = await dispatchReconciliationItem(rec, null, job.stage || 'INITIAL', {
                        preferEmailFirst: antiBan.enabled && antiBan.preferEmailFirst,
                        varyText: antiBan.enabled && antiBan.varyText,
                        itemIndex
                    });
                    usedWhatsApp = result.sentChannels === 'WHATSAPP' || result.sentChannels === 'BOTH';
                    await db.run(
                        "UPDATE bulk_send_job_items SET status = 'SENT', error_msg = NULL, sent_at = ? WHERE id = ?",
                        [new Date().toISOString(), item.id]
                    );
                    const snap = await getBulkJobWithCounts(jobId);
                    io.emit('reconciliation_progress', {
                        current: snap.sent_count,
                        total: snap.total_count,
                        firmName: item.firm_name || '',
                        channel: result.sentChannels,
                        status: 'SUCCESS'
                    });
                    io.emit('db_updated');
                }
            } catch (itemErr) {
                console.error(`[Arka Plan Toplu Gönderim] Hata (${job.kind} / ${item.firm_name}):`, itemErr.message);
                await db.run(
                    "UPDATE bulk_send_job_items SET status = 'FAILED', error_msg = ? WHERE id = ?",
                    [String(itemErr.message || 'Gönderim hatası'), item.id]
                );
                await db.run(
                    "UPDATE bulk_send_jobs SET last_error = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
                    [`${item.firm_name || ''}: ${itemErr.message}`, jobId]
                );
            }

            itemIndex++;
            if (usedWhatsApp) waSentInRun++;

            const counts = await getBulkJobWithCounts(jobId);
            await db.run(
                "UPDATE bulk_send_jobs SET sent_count = ?, failed_count = ?, total_count = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
                [counts.sent_count, counts.failed_count, counts.total_count, jobId]
            );
            io.emit('bulk_job_progress', { job: counts });

            if (counts.pending_count > 0) {
                if (usedWhatsApp && antiBan.enabled) {
                    if (antiBan.batchSize > 0 && waSentInRun % antiBan.batchSize === 0) {
                        const pauseSec = antiBan.batchPauseMin * 60 + Math.floor(Math.random() * 61);
                        await db.run(
                            "UPDATE bulk_send_jobs SET current_label = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
                            [`Anti-Ban parti molası (~${Math.round(pauseSec / 60)} dk dinlenme)...`, jobId]
                        );
                        io.emit('bulk_job_progress', { job: await getBulkJobWithCounts(jobId) });
                        await sleepInterruptible(pauseSec * 1000, jobId);
                    } else {
                        const delaySec = Math.floor(Math.random() * (antiBan.maxDelaySec - antiBan.minDelaySec + 1)) + antiBan.minDelaySec;
                        await db.run(
                            "UPDATE bulk_send_jobs SET current_label = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
                            [`Anti-Ban güvenli bekleme (${delaySec} sn)...`, jobId]
                        );
                        io.emit('bulk_job_progress', { job: await getBulkJobWithCounts(jobId) });
                        await sleepInterruptible(delaySec * 1000, jobId);
                    }
                } else {
                    const delayMs = usedWhatsApp ? (Math.floor(Math.random() * 1000) + 2500) : 500;
                    await sleepInterruptible(delayMs, jobId);
                }
            }
        }
    } catch (workerErr) {
        console.error(`[Arka Plan Toplu Gönderim] İşçi hatası (${jobId}):`, workerErr.message);
    } finally {
        activeBulkJobWorkers.delete(jobId);
    }
}

// Akıllı WhatsApp Anti-Ban Ayar API'leri
app.get('/api/whatsapp/antiban-settings', authenticateToken, async (req, res) => {
    try {
        const config = await getWaAntiBanConfig();
        const todayWaSentCount = await getTodayOutgoingWaCount();
        res.json({
            config,
            todayWaSentCount,
            remainingToday: Math.max(0, config.dailyLimit - todayWaSentCount),
            withinWorkingHours: isWithinWorkingHours(config)
        });
    } catch (e) {
        res.status(500).json({ error: 'Anti-Ban ayarları alınamadı: ' + e.message });
    }
});

app.post('/api/whatsapp/antiban-settings', authenticateToken, async (req, res) => {
    try {
        if (!db) return res.status(500).json({ error: 'Veritabanı hazır değil.' });
        const normalized = normalizeWaAntiBanConfig(req.body?.config || req.body);
        const settingsRow = await db.get("SELECT data FROM global_settings WHERE id = 1");
        let globalSettings = {};
        try { if (settingsRow?.data) globalSettings = JSON.parse(settingsRow.data); } catch (_) {}
        globalSettings.waAntiBanConfig = normalized;
        await db.run("INSERT OR REPLACE INTO global_settings (id, data) VALUES (1, ?)", [JSON.stringify(globalSettings)]);
        await logAuditEvent(req, 'WA_ANTIBAN_SETTINGS_UPDATED', normalized, 'SUCCESS');
        io.emit('db_updated');
        const todayWaSentCount = await getTodayOutgoingWaCount();
        res.json({
            success: true,
            config: normalized,
            todayWaSentCount,
            remainingToday: Math.max(0, normalized.dailyLimit - todayWaSentCount),
            withinWorkingHours: isWithinWorkingHours(normalized),
            message: 'WhatsApp Anti-Ban koruma ayarları kaydedildi.'
        });
    } catch (e) {
        res.status(500).json({ error: 'Anti-Ban ayarları kaydedilemedi: ' + e.message });
    }
});

// Ortak Arka Plan Toplu Gönderim Kuyruk API'leri
app.get('/api/bulk-jobs/latest', authenticateToken, async (req, res) => {
    try {
        if (!db) return res.json({ job: null });
        const kind = String(req.query.kind || '').toUpperCase();
        if (!['QUOTE', 'RECONCILIATION'].includes(kind)) {
            return res.status(400).json({ error: 'Geçersiz kuyruk tipi.' });
        }
        const row = await db.get(
            "SELECT id FROM bulk_send_jobs WHERE kind = ? ORDER BY created_at DESC, rowid DESC LIMIT 1",
            [kind]
        );
        if (!row) return res.json({ job: null });
        res.json({ job: await getBulkJobWithCounts(row.id) });
    } catch (e) {
        res.status(500).json({ error: 'Kuyruk durumu alınamadı: ' + e.message });
    }
});

app.post('/api/bulk-jobs/:id/pause', authenticateToken, async (req, res) => {
    try {
        if (!db) return res.status(500).json({ error: 'Veritabanı hazır değil.' });
        const { id } = req.params;
        pausedBulkJobs.add(id);
        await db.run(
            "UPDATE bulk_send_jobs SET status = 'PAUSED', current_label = '', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status IN ('RUNNING', 'PREPARING')",
            [id]
        );
        const job = await getBulkJobWithCounts(id);
        if (!job) return res.status(404).json({ error: 'Kuyruk bulunamadı.' });
        io.emit('bulk_job_progress', { job });
        res.json({ success: true, job });
    } catch (e) {
        res.status(500).json({ error: 'Kuyruk durdurulamadı: ' + e.message });
    }
});

app.post('/api/bulk-jobs/:id/resume', authenticateToken, async (req, res) => {
    try {
        if (!db) return res.status(500).json({ error: 'Veritabanı hazır değil.' });
        const { id } = req.params;
        const retryFailed = req.body?.retryFailed !== false;
        const existing = await db.get("SELECT * FROM bulk_send_jobs WHERE id = ?", [id]);
        if (!existing) return res.status(404).json({ error: 'Kuyruk bulunamadı.' });

        if (retryFailed) {
            // Sadece FAILED kayıtları tekrar PENDING yapılır; SENT kayıtlar asla tekrar gönderilmez!
            await db.run(
                "UPDATE bulk_send_job_items SET status = 'PENDING', error_msg = NULL WHERE job_id = ? AND status = 'FAILED'",
                [id]
            );
        }
        const pendingRow = await db.get(
            "SELECT COUNT(*) AS cnt FROM bulk_send_job_items WHERE job_id = ? AND status = 'PENDING'",
            [id]
        );
        if (!pendingRow || Number(pendingRow.cnt) === 0) {
            return res.status(400).json({ error: 'Devam edilecek bekleyen veya hatalı kayıt kalmadı.' });
        }

        pausedBulkJobs.delete(id);
        await db.run(
            "UPDATE bulk_send_jobs SET status = 'RUNNING', updated_at = CURRENT_TIMESTAMP WHERE id = ?",
            [id]
        );
        const job = await getBulkJobWithCounts(id);
        processBulkSendJob(id).catch(err => console.error('[Bulk Resume Hata]:', err.message));
        io.emit('bulk_job_progress', { job });
        res.json({ success: true, job });
    } catch (e) {
        res.status(500).json({ error: 'Kuyruk devam ettirilemedi: ' + e.message });
    }
});

app.post('/api/bulk-jobs/:id/clear', authenticateToken, async (req, res) => {
    try {
        if (!db) return res.status(500).json({ error: 'Veritabanı hazır değil.' });
        const { id } = req.params;
        pausedBulkJobs.add(id);
        await db.run("DELETE FROM bulk_send_job_items WHERE job_id = ?", [id]);
        await db.run("DELETE FROM bulk_send_jobs WHERE id = ?", [id]);
        const jobDir = path.join(bulkQuotePdfsDir, id);
        try { fs.rmSync(jobDir, { recursive: true, force: true }); } catch (_) {}
        io.emit('bulk_job_progress', { job: null, clearedId: id });
        res.json({ success: true });
    } catch (e) {
        res.status(500).json({ error: 'Kuyruk temizlenemedi: ' + e.message });
    }
});

// Teklif Toplu Gönderim Kuyruğu (Tarayıcı kapansa da sunucu arka planda gönderir)
app.post('/api/quotes/bulk-queue/create', authenticateToken, async (req, res) => {
    try {
        if (!db) return res.status(500).json({ error: 'Veritabanı hazır değil.' });
        const jobId = `qt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const title = String(req.body?.title || 'Toplu Fiyat Teklifi Gönderimi').trim();
        const totalCount = Math.max(0, parseInt(req.body?.totalCount, 10) || 0);
        const jobDir = path.join(bulkQuotePdfsDir, jobId);
        fs.mkdirSync(jobDir, { recursive: true });

        await db.run(
            "INSERT INTO bulk_send_jobs (id, kind, title, status, total_count, sent_count, failed_count, current_label) VALUES (?, 'QUOTE', ?, 'PREPARING', ?, 0, 0, 'PDFler sunucuya aktarılıyor...')",
            [jobId, title, totalCount]
        );
        res.json({ success: true, jobId });
    } catch (e) {
        res.status(500).json({ error: 'Teklif kuyruğu oluşturulamadı: ' + e.message });
    }
});

app.post('/api/quotes/bulk-queue/:jobId/append', authenticateToken, async (req, res) => {
    try {
        if (!db) return res.status(500).json({ error: 'Veritabanı hazır değil.' });
        const { jobId } = req.params;
        const job = await db.get("SELECT * FROM bulk_send_jobs WHERE id = ? AND kind = 'QUOTE'", [jobId]);
        if (!job) return res.status(404).json({ error: 'Teklif kuyruğu bulunamadı.' });
        const items = Array.isArray(req.body?.items) ? req.body.items : [];
        if (items.length === 0) return res.status(400).json({ error: 'Eklenecek teklif yok.' });

        const jobDir = path.join(bulkQuotePdfsDir, jobId);
        if (!fs.existsSync(jobDir)) fs.mkdirSync(jobDir, { recursive: true });

        let added = 0;
        for (const it of items) {
            const cleanBase64 = String(it.pdfBase64 || '').includes(',')
                ? String(it.pdfBase64).split(',')[1]
                : String(it.pdfBase64 || '');
            const pdfBuffer = Buffer.from(cleanBase64, 'base64');
            if (!pdfBuffer || pdfBuffer.length < 100) continue;

            const safeName = String(it.fileName || 'Fiyat_Teklifi.pdf').replace(/[^\w.-çğıöşüÇĞİÖŞÜ]/g, '_');
            const diskFile = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}_${safeName}`;
            const pdfPath = path.join(jobDir, diskFile);
            fs.writeFileSync(pdfPath, pdfBuffer);

            await db.run(
                `INSERT INTO bulk_send_job_items
                 (job_id, firm_id, firm_name, channel, phone, email, subject, message, pdf_path, file_name, quote_meta, status)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING')`,
                [
                    jobId,
                    it.firmId || null,
                    String(it.firmName || ''),
                    it.channel || 'whatsapp',
                    String(it.phone || '').trim(),
                    String(it.email || '').trim(),
                    String(it.subject || ''),
                    String(it.message || ''),
                    pdfPath,
                    safeName,
                    JSON.stringify(it.quoteMeta || {})
                ]
            );
            added++;
        }

        const updatedJob = await getBulkJobWithCounts(jobId);
        await db.run(
            "UPDATE bulk_send_jobs SET total_count = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
            [updatedJob.total_count, jobId]
        );
        res.json({ success: true, added, job: updatedJob });
    } catch (e) {
        res.status(500).json({ error: 'Teklif kuyruğuna ekleme hatası: ' + e.message });
    }
});

// Doğrudan Hafif JSON ile Sunucu Taraflı Teklif Kuyruğu (PDF üretimi ve gönderim %100 sunucuda)
app.post('/api/quotes/bulk-queue/start-direct', authenticateToken, async (req, res) => {
    try {
        if (!db) return res.status(500).json({ error: 'Veritabanı hazır değil.' });
        const { title, quoteYear, introText, footerText, items } = req.body || {};
        if (!Array.isArray(items) || items.length === 0) {
            return res.status(400).json({ error: 'Gönderilecek teklif listesi boş.' });
        }

        const jobId = `qt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const yr = parseInt(quoteYear, 10) || (new Date().getFullYear() + 1);
        const safeTitle = String(title || `${yr} Yılı Toplu Fiyat Teklifi (${items.length} firma)`).trim();

        let txStarted = false;
        let insertItemStmt = null;
        try {
            await db.run('BEGIN IMMEDIATE TRANSACTION');
            txStarted = true;

            await db.run(
                "INSERT INTO bulk_send_jobs (id, kind, title, status, total_count, sent_count, failed_count, current_label) VALUES (?, 'QUOTE', ?, 'RUNNING', ?, 0, 0, 'Başlatılıyor...')",
                [jobId, safeTitle, items.length]
            );

            insertItemStmt = await db.prepare(
                `INSERT INTO bulk_send_job_items
                 (job_id, firm_id, firm_name, channel, phone, email, subject, message, pdf_path, file_name, quote_meta, status)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, 'PENDING')`
            );

            for (const it of items) {
                const safeName = String(it.fileName || `Teklif_${yr}_${it.firmName || 'Firma'}.pdf`).replace(/[^\w.-çğıöşüÇĞİÖŞÜ]/g, '_');
                const metaPayload = {
                    quoteYear: yr,
                    introText: String(introText || ''),
                    footerText: String(footerText || ''),
                    quote: it.quote || {}
                };
                await insertItemStmt.run([
                    jobId,
                    it.firmId || null,
                    String(it.firmName || ''),
                    it.channel || 'whatsapp',
                    String(it.phone || '').trim(),
                    String(it.email || '').trim(),
                    String(it.subject || ''),
                    String(it.message || ''),
                    safeName,
                    JSON.stringify(metaPayload)
                ]);
            }

            await insertItemStmt.finalize();
            insertItemStmt = null;
            await db.run('COMMIT');
            txStarted = false;
        } catch (txErr) {
            if (insertItemStmt) {
                try { await insertItemStmt.finalize(); } catch (_) {}
            }
            if (txStarted) {
                try { await db.run('ROLLBACK'); } catch (_) {}
            }
            throw txErr;
        }

        const job = await getBulkJobWithCounts(jobId);
        processBulkSendJob(jobId).catch(err => console.error('[Quote Bulk Direct Start Hata]:', err.message));
        io.emit('bulk_job_progress', { job });

        res.json({
            success: true,
            jobId,
            job,
            message: `${items.length} teklif anında sunucu arka plan kuyruğuna alındı. PDFler sunucuda üretilip gönderiliyor — tarayıcıyı kapatsanız bile devam eder.`
        });
    } catch (e) {
        res.status(500).json({ error: 'Teklif kuyruğu başlatılamadı: ' + e.message });
    }
});

app.post('/api/quotes/bulk-queue/:jobId/start', authenticateToken, async (req, res) => {
    try {
        if (!db) return res.status(500).json({ error: 'Veritabanı hazır değil.' });
        const { jobId } = req.params;
        const counts = await getBulkJobWithCounts(jobId);
        if (!counts) return res.status(404).json({ error: 'Teklif kuyruğu bulunamadı.' });
        if (counts.pending_count === 0) {
            return res.status(400).json({ error: 'Gönderilecek teklif bulunamadı.' });
        }

        pausedBulkJobs.delete(jobId);
        await db.run(
            "UPDATE bulk_send_jobs SET status = 'RUNNING', total_count = ?, current_label = 'Başlatılıyor...', updated_at = CURRENT_TIMESTAMP WHERE id = ?",
            [counts.total_count, jobId]
        );
        const job = await getBulkJobWithCounts(jobId);
        processBulkSendJob(jobId).catch(err => console.error('[Quote Bulk Start Hata]:', err.message));
        io.emit('bulk_job_progress', { job });
        res.json({ success: true, job, message: `${job.total_count} teklif arka plan kuyruğuna alındı.` });
    } catch (e) {
        res.status(500).json({ error: 'Teklif kuyruğu başlatılamadı: ' + e.message });
    }
});

app.post('/api/quotes/send', authenticateToken, async (req, res) => {
    try {
        const { firmId, firmName, phone, email, channel = 'whatsapp', subject, message, pdfBase64, fileName, saveContactToFirm } = req.body;
        if (!pdfBase64) {
            return res.status(400).json({ error: 'PDF verisi eksik.' });
        }

        const safeFileName = String(fileName || 'Fiyat_Teklifi.pdf').replace(/[^\w.-çğıöşüÇĞİÖŞÜ]/g, '_');
        const cleanBase64 = String(pdfBase64).includes(',') ? String(pdfBase64).split(',')[1] : String(pdfBase64);
        const pdfBuffer = Buffer.from(cleanBase64, 'base64');

        if (!pdfBuffer || pdfBuffer.length < 100) {
            return res.status(400).json({ error: 'Geçersiz PDF verisi.' });
        }

        const cleanPhone = String(phone || '').trim();
        const cleanEmail = String(email || '').trim();

        // İstenirse firma kartındaki telefon/e-posta bilgisini de güncelle
        if (saveContactToFirm && firmId && db) {
            const firmRow = await db.get("SELECT data FROM firms WHERE id = ?", [firmId]);
            if (firmRow) {
                try {
                    const fData = JSON.parse(firmRow.data);
                    if (cleanPhone) fData.phone = cleanPhone;
                    if (cleanEmail) fData.email = cleanEmail;
                    await db.run("UPDATE firms SET data = ? WHERE id = ?", [JSON.stringify(fData), firmId]);
                    await db.run(
                        "UPDATE reconciliations SET phone = COALESCE(NULLIF(?, ''), phone), email = COALESCE(NULLIF(?, ''), email) WHERE firm_id = ?",
                        [cleanPhone, cleanEmail, firmId]
                    );
                    io.emit('db_updated');
                } catch (_) {}
            }
        }

        const { sentChannels, errors } = await dispatchQuotePayload({
            firmId, firmName, phone: cleanPhone, email: cleanEmail, channel, subject, message, pdfBuffer, fileName: safeFileName
        });

        if (sentChannels.length === 0) {
            return res.status(400).json({ error: errors.join(' | ') || 'Teklif gönderilemedi.', errors });
        }

        res.json({
            success: true,
            sentChannels,
            errors,
            message: `${sentChannels.map(c => c === 'WHATSAPP' ? 'WhatsApp' : 'E-Posta').join(' ve ')} ile gönderildi.${errors.length ? ' (Uyarı: ' + errors.join(' | ') + ')' : ''}`
        });
    } catch (e) {
        console.error('[Fiyat Teklifi Gönderim] Hata:', e);
        res.status(500).json({ error: 'Teklif gönderilirken hata oluştu: ' + e.message });
    }
});

// Yönetici Mutabakat Bildirim Ayarlarını Getir
app.get('/api/reconciliation/settings', authenticateToken, async (req, res) => {
    try {
        if (!db) return res.status(500).json({ error: 'Veritabanı hazır değil.' });
        const managerPhone = await getReconciliationManagerPhone();
        res.json({ managerPhone: managerPhone || '' });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// Yönetici Mutabakat Bildirim Ayarlarını Kaydet
app.post('/api/reconciliation/settings', authenticateToken, requireAdmin, async (req, res) => {
    try {
        if (!db) return res.status(500).json({ error: 'Veritabanı hazır değil.' });
        const { managerPhone } = req.body;
        const cleanPhone = String(managerPhone || '').trim();

        const settingsRow = await db.get("SELECT data FROM global_settings WHERE id = 1");
        let globalSettings = {};
        try { if (settingsRow?.data) globalSettings = JSON.parse(settingsRow.data); } catch (_) {}

        globalSettings.reconciliationManagerPhone = cleanPhone;
        globalSettings.managerPhone = cleanPhone;

        await db.run("INSERT OR REPLACE INTO global_settings (id, data) VALUES (1, ?)", [JSON.stringify(globalSettings)]);
        await logAuditEvent(req, 'RECONCILIATION_SETTINGS_UPDATED', { managerPhone: cleanPhone }, 'SUCCESS');
        io.emit('db_updated');
        res.json({ success: true, managerPhone: cleanPhone });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// Yöneticiye Test Bildirimi Gönder
app.post('/api/reconciliation/test-manager-notification', authenticateToken, requireAdmin, async (req, res) => {
    try {
        if (!isWaConnected || !waSocket) {
            return res.status(400).json({ error: 'WhatsApp servisi bağlı değil. Lütfen önce QR kod ile WhatsApp bağlayınız.' });
        }
        const { managerPhone } = req.body;
        const rawPhone = managerPhone || await getReconciliationManagerPhone();
        const targetPhone = formatPhoneForWhatsApp(rawPhone);
        if (!targetPhone) {
            return res.status(400).json({ error: 'Lütfen geçerli bir yönetici telefon numarası giriniz (örn: 05xxxxxxxxx).' });
        }

        const testMsg = 
            `🔔 *OSGB MUTABAKAT YÖNETİCİ BİLDİRİM TESTİ*\n` +
            `━━━━━━━━━━━━━━━━━━━━━\n` +
            `Sayın Yönetici,\n` +
            `Bu bir test bildirimidir. Şirketinizin WhatsApp hattı başarıyla bağlanmış olup, müşterileriniz mutabakatı onayladığında veya itiraz/fark bildirdiğinde tüm detaylar anlık olarak bu numaranıza iletilecektir.\n\n` +
            `✅ *Sistem Durumu:* Aktif & Bağlı\n` +
            `⏰ *Tarih:* ${new Date().toLocaleString('tr-TR')}\n` +
            `━━━━━━━━━━━━━━━━━━━━━\n` +
            `_OSGB Finans Otomasyon Servisi_`;

        const jid = `${targetPhone}@s.whatsapp.net`;
        await waSocket.sendMessage(jid, { text: testMsg });

        res.json({ success: true, message: `Test bildirimi başarıyla "${targetPhone}" numarasına iletildi.` });
    } catch (e) {
        console.error('Test yönetici bildirimi hatası:', e);
        res.status(500).json({ error: 'Test mesajı iletilemedi: ' + e.message });
    }
});

// Eski Telefon Numarası Güncelle (Geriye Dönük Uyumluluk)
app.post('/api/reconciliation/update-phone', authenticateToken, requireAdmin, async (req, res) => {
    try {
        if (!db) return res.status(500).json({ error: 'Veritabanı hazır değil.' });
        const { firmId, phone } = req.body;
        if (!firmId) return res.status(400).json({ error: 'Firma ID zorunludur.' });

        const cleanPhone = String(phone || '').trim();
        await db.run("UPDATE reconciliations SET phone = ? WHERE firm_id = ?", [cleanPhone, firmId]);

        const firmRow = await db.get("SELECT data FROM firms WHERE id = ?", [firmId]);
        if (firmRow) {
            try {
                const fData = JSON.parse(firmRow.data);
                fData.phone = cleanPhone;
                await db.run("UPDATE firms SET data = ? WHERE id = ?", [JSON.stringify(fData), firmId]);
            } catch (_) {}
        }

        io.emit('db_updated');
        res.json({ success: true });
    } catch (e) {
        res.status(500).json({ error: 'Telefon güncellenemedi: ' + e.message });
    }
});

// Tekli Çoklu Kanal Gönderimi (WhatsApp / E-Posta / İkisi Birden)
app.post('/api/reconciliation/send-single', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const { reconciliationId, stage = 'INITIAL', force = false } = req.body;
        const rec = await db.get("SELECT * FROM reconciliations WHERE id = ?", [reconciliationId]);
        if (!rec) return res.status(404).json({ error: 'Mutabakat kaydı bulunamadı.' });
        if ((Number(rec.balance) || 0) <= 0.01) {
            return res.status(400).json({ error: 'Bu firmanın borcu bulunmadığı için (bakiye ≤ 0 TL) mutabakat gönderilmez.' });
        }

        if (stage === 'INITIAL' && !force) {
            const check = validateInitialSendDate(rec.period);
            if (check.isTooEarly) {
                return res.status(400).json({
                    isTooEarly: true,
                    error: check.warningMessage,
                    recommendedDate: check.recommendedDate,
                    canForce: true
                });
            }
        }

        const result = await dispatchReconciliationItem(rec, req, stage);

        let msg = 'Mutabakat mektubu başarıyla iletildi.';
        if (result.sentChannels === 'BOTH') {
            msg = 'Mutabakat mektubu hem WhatsApp hem de E-Posta üzerinden başarıyla iletildi.';
        } else if (result.sentChannels === 'WHATSAPP') {
            msg = 'Mutabakat mektubu WhatsApp üzerinden başarıyla iletildi.';
        } else if (result.sentChannels === 'EMAIL') {
            msg = 'Mutabakat mektubu E-Posta ile başarıyla iletildi.';
        }

        if (result.warnings) {
            msg += ` (Uyarı: ${result.warnings})`;
        }

        res.json({ success: true, message: msg, result });
    } catch (e) {
        console.error('Tekli gönderim hatası:', e);
        res.status(500).json({ error: e.message || 'Gönderim hatası oluştu.' });
    }
});

// Toplu Çoklu Kanal Gönderimi (Kalıcı Arka Plan Kuyruğu — Tarayıcı kapansa da devam eder)
app.post('/api/reconciliation/send-batch', authenticateToken, async (req, res) => {
    try {
        const { period, firmIds, stage = 'INITIAL', force = false } = req.body;

        if (stage === 'INITIAL' && !force) {
            const check = validateInitialSendDate(period);
            if (check.isTooEarly) {
                return res.status(400).json({
                    isTooEarly: true,
                    error: check.warningMessage,
                    recommendedDate: check.recommendedDate,
                    canForce: true
                });
            }
        }

        let query = "SELECT * FROM reconciliations WHERE period = ?";
        let params = [period];

        if (Array.isArray(firmIds) && firmIds.length > 0) {
            query += ` AND firm_id IN (${firmIds.map(() => '?').join(',')})`;
            params.push(...firmIds);
        }

        const recs = await db.all(query, params);

        const explicitSelection = Array.isArray(firmIds) && firmIds.length > 0;
        const candidateRecs = [];
        let skippedAlreadySent = 0;
        for (const r of recs) {
            if ((Number(r.balance) || 0) <= 0.01) continue;
            // Toplu gönderimde daha önce gönderilmiş veya yanıtlanmış firmalara tekrar gönderilmez
            if (!explicitSelection) {
                if (stage === 'INITIAL') {
                    if (r.sent_at || r.status === 'SENT' || r.response_status) {
                        skippedAlreadySent++;
                        continue;
                    }
                } else if (r.response_status) {
                    skippedAlreadySent++;
                    continue;
                }
            }
            candidateRecs.push(r);
        }

        const { jobId, job, eligibleCount } = await enqueueReconciliationBulkJob({
            period,
            stage,
            recs: candidateRecs
        });

        if (eligibleCount === 0) {
            return res.status(400).json({
                error: skippedAlreadySent > 0
                    ? `Gönderilecek yeni firma kalmadı (${skippedAlreadySent} firmaya daha önce gönderilmiş / yanıt alınmış).`
                    : 'Gönderilecek borçlu ve geçerli iletişim bilgisi (Telefon veya E-posta) bulunan firma bulunamadı.'
            });
        }

        res.json({
            success: true,
            total: eligibleCount,
            skippedAlreadySent,
            jobId,
            job,
            message: `${eligibleCount} firmaya arka plan mutabakat gönderimi başlatıldı.${skippedAlreadySent > 0 ? ` (${skippedAlreadySent} daha önce gönderilmiş firma atlandı)` : ''} Tarayıcıyı kapatsanız da gönderim devam eder.`
        });
    } catch (e) {
        console.error('Toplu gönderim başlatma hatası:', e);
        res.status(500).json({ error: 'Toplu gönderim başlatılamadı: ' + e.message });
    }
});

// Durumu Tamamen Sıfırla (Sıfırlanan firma tekrar toplu gönderime dahil edilebilir)
app.post('/api/reconciliation/reset/:id', authenticateToken, requireAdmin, async (req, res) => {
    try {
        if (!db) return res.status(500).json({ error: 'Veritabanı hazır değil.' });
        const { id } = req.params;
        const now = new Date().toISOString();
        await db.run(
            `UPDATE reconciliations
             SET status = 'PENDING_SEND',
                 sent_at = NULL,
                 sent_channels = NULL,
                 response_at = NULL,
                 response_status = NULL,
                 response_balance = NULL,
                 response_note = NULL,
                 responder_name = NULL,
                 responder_title = NULL,
                 dispute_file_path = NULL,
                 dispute_file_name = NULL,
                 reminder_stage = 'INITIAL',
                 reminder_count = 0,
                 updated_at = ?
             WHERE id = ?`,
            [now, id]
        );
        io.emit('db_updated');
        res.json({ success: true });
    } catch (e) {
        res.status(500).json({ error: 'Durum sıfırlanamadı: ' + e.message });
    }
});

// İtirazı Çözümle (Fark Bildirimini Kesinleştir ve Sisteme İşle)
app.post('/api/reconciliation/resolve-dispute', authenticateToken, requireAdmin, async (req, res) => {
    try {
        if (!db) return res.status(500).json({ error: 'Veritabanı hazır değil.' });
        const {
            id,
            resolutionType, // 'OURS_CORRECT' | 'CLIENT_CORRECT' | 'CUSTOM' | 'RESEND'
            resolutionNote = '',
            createAdjustmentTransaction = false,
            newBalance = null
        } = req.body;

        if (!id) return res.status(400).json({ error: 'Mutabakat ID zorunludur.' });

        const rec = await db.get("SELECT * FROM reconciliations WHERE id = ?", [id]);
        if (!rec) return res.status(404).json({ error: 'Mutabakat kaydı bulunamadı.' });

        const now = new Date().toISOString();
        const adminUser = req.user?.username || 'Yönetici';
        const firm = await getFirmById(rec.firm_id);
        const firmName = firm?.name || 'Firma';

        if (resolutionType === 'OURS_CORRECT') {
            // 1. BİZİM KAYIT DOĞRU: Müşteri kendi hatasını kabul etti veya atlanan fatura teyit edildi.
            const noteSuffix = `\n[Çözüm: ${adminUser} - Bizim Bakiye Doğru Kabul Edildi${resolutionNote ? ' | Not: ' + resolutionNote.trim() : ''}]`;
            const updatedNote = (rec.response_note ? rec.response_note : '') + noteSuffix;

            await db.run(
                `UPDATE reconciliations 
                 SET status = 'APPROVED', response_status = 'MUTABIK', response_note = ?, updated_at = ? 
                 WHERE id = ?`,
                [updatedNote, now, id]
            );

            await logAuditEvent(req, 'RECONCILIATION_DISPUTE_RESOLVED', {
                reconciliationId: id,
                firmId: rec.firm_id,
                type: 'OURS_CORRECT',
                balance: rec.balance,
                note: resolutionNote
            }, 'SUCCESS');

            io.emit('db_updated');
            return res.json({ 
                success: true, 
                message: `${firmName} mutabakatı kayıtlarımızdaki bakiye (${Number(rec.balance).toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL) ile onaylandı ve arşive kaldırıldı.` 
            });

        } else if (resolutionType === 'CLIENT_CORRECT' || resolutionType === 'CUSTOM') {
            // 2. MÜŞTERİ HAKLI veya ÖZEL BAKİYE: Bakiye müşterinin dediği tutara eşitleniyor
            const targetBalance = (resolutionType === 'CLIENT_CORRECT' && rec.response_balance !== null && rec.response_balance !== undefined)
                ? Number(rec.response_balance)
                : (newBalance !== null && newBalance !== undefined ? Number(newBalance) : Number(rec.balance));

            const oldBalance = Number(rec.balance) || 0;
            const diff = oldBalance - targetBalance; // Pozitif ise bizdeki borç fazlaydı (müşteriye tahsilat/alacak girilmeli)

            const noteSuffix = `\n[Çözüm: ${adminUser} - Müşteri Beyanı (${targetBalance.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL) Kabul Edildi${createAdjustmentTransaction ? ' (Düzeltme Kaydı Eklendi)' : ''}${resolutionNote ? ' | Not: ' + resolutionNote.trim() : ''}]`;
            const updatedNote = (rec.response_note ? rec.response_note : '') + noteSuffix;

            // Düzeltme hareketi ve mutabakat güncellemesi tek atomik transaction içinde yapılır
            let txStarted = false;
            try {
                await db.run('BEGIN IMMEDIATE TRANSACTION');
                txStarted = true;

                if (createAdjustmentTransaction && Math.abs(diff) >= 0.01) {
                    const trId = 'adj_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6);
                    const isClientDebtLower = diff > 0;
                    const transactionData = {
                        id: trId,
                        firmId: rec.firm_id,
                        date: now.slice(0, 10),
                        type: isClientDebtLower ? 'TAHSİLAT' : 'FATURA',
                        category: 'Mutabakat Düzeltmesi',
                        description: `Mutabakat Bakiye Düzeltme Kaydı (${formatPeriodDisplay(rec.period)}) - ${resolutionNote ? resolutionNote.trim() : 'Müşteri itirazı haklı bulundu ve bakiye eşitlendi'}`,
                        debt: isClientDebtLower ? 0 : Math.abs(diff),
                        credit: isClientDebtLower ? Math.abs(diff) : 0,
                        month: new Date().getMonth() + 1,
                        year: new Date().getFullYear(),
                        status: 'APPROVED',
                        createdAt: now
                    };
                    await db.run(
                        'INSERT OR REPLACE INTO transactions (id, firmId, data) VALUES (?, ?, ?)',
                        [trId, rec.firm_id, JSON.stringify(transactionData)]
                    );
                }

                await db.run(
                    `UPDATE reconciliations
                     SET balance = ?, status = 'APPROVED', response_status = 'MUTABIK', response_note = ?, updated_at = ?
                     WHERE id = ?`,
                    [targetBalance, updatedNote, now, id]
                );

                await db.run('COMMIT');
                txStarted = false;
            } catch (txErr) {
                if (txStarted) { try { await db.run('ROLLBACK'); } catch (_) {} }
                throw txErr;
            }

            await logAuditEvent(req, 'RECONCILIATION_DISPUTE_RESOLVED', {
                reconciliationId: id,
                firmId: rec.firm_id,
                type: 'CLIENT_CORRECT',
                oldBalance,
                newBalance: targetBalance,
                diff,
                adjustmentAdded: createAdjustmentTransaction,
                note: resolutionNote
            }, 'SUCCESS');

            io.emit('db_updated');
            return res.json({ 
                success: true, 
                message: `${firmName} mutabakatı müşterinin beyan ettiği bakiye (${targetBalance.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL) ile eşitlenip mutabık yapıldı ve arşive kaldırıldı.` 
            });

        } else if (resolutionType === 'RESEND') {
            // 3. DÜZELTİLDİ, YENİDEN ONAYA GÖNDER:
            let updatedBalance = rec.balance;
            if (newBalance !== null && newBalance !== undefined && !isNaN(Number(newBalance))) {
                updatedBalance = Number(newBalance);
            }

            await db.run(
                `UPDATE reconciliations 
                 SET balance = ?, status = 'SENT', response_status = NULL, response_balance = NULL, 
                     response_note = NULL, dispute_file_path = NULL, dispute_file_name = NULL,
                     sent_at = ?, updated_at = ? 
                 WHERE id = ?`,
                [updatedBalance, now, now, id]
            );

            // Güncel mutabakat mektubunu tekrar ilet (WhatsApp / E-Posta)
            const freshRec = await db.get("SELECT * FROM reconciliations WHERE id = ?", [id]);
            await dispatchReconciliationItem(freshRec, req, 'INITIAL');

            await logAuditEvent(req, 'RECONCILIATION_DISPUTE_RESENT', {
                reconciliationId: id,
                firmId: rec.firm_id,
                updatedBalance,
                note: resolutionNote
            }, 'SUCCESS');

            io.emit('db_updated');
            return res.json({ 
                success: true, 
                message: `${firmName} için bakiye güncellendi ve güncel mutabakat onay linki müşteriye tekrar gönderildi.` 
            });
        } else {
            return res.status(400).json({ error: 'Geçersiz çözüm tipi.' });
        }
    } catch (e) {
        console.error('İtiraz çözümleme hatası:', e);
        res.status(500).json({ error: 'İtiraz çözümlenemedi: ' + e.message });
    }
});

// =========================================================================
// MÜŞTERİ ONLİNE MUTABAKAT ONAY VE İNCELEME SAYFASI (PUBLIC)
// =========================================================================

// Güvenli Token Doğrulama Formatı (32 Karakter Hex)
const RECONCILIATION_TOKEN_REGEX = /^[a-fA-F0-9]{32}$/;

// Müşteri PDF İndirme (Public / Token Korumalı)
app.get('/mutabakat/:token/pdf', async (req, res) => {
    try {
        if (!db) return res.status(500).send('Veritabanı hazır değil.');
        const { token } = req.params;
        if (!token || !RECONCILIATION_TOKEN_REGEX.test(token)) {
            return res.status(400).send('Geçersiz mutabakat bağlantısı formatı.');
        }

        const rec = await db.get("SELECT * FROM reconciliations WHERE token = ?", [token]);
        if (!rec) return res.status(404).send('Geçersiz veya süresi dolmuş mutabakat bağlantısı.');

        const firm = await getFirmById(rec.firm_id);
        if (!firm) return res.status(404).send('Firma bilgisi bulunamadı.');

        const transactions = await getTransactionsForFirm(rec.firm_id, rec.period);
        const pdfBuffer = generateReconciliationPDF(firm, rec.period, rec.balance, rec.total_billed, rec.total_paid, transactions);
        const safeName = replaceTR(firm.name || 'Firma').replace(/[^a-zA-Z0-9_-]/g, '_');
        const filename = `${safeName}_Cari_Mutabakat_${rec.period}.pdf`;

        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
        res.send(pdfBuffer);
    } catch (e) {
        console.error('Mutabakat PDF hatası:', e);
        res.status(500).send('PDF belgesi oluşturulamadı.');
    }
});

// Müşteri Onay Yanıt API (Public / Token Korumalı / Katı Doğrulama)
app.post('/api/mutabakat/public-respond', async (req, res) => {
    try {
        if (!db) return res.status(500).json({ error: 'Veritabanı hazır değil.' });
        const { token, status, responseBalance, responseNote, responderName, responderTitle, disputeFile, disputeFileName } = req.body;
        
        if (!token || !RECONCILIATION_TOKEN_REGEX.test(token)) {
            return res.status(400).json({ error: 'Geçersiz mutabakat anahtarı formatı.' });
        }

        if (status !== 'MUTABIK' && status !== 'FARK_VAR') {
            return res.status(400).json({ error: 'Geçersiz mutabakat yanıt durumu.' });
        }

        // Yetkili Adı & Görevi Zorunlu Kontrolleri ve Temizleme
        const cleanName = responderName ? String(responderName).replace(/[\r\n\t]/g, ' ').trim() : '';
        const cleanTitle = responderTitle ? String(responderTitle).replace(/[\r\n\t]/g, ' ').trim() : '';
        if (!cleanName || cleanName.length < 2 || cleanName.length > 100) {
            return res.status(400).json({ error: 'Lütfen geçerli bir ad ve soyad giriniz (2 - 100 karakter).' });
        }
        if (!cleanTitle || cleanTitle.length < 2 || cleanTitle.length > 100) {
            return res.status(400).json({ error: 'Lütfen şirketteki görevinizi / unvanınızı giriniz (2 - 100 karakter).' });
        }

        let cleanNote = null;
        let cleanBalance = null;
        if (status === 'MUTABIK') {
            cleanNote = responseNote ? String(responseNote).replace(/[\r\t]/g, '').trim() : null;
            if (cleanNote && cleanNote.length > 1000) cleanNote = cleanNote.substring(0, 1000);
        } else if (status === 'FARK_VAR') {
            cleanNote = responseNote ? String(responseNote).replace(/[\r\t]/g, '').trim() : '';
            if (!cleanNote || cleanNote.length < 2 || cleanNote.length > 1000) {
                return res.status(400).json({ error: 'Lütfen farkın nedenini belirten bir açıklama giriniz (2 - 1000 karakter).' });
            }
            if (responseBalance !== undefined && responseBalance !== null && responseBalance !== '') {
                const num = Number(responseBalance);
                if (Number.isFinite(num) && Math.abs(num) <= 1e9) {
                    cleanBalance = num;
                }
            }
            if (!disputeFile || !disputeFileName) {
                return res.status(400).json({ error: 'Fark / itiraz bildirimlerinde firmanıza ait cari hesap ekstresi / muavin dökümü yüklenmesi zorunludur.' });
            }
        }

        const rec = await db.get("SELECT * FROM reconciliations WHERE token = ?", [token]);
        if (!rec) return res.status(404).json({ error: 'Geçersiz veya süresi dolmuş mutabakat bağlantısı.' });

        const firm = await getFirmById(rec.firm_id);

        // Onaylanmış mutabakatı değiştirilmeye karşı koruma
        if (rec.status === 'APPROVED') {
            return res.status(400).json({ error: 'Bu mutabakat daha önce resmi olarak onaylanmıştır ve üzerinde değişiklik yapılamaz.' });
        }

        let savedDisputeFilePath = null;
        let savedDisputeFileName = null;

        if (status === 'FARK_VAR') {
            try {
                let base64Data = String(disputeFile);
                if (base64Data.includes(',')) {
                    base64Data = base64Data.split(',')[1];
                }
                const fileBuf = Buffer.from(base64Data, 'base64');
                if (fileBuf.length > 15 * 1024 * 1024) {
                    return res.status(400).json({ error: 'Yüklenen ekstre belgesi 15MB boyut sınırını aşamaz.' });
                }
                const ext = path.extname(disputeFileName).toLowerCase();
                const allowedExts = ['.pdf', '.xlsx', '.xls', '.csv', '.png', '.jpg', '.jpeg', '.doc', '.docx'];
                if (!allowedExts.includes(ext)) {
                    return res.status(400).json({ error: 'Geçersiz dosya formatı. Lütfen PDF, Excel (.xlsx, .xls, .csv) veya görsel formatında bir belge yükleyiniz.' });
                }
                // İçerik (magic-bytes) doğrulaması: uzantı ile dosya başlığı eşleşmeli
                const isValidMagicBytes = (buf, extension) => {
                    if (!buf || buf.length < 4) return false;
                    if (extension === '.pdf') return buf.slice(0, 5).toString('ascii') === '%PDF-';
                    if (extension === '.png') return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47;
                    if (extension === '.jpg' || extension === '.jpeg') return buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF;
                    if (extension === '.xlsx' || extension === '.docx') return buf[0] === 0x50 && buf[1] === 0x4B && (buf[2] === 0x03 || buf[2] === 0x05);
                    if (extension === '.xls' || extension === '.doc') return buf[0] === 0xD0 && buf[1] === 0xCF && buf[2] === 0x11 && buf[3] === 0xE0;
                    if (extension === '.csv') return !buf.slice(0, Math.min(buf.length, 4096)).includes(0x00);
                    return false;
                };
                if (!isValidMagicBytes(fileBuf, ext)) {
                    return res.status(400).json({ error: 'Dosya içeriği seçilen uzantı ile uyuşmuyor. Lütfen geçerli bir belge yükleyiniz.' });
                }
                const safeOriginalName = path.basename(disputeFileName).replace(/[^a-zA-Z0-9._-]/g, '_');
                savedDisputeFileName = safeOriginalName;
                const diskFileName = `${token}_${Date.now()}_${safeOriginalName}`;
                savedDisputeFilePath = path.join(reconciliationFilesDir, diskFileName);
                fs.writeFileSync(savedDisputeFilePath, fileBuf);
                console.log('[Mutabakat Ekstre] Müşteri ekstresi başarıyla kaydedildi:', savedDisputeFilePath);
            } catch (fileErr) {
                console.error('[Mutabakat Ekstre Kayıt Hatası]:', fileErr.message);
                return res.status(400).json({ error: 'Yüklenen ekstre belgesi işlenemedi. Lütfen tekrar deneyiniz.' });
            }
            if (!savedDisputeFilePath) {
                return res.status(400).json({ error: 'Ekstre belgesi kaydedilemedi.' });
            }
        }

        const clientIp = req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'Bilinmiyor';
        const now = new Date().toISOString();

        const dbStatus = status === 'MUTABIK' ? 'APPROVED' : 'DISPUTED';

        await db.run(
            `UPDATE reconciliations 
             SET status = ?, response_status = ?, response_balance = ?, response_note = ?, 
                 responder_name = ?, responder_title = ?, response_at = ?, client_ip = ?, updated_at = ?,
                 dispute_file_path = COALESCE(?, dispute_file_path),
                 dispute_file_name = COALESCE(?, dispute_file_name)
             WHERE token = ?`,
            [dbStatus, status, cleanBalance, cleanNote, cleanName, cleanTitle, now, clientIp, now, savedDisputeFilePath, savedDisputeFileName, token]
        );

        io.emit('mutabakat_response_received', {
            token,
            status: dbStatus,
            firmId: rec.firm_id,
            responderName: cleanName,
            responderTitle: cleanTitle
        });

        // Yöneticiye anlık WhatsApp bildirimi ilet
        notifyManagerOnReconciliationResponse({
            rec,
            firm,
            dbStatus,
            status,
            cleanBalance,
            cleanNote,
            cleanName,
            cleanTitle,
            clientIp,
            req,
            disputeFileName: savedDisputeFileName,
            disputeFilePath: savedDisputeFilePath
        }).catch(err => console.error('[Yönetici Bildirimi Hatası]:', err));

        res.json({ success: true, message: 'Yanıtınız başarıyla kaydedildi. Teşekkür ederiz.' });
    } catch (e) {
        console.error('Müşteri mutabakat yanıt hatası:', e);
        res.status(500).json({ error: 'Yanıtınız kaydedilemedi: ' + e.message });
    }
});


// Müşterinin Yüklediği Karşı Ekstre / İtiraz Belgesini İndir / Görüntüle
app.get('/api/mutabakat/dispute-file/:token', async (req, res) => {
    try {
        if (!db) return res.status(500).send('Veritabanı hazır değil.');
        const { token } = req.params;
        if (!token || !RECONCILIATION_TOKEN_REGEX.test(token)) {
            return res.status(400).send('Geçersiz bağlantı formatı.');
        }

        const rec = await db.get("SELECT dispute_file_path, dispute_file_name FROM reconciliations WHERE token = ?", [token]);
        if (!rec || !rec.dispute_file_path || !fs.existsSync(rec.dispute_file_path)) {
            return res.status(404).send('Müşteriye ait ekstre veya itiraz belgesi bulunamadı.');
        }

        // Dizin aşımı (Path Traversal) koruması: Dosya yalnızca reconciliation_files klasöründe olabilir
        const resolvedBase = path.resolve(reconciliationFilesDir);
        const resolvedTarget = path.resolve(rec.dispute_file_path);
        if (!resolvedTarget.startsWith(resolvedBase + path.sep)) {
            return res.status(403).send('Yetkisiz dosya erişimi engellendi.');
        }

        const filename = path.basename(rec.dispute_file_name || 'karsi_ekstre');
        res.download(resolvedTarget, filename);
    } catch (e) {
        console.error('Ekstre belgesi getirme hatası:', e);
        res.status(500).send('Dosya indirilemedi.');
    }
});


// 4 Çeyrek Dönem Mutabakat Takvimini Getir
app.get('/api/reconciliation/schedules', authenticateToken, async (req, res) => {
    try {
        const year = parseInt(req.query.year, 10) || new Date().getFullYear();
        const customSchedules = await getSavedReconciliationSchedules();
        const schedules = getQuarterSchedules(year, customSchedules);
        res.json({ year, schedules, customSchedules });
    } catch (e) {
        res.status(500).json({ error: 'Takvim hesaplanamadı: ' + e.message });
    }
});

// 4 Çeyrek Dönem Özel Gönderim & Hatırlatma Tarihlerini Kaydet / Sıfırla
app.post('/api/reconciliation/schedules', authenticateToken, async (req, res) => {
    try {
        if (!db) return res.status(500).json({ error: 'Veritabanı hazır değil.' });
        const year = parseInt(req.body?.year, 10) || new Date().getFullYear();
        const reset = req.body?.reset === true;
        const incoming = req.body?.schedules;

        const settingsRow = await db.get("SELECT data FROM global_settings WHERE id = 1");
        let globalSettings = {};
        try { if (settingsRow?.data) globalSettings = JSON.parse(settingsRow.data); } catch (_) {}

        let savedSchedules = null;
        if (reset) {
            delete globalSettings.reconciliationSchedules;
        } else {
            if (!incoming || typeof incoming !== 'object') {
                return res.status(400).json({ error: 'Geçersiz takvim verisi.' });
            }
            const dateRe = /^\d{4}-\d{2}-\d{2}$/;
            const qKeys = ['Q1', 'Q2', 'Q3', 'Q4'];
            const fKeys = ['initial', 'reminder1', 'reminder2', 'reminder3'];
            savedSchedules = {};
            for (const qk of qKeys) {
                const qObj = incoming[qk] && typeof incoming[qk] === 'object' ? incoming[qk] : {};
                savedSchedules[qk] = {};
                for (const fk of fKeys) {
                    const val = String(qObj[fk] || '').trim();
                    if (val && !dateRe.test(val)) {
                        return res.status(400).json({ error: `${qk} kartında geçersiz tarih formatı (${val}). YYYY-AA-GG kullanın.` });
                    }
                    savedSchedules[qk][fk] = val;
                }
            }
            globalSettings.reconciliationSchedules = savedSchedules;
        }

        await db.run("INSERT OR REPLACE INTO global_settings (id, data) VALUES (1, ?)", [JSON.stringify(globalSettings)]);
        await logAuditEvent(req, 'RECONCILIATION_SCHEDULES_UPDATED', { reset, schedules: savedSchedules }, 'SUCCESS');
        io.emit('db_updated');

        res.json({
            success: true,
            year,
            customSchedules: savedSchedules,
            schedules: getQuarterSchedules(year, savedSchedules),
            message: reset ? 'Takvim tarihleri varsayılana sıfırlandı.' : 'Gönderim ve hatırlatma tarihleri kaydedildi.'
        });
    } catch (e) {
        res.status(500).json({ error: 'Takvim kaydedilemedi: ' + e.message });
    }
});

// --- CARİ MUTABAKAT OTOMATİK OTOPİLOT MOTORU ---
// 4 Çeyrek Dönem Takvimine (varsayılan veya kullanıcı ayarlı tarihler) göre
// tam otomatik ilk gönderim ve hatırlatmaları yönetir.
// Gönderim öncesinde bağlantı sorunu (WhatsApp/SMTP) varsa yetkililere Telegram'dan bildirim iletir.
// Otomatik gönderim (Otopilot) açık/kapalı ayarı
async function isReconciliationAutopilotEnabled() {
    if (!db) return true;
    try {
        const settingsRow = await db.get("SELECT data FROM global_settings WHERE id = 1");
        if (!settingsRow?.data) return true;
        const parsed = JSON.parse(settingsRow.data);
        return parsed.reconciliationAutopilotEnabled !== false;
    } catch (_) {
        return true;
    }
}

async function getSavedReconciliationSchedules() {
    if (!db) return null;
    try {
        const settingsRow = await db.get("SELECT data FROM global_settings WHERE id = 1");
        if (!settingsRow?.data) return null;
        const parsed = JSON.parse(settingsRow.data);
        return parsed.reconciliationSchedules && typeof parsed.reconciliationSchedules === 'object'
            ? parsed.reconciliationSchedules
            : null;
    } catch (_) {
        return null;
    }
}

async function runReconciliationAutopilot(forceCheck = false) {
    if (!db) return { success: false, reason: 'Veritabanı hazır değil.' };

    try {
        const autopilotEnabled = await isReconciliationAutopilotEnabled();
        if (!autopilotEnabled) {
            return {
                success: true,
                skipped: true,
                autopilotActive: false,
                message: 'Otomatik gönderim (Otopilot) kapalı durumda. Çalıştırmak için önce devreye alın.'
            };
        }

        const nowTR = new Date(new Date().toLocaleString("en-US", { timeZone: "Europe/Istanbul" }));
        const todayStr = nowTR.toISOString().slice(0, 10);
        const currentYear = nowTR.getFullYear();

        // Özel takvim ayarları varsa uygula (cari yıl ve bir önceki yıl Q4 takibi için)
        const customSchedules = await getSavedReconciliationSchedules();
        const allSchedules = [
            ...getQuarterSchedules(currentYear, customSchedules),
            ...getQuarterSchedules(currentYear - 1, customSchedules)
        ];

        // Bugün çalışması gereken aşamaları bul
        const matchingTasks = [];
        for (const q of allSchedules) {
            for (const st of q.stages) {
                if (st.adjustedDate && st.adjustedDate === todayStr) {
                    matchingTasks.push({ quarter: q, stage: st });
                }
            }
        }

        if (matchingTasks.length === 0 && !forceCheck) {
            return { success: true, message: 'Bugün için planlanmış bir otomatik mutabakat görevi yok.', today: todayStr };
        }

        const results = [];

        for (const task of matchingTasks) {
            const { quarter, stage } = task;
            const triggerKey = `${quarter.quarterKey}_${stage.stage}_${stage.adjustedDate}_${quarter.cutoffDate}`;

            // Daha önce bugün başarıyla çalıştırıldı mı?
            const existingLog = await db.get(
                "SELECT * FROM reconciliation_automation_logs WHERE trigger_key = ? AND status = 'SUCCESS'",
                [triggerKey]
            );
            if (existingLog && !forceCheck) {
                results.push({ triggerKey, status: 'SKIPPED_ALREADY_DONE' });
                continue;
            }

            // 1. ÖN KONTROL (PRE-FLIGHT HEALTH CHECK): WhatsApp & E-Posta (SMTP)
            const isWaHealthy = Boolean(isWaConnected && waSocket);
            const smtp = await getSmtpSettings();
            const isSmtpHealthy = Boolean(smtp && smtp.host && smtp.user);

            // Eğer WhatsApp veya SMTP'de sorun varsa Telegram üzerinden uyarı gönder!
            if (!isWaHealthy || !isSmtpHealthy) {
                const lastAlert = await db.get(
                    "SELECT executed_at FROM reconciliation_automation_logs WHERE trigger_key = ? AND status = 'WARNING_CONNECTION' ORDER BY id DESC LIMIT 1",
                    [triggerKey]
                );
                const canAlert = !lastAlert || (Date.now() - new Date(lastAlert.executed_at).getTime() > 4 * 60 * 60 * 1000);

                if (canAlert) {
                    const warnHtml = 
                        `⚠️ <b>[CARİ MUTABAKAT OTOPİLOT BAĞLANTI UYARISI]</b>\n` +
                        `━━━━━━━━━━━━━━━━━━━━━\n` +
                        `Bugün yapılması planlanan <b>${escapeTelegramHtml(quarter.quarterName)}</b> - <b>${escapeTelegramHtml(stage.name)}</b> mutabakat gönderimi için sistem bağlantı kontrolü yaptı:\n\n` +
                        `${isWaHealthy ? '✅ <b>WhatsApp Hattı:</b> Bağlı ve aktif\n' : '❌ <b>WhatsApp Hattı:</b> Bağlı değil! (Lütfen panele girip QR kod okutunuz)\n'}` +
                        `${isSmtpHealthy ? '✅ <b>E-Posta (SMTP):</b> Hazır\n' : '❌ <b>E-Posta (SMTP):</b> Sunucu ayarı eksik veya erişilemiyor!\n'}` +
                        `━━━━━━━━━━━━━━━━━━━━━\n` +
                        `⚠️ <i>Müşterilere eksik tebliğ yapılmaması adına otomatik gönderim bağlantı sağlanana kadar bekletilmektedir. Bağlantı kurulduğunda gönderim otomatik tamamlanacaktır.</i>`;
                    
                    await broadcastTelegramAdminAlert(warnHtml);
                    console.log(`[Otopilot] Bağlantı uyarısı Telegram üzerinden iletildi (${triggerKey}).`);
                }

                await db.run(
                    `INSERT OR REPLACE INTO reconciliation_automation_logs 
                     (trigger_key, period, stage, stage_name, target_date, executed_at, status, sent_count, details) 
                     VALUES (?, ?, ?, ?, ?, ?, 'WARNING_CONNECTION', 0, ?)`,
                    [triggerKey, quarter.cutoffDate, stage.stage, stage.name, stage.adjustedDate, new Date().toISOString(), `WhatsApp: ${isWaHealthy ? 'OK' : 'DISCONNECTED'} | SMTP: ${isSmtpHealthy ? 'OK' : 'MISSING'}`]
                );

                results.push({ triggerKey, status: 'WARNING_CONNECTION', reason: 'Bağlantı sorunları nedeniyle Telegram uyarısı gönderildi ve işlem beklemeye alındı.' });
                continue;
            }

            // 2. OTOMATİK HAZIRLIK VE ANTİ-BAN KUYRUĞUNA AKTARIM
            // Dönemin bakiyelerini otomatik hesapla/hazırla
            await prepareReconciliationsForPeriod(quarter.cutoffDate);

            let candidateList = [];
            if (stage.stage === 'INITIAL') {
                candidateList = await db.all(
                    `SELECT r.* FROM reconciliations r
                     WHERE r.period = ? AND r.balance > 0.01 AND (r.status IN ('PENDING_SEND', 'DRAFT') OR r.sent_at IS NULL)`,
                    [quarter.cutoffDate]
                );
            } else {
                candidateList = await db.all(
                    `SELECT r.* FROM reconciliations r
                     WHERE r.period = ? AND r.balance > 0.01 AND r.status = 'SENT' AND r.response_status IS NULL`,
                    [quarter.cutoffDate]
                );
            }

            const { jobId, eligibleCount } = await enqueueReconciliationBulkJob({
                title: `Otopilot: ${quarter.quarterName} • ${stage.name}`,
                period: quarter.cutoffDate,
                stage: stage.stage,
                recs: candidateList
            });

            const nowIso = new Date().toISOString();
            await db.run(
                `INSERT OR REPLACE INTO reconciliation_automation_logs
                 (trigger_key, period, stage, stage_name, target_date, executed_at, status, sent_count, details)
                 VALUES (?, ?, ?, ?, ?, ?, 'SUCCESS', ?, ?)`,
                [
                    triggerKey,
                    quarter.cutoffDate,
                    stage.stage,
                    stage.name,
                    stage.adjustedDate,
                    nowIso,
                    eligibleCount,
                    eligibleCount > 0
                        ? `Anti-Ban korumalı arka plan kuyruğuna alındı (jobId: ${jobId}).`
                        : 'Gönderilecek uygun firma bulunamadı.'
                ]
            );

            await logAuditEvent(null, 'RECONCILIATION_AUTOPILOT_TRIGGERED', {
                triggerKey,
                period: quarter.cutoffDate,
                stage: stage.stage,
                queuedCount: eligibleCount,
                jobId
            }, 'SUCCESS', 'SYSTEM_AUTOPILOT');

            results.push({ triggerKey, status: 'SUCCESS', queuedCount: eligibleCount, jobId });
        }

        return { success: true, today: todayStr, results };
    } catch (e) {
        console.error('[Cari Mutabakat Otopilot Hatası]:', e);
        return { success: false, error: e.message };
    }
}

// Otopilot Durum ve Takvim Bilgisi
app.get('/api/reconciliation/autopilot-status', authenticateToken, async (req, res) => {
    try {
        if (!db) return res.status(500).json({ error: 'Veritabanı hazır değil.' });

        const nowTR = new Date(new Date().toLocaleString("en-US", { timeZone: "Europe/Istanbul" }));
        const todayStr = nowTR.toISOString().slice(0, 10);
        const currentYear = nowTR.getFullYear();

        const customSchedules = await getSavedReconciliationSchedules();
        const allSchedules = [
            ...getQuarterSchedules(currentYear, customSchedules),
            ...getQuarterSchedules(currentYear + 1, customSchedules)
        ];

        // Gelecek tüm aktif görevleri topla ve en erken tarihe göre sırala
        const candidates = [];
        for (const q of allSchedules) {
            for (const st of q.stages) {
                if (st.adjustedDate && st.adjustedDate >= todayStr) {
                    candidates.push({ quarter: q, stage: st });
                }
            }
        }
        candidates.sort((a, b) => a.stage.adjustedDate.localeCompare(b.stage.adjustedDate));

        let nextEvent = null;
        if (candidates.length > 0) {
            const { quarter: q, stage: st } = candidates[0];
            const daysRemaining = Math.max(0, Math.ceil((new Date(st.adjustedDate + 'T00:00:00').getTime() - new Date(todayStr + 'T00:00:00').getTime()) / (1000 * 60 * 60 * 24)));
            nextEvent = {
                quarterKey: q.quarterKey,
                quarterName: q.quarterName,
                cutoffDate: q.cutoffDate,
                stage: st.stage,
                stageName: st.name,
                targetDate: st.adjustedDate,
                daysRemaining,
                isToday: st.adjustedDate === todayStr,
                ruleDesc: st.ruleDesc
            };
        }

        const isWaHealthy = Boolean(isWaConnected && waSocket);
        const smtp = await getSmtpSettings();
        const isSmtpHealthy = Boolean(smtp && smtp.host && smtp.user);
        const tgCfg = await db.get("SELECT bot_token, bot_username, is_active FROM telegram_config WHERE id = 1");
        const allowedUsers = await db.all("SELECT id FROM telegram_allowed_users");
        const managerPhone = await getReconciliationManagerPhone();

        const recentLogs = await db.all(
            "SELECT * FROM reconciliation_automation_logs ORDER BY id DESC LIMIT 15"
        );

        const autopilotEnabled = await isReconciliationAutopilotEnabled();

        res.json({
            autopilotActive: autopilotEnabled,
            today: todayStr,
            connections: {
                whatsapp: {
                    connected: isWaHealthy,
                    phoneNumber: isWaHealthy ? waUserPhone : null
                },
                smtp: {
                    configured: isSmtpHealthy,
                    host: smtp?.host || null,
                    user: smtp?.user || null
                },
                telegram: {
                    configured: Boolean(tgCfg && tgCfg.bot_token && tgCfg.is_active),
                    botUsername: tgCfg?.bot_username || null,
                    allowedUsersCount: allowedUsers?.length || 0
                },
                managerPhone: managerPhone || null
            },
            nextScheduledEvent: nextEvent,
            recentLogs: recentLogs || []
        });
    } catch (e) {
        console.error('Otopilot durum hatası:', e);
        res.status(500).json({ error: 'Otopilot durumu alınamadı: ' + e.message });
    }
});

// Otopilot Otomatik Gönderimi İptal Et / Devreye Al
app.post('/api/reconciliation/autopilot-toggle', authenticateToken, async (req, res) => {
    try {
        if (!db) return res.status(500).json({ error: 'Veritabanı hazır değil.' });
        const nextEnabled = req.body?.enabled === true || req.body?.enabled === 'true';

        const settingsRow = await db.get("SELECT data FROM global_settings WHERE id = 1");
        let globalSettings = {};
        try { if (settingsRow?.data) globalSettings = JSON.parse(settingsRow.data); } catch (_) {}

        globalSettings.reconciliationAutopilotEnabled = nextEnabled;
        await db.run("INSERT OR REPLACE INTO global_settings (id, data) VALUES (1, ?)", [JSON.stringify(globalSettings)]);
        await logAuditEvent(req, 'RECONCILIATION_AUTOPILOT_TOGGLED', { enabled: nextEnabled }, 'SUCCESS');
        io.emit('db_updated');

        res.json({
            success: true,
            autopilotActive: nextEnabled,
            message: nextEnabled
                ? 'Otomatik mutabakat gönderimi devreye alındı.'
                : 'Otomatik mutabakat gönderimi durduruldu (iptal edildi).'
        });
    } catch (e) {
        res.status(500).json({ error: 'Otopilot durumu değiştirilemedi: ' + e.message });
    }
});

// Otopilot Kontrolünü Elle / Anında Çalıştır (Test ve Tetikleme)
app.post('/api/reconciliation/autopilot-run-check', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const { force = false } = req.body;
        const result = await runReconciliationAutopilot(force);
        res.json(result);
    } catch (e) {
        res.status(500).json({ error: 'Otopilot kontrolü çalıştırılamadı: ' + e.message });
    }
});

// Aşamalı Şablon Önizleme (WhatsApp & E-Posta)
app.get('/api/reconciliation/template-preview', authenticateToken, (req, res) => {
    try {
        const { stage = 'INITIAL', period = '2026-09-30' } = req.query;
        const mockFirm = { name: 'ÖRNEK SANAYİ VE TİCARET A.Ş.' };
        const mockRec = { period, balance: 14500.00, token: 'ornek-mutabakat-anahtari' };
        const sampleUrl = `${getBaseUrl(req)}/mutabakat/${mockRec.token}`;

        const whatsappCaption = buildReconciliationCaption(mockFirm, mockRec, sampleUrl, stage);

        let emailSubject = `Cari Hesap Mutabakat Mektubu - ${formatPeriodDisplay(period)} - ${mockFirm.name}`;
        if (stage === 'REMINDER_1') emailSubject = `[HATIRLATMA] Cari Hesap Mutabakat Formu - ${formatPeriodDisplay(period)} - ${mockFirm.name}`;
        else if (stage === 'REMINDER_2') emailSubject = `[2. HATIRLATMA / ÖNEMLİ] Cari Hesap Mutabakatı - ${formatPeriodDisplay(period)} - ${mockFirm.name}`;
        else if (stage === 'FINAL_NOTICE') emailSubject = `[SON HATIRLATMA] Yasal Cari Hesap Mutabakatı - ${formatPeriodDisplay(period)} - ${mockFirm.name}`;

        res.json({
            stage,
            period,
            emailSubject,
            whatsappCaption
        });
    } catch (e) {
        res.status(500).json({ error: 'Önizleme oluşturulamadı: ' + e.message });
    }
});

// Toplu Onaylı Mutabakat PDF Arşivi (ZIP) İndir
app.get('/api/reconciliation/export-zip', authenticateToken, async (req, res) => {
    try {
        if (!db) return res.status(500).json({ error: 'Veritabanı hazır değil.' });
        const { period, status = 'APPROVED' } = req.query;

        let query = "SELECT r.*, f.data as firm_data FROM reconciliations r LEFT JOIN firms f ON r.firm_id = f.id WHERE 1=1";
        const params = [];

        if (status && status !== 'ALL') {
            query += " AND r.status = ?";
            params.push(status);
        }
        if (period) {
            query += " AND r.period = ?";
            params.push(period);
        }
        query += " ORDER BY r.period DESC, r.response_at DESC, r.firm_id ASC";

        const rows = await db.all(query, params);
        if (!rows || rows.length === 0) {
            return res.status(404).json({ error: 'Arşivlenecek mutabakat kaydı bulunamadı.' });
        }

        const safePeriod = period ? period.replace(/[^\w-]/g, '_') : 'Tumu';
        const zipFilename = `Onayli_Mutabakatlar_${safePeriod}_${new Date().toISOString().slice(0, 10)}.zip`;

        res.setHeader('Content-Type', 'application/zip');
        res.setHeader('Content-Disposition', `attachment; filename="${zipFilename}"`);

        const archive = archiver('zip', { zlib: { level: 9 } });

        archive.on('warning', (err) => {
            if (err.code === 'ENOENT') console.warn('ZIP warning:', err);
            else throw err;
        });

        archive.on('error', (err) => {
            console.error('ZIP archive generation error:', err);
            if (!res.headersSent) res.status(500).send({ error: err.message });
        });

        archive.pipe(res);

        const usedNames = new Set();
        for (const r of rows) {
            let firm = null;
            try {
                if (r.firm_data) firm = JSON.parse(r.firm_data);
            } catch (_) {}
            if (!firm) firm = { name: 'Firma_' + r.firm_id };

            const transactions = await getTransactionsForFirm(r.firm_id, r.period);
            const pdfBuffer = generateReconciliationPDF(firm, r.period, r.balance, r.total_billed, r.total_paid, transactions);
            const safeFirmName = replaceTR(firm.name || 'Firma').replace(/[^a-zA-Z0-9_-]/g, '_');
            
            let entryName = `${safeFirmName}_Mutabakat_${r.period}.pdf`;
            if (usedNames.has(entryName)) {
                entryName = `${safeFirmName}_Mutabakat_${r.period}_${r.token.slice(0, 6)}.pdf`;
            }
            usedNames.add(entryName);

            archive.append(pdfBuffer, { name: entryName });
        }

        await archive.finalize();
    } catch (e) {
        console.error('ZIP indirme hatası:', e);
        if (!res.headersSent) {
            res.status(500).json({ error: 'ZIP arşivi oluşturulamadı: ' + e.message });
        }
    }
});

// Müşteri Onayı Bekleyenlere Toplu & Akıllı Hatırlatma
app.post('/api/reconciliation/remind-pending', authenticateToken, requireAdmin, async (req, res) => {
    try {
        if (!db) return res.status(500).json({ error: 'Veritabanı hazır değil.' });
        const { reconciliationIds, minDays = 0, stage = 'REMINDER_1' } = req.body;

        let query = "SELECT * FROM reconciliations WHERE status = 'SENT' AND balance > 0.01";
        const params = [];

        if (Array.isArray(reconciliationIds) && reconciliationIds.length > 0) {
            query += ` AND id IN (${reconciliationIds.map(() => '?').join(',')})`;
            params.push(...reconciliationIds);
        }

        query += " ORDER BY sent_at ASC";
        const recs = await db.all(query, params);

        const nowMs = Date.now();
        const candidateRecs = [];
        for (const r of recs) {
            if (minDays > 0 && r.sent_at) {
                const days = Math.floor((nowMs - new Date(r.sent_at).getTime()) / (1000 * 60 * 60 * 24));
                if (days < minDays) continue;
            }
            candidateRecs.push(r);
        }

        const stageLabel = stage === 'REMINDER_1' ? '1. Hatırlatma' : (stage === 'REMINDER_2' ? '2. Hatırlatma' : (stage === 'FINAL_NOTICE' ? 'Son Uyarı' : 'Hatırlatma'));
        const { jobId, job, eligibleCount } = await enqueueReconciliationBulkJob({
            title: `Bekleyen Mutabakat ${stageLabel} (${candidateRecs.length} aday)`,
            period: candidateRecs[0]?.period || null,
            stage,
            recs: candidateRecs
        });

        if (eligibleCount === 0) {
            return res.status(400).json({ error: 'Hatırlatma gönderilecek uygun firma bulunamadı (Telefon/E-posta eksik veya bekleme süresi şartı sağlanmıyor).' });
        }

        res.json({
            success: true,
            totalEligible: eligibleCount,
            jobId,
            job,
            message: `${eligibleCount} onay bekleyen firma Anti-Ban korumalı arka plan kuyruğuna alındı. Tarayıcıyı kapatsanız da devam eder.`
        });
    } catch (e) {
        console.error('Toplu hatırlatma hatası:', e);
        res.status(500).json({ error: 'Hatırlatma başlatılamadı: ' + e.message });
    }
});

// Müşteri Landing Page (Mobil Uyumlu Onay Arayüzü)
app.get('/mutabakat/:token', async (req, res) => {
    try {
        if (!db) return res.status(500).send('Veritabanı hazır değil.');
        const { token } = req.params;
        if (!token || !RECONCILIATION_TOKEN_REGEX.test(token)) {
            return res.status(400).send('Geçersiz mutabakat bağlantısı formatı.');
        }

        const rec = await db.get("SELECT * FROM reconciliations WHERE token = ?", [token]);
        if (!rec) {
            return res.status(404).send(`
                <!DOCTYPE html>
                <html lang="tr">
                <head>
                    <meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
                    <title>Geçersiz Bağlantı | OSGB Mutabakat</title>
                    <script src="https://cdn.tailwindcss.com"></script>
                </head>
                <body class="bg-slate-950 text-slate-200 min-h-screen flex items-center justify-center p-4">
                    <div class="bg-slate-900 border border-slate-800 p-8 rounded-3xl max-w-md w-full text-center space-y-4 shadow-2xl">
                        <div class="w-16 h-16 rounded-full bg-rose-500/10 text-rose-500 flex items-center justify-center mx-auto text-2xl font-bold">✕</div>
                        <h1 class="text-xl font-bold text-white">Bağlantı Geçersiz</h1>
                        <p class="text-xs text-slate-400">Bu mutabakat bağlantısı süresi dolmuş veya hatalı olabilir. Lütfen şirket yetkiliniz ile iletişime geçiniz.</p>
                    </div>
                </body>
                </html>
            `);
        }

        const firm = await getFirmById(rec.firm_id);
        const firmName = escapeHtml(firm?.name || 'Değerli Müşterimiz');
        const periodStr = escapeHtml(formatPeriodDisplay(rec.period));
        const balanceNum = Number(rec.balance) || 0;
        const balanceFormatted = Math.abs(balanceNum).toLocaleString('tr-TR', { minimumFractionDigits: 2 });

        let bakiyeBadge = '';
        let bakiyeKutuClass = '';
        if (balanceNum > 0) {
            bakiyeBadge = 'BORÇLU (Şirketimize Ödenmesi Gereken)';
            bakiyeKutuClass = 'bg-rose-500/10 border-rose-500/30 text-rose-400';
        } else if (balanceNum < 0) {
            bakiyeBadge = 'ALACAKLI (Şirketimizden Alacağınız Bulunmaktadır)';
            bakiyeKutuClass = 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400';
        } else {
            bakiyeBadge = 'HESABIMIZ DENKTİR (Bakiye Yoktur)';
            bakiyeKutuClass = 'bg-slate-800 border-slate-700 text-slate-300';
        }

        const isApproved = rec.status === 'APPROVED';
        const isDisputed = rec.status === 'DISPUTED';
        const hasResponded = isApproved || isDisputed;

        res.send(`
            <!DOCTYPE html>
            <html lang="tr">
            <head>
                <meta charset="UTF-8">
                <meta name="viewport" content="width=device-width, initial-scale=1.0">
                <title>Cari Mutabakat Onayı | ${firmName}</title>
                <script src="https://cdn.tailwindcss.com"></script>
                <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap" rel="stylesheet">
                <style>
                    body { font-family: 'Plus Jakarta Sans', sans-serif; }
                </style>
            </head>
            <body class="bg-slate-950 text-slate-200 min-h-screen flex items-center justify-center p-3 sm:p-6">
                <div class="max-w-lg w-full bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 shadow-2xl space-y-6">
                    
                    <!-- Üst Logo ve Başlık -->
                    <div class="text-center space-y-2 pb-4 border-b border-slate-800">
                        <div class="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-blue-500/10 border border-blue-500/20 text-blue-400 text-xs font-semibold">
                            🛡️ OSGB ProFinans Cari Yönetimi
                        </div>
                        <h1 class="text-xl sm:text-2xl font-bold text-white tracking-tight">Cari Hesap Mutabakat Formu</h1>
                        <p class="text-xs text-slate-400">Resmi Muhasebe & Finans Mutabakat Bildirimi</p>
                    </div>

                    <!-- Müşteri ve Dönem Bilgisi -->
                    <div class="bg-slate-950/70 p-4 rounded-2xl border border-slate-800/80 space-y-2 text-xs">
                        <div class="flex justify-between items-center">
                            <span class="text-slate-400">Firma Unvanı:</span>
                            <span class="font-bold text-white text-right max-w-[260px] truncate">${firmName}</span>
                        </div>
                        <div class="flex justify-between items-center">
                            <span class="text-slate-400">Mutabakat Dönemi:</span>
                            <span class="font-bold text-slate-200">${periodStr} İtibariyle</span>
                        </div>
                        <div class="flex justify-between items-center">
                            <span class="text-slate-400">Tarih:</span>
                            <span class="text-slate-300">${new Date().toLocaleDateString('tr-TR')}</span>
                        </div>
                    </div>

                    <!-- Finansal Bakiye Göstergesi -->
                    <div class="border rounded-2xl p-5 text-center space-y-1 ${bakiyeKutuClass}">
                        <div class="text-xs font-semibold tracking-wider uppercase opacity-80">Kayıtlarımızdaki Bakiye</div>
                        <div class="text-3xl sm:text-4xl font-extrabold font-mono tracking-tight">${balanceFormatted} TL</div>
                        <div class="text-xs font-bold pt-1">${bakiyeBadge}</div>
                    </div>

                    <!-- PDF İncele Butonu -->
                    <div class="text-center">
                        <a href="/mutabakat/${token}/pdf" target="_blank" class="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold border border-slate-700 transition-colors shadow-sm">
                            📄 Cari Hesap Ekstresini ve Resmi Mektubu İncele (PDF)
                        </a>
                    </div>

                    <!-- Hukuki ve Mali Bilgilendirme -->
                    <div class="p-3.5 bg-slate-950/70 rounded-2xl border border-slate-800 text-[11px] text-slate-400 space-y-1">
                        <div class="font-bold text-slate-300 flex items-center gap-1.5">
                            <span>⚖️ Yasal Dayanak (6102 s. TTK m. 94 & 213 s. VUK)</span>
                        </div>
                        <p class="leading-relaxed">
                            İşbu mutabakat bildirimi Türk Ticaret Kanunu ve Vergi Usul Kanunu uyarınca düzenlenmiştir. Tebliğ tarihinden itibaren yasal 1 aylık süre içerisinde itiraz edilmeyen cari hesap bakiyeleri yasal olarak kesinleşmiş sayılır. Bildiriminiz yetkili adı, unvanı, zaman damgası ve IP bilgisiyle resmi delil niteliğinde kayıt altına alınmaktadır.
                        </p>
                    </div>

                    <!-- Onay Durum Alanı -->
                    <div id="actionContainer">
                        ${hasResponded ? `
                            <div class="p-5 rounded-2xl ${isApproved ? 'bg-emerald-500/10 border border-emerald-500/30 text-emerald-400' : 'bg-rose-500/10 border border-rose-500/30 text-rose-400'} text-center space-y-2">
                                <div class="text-3xl">${isApproved ? '✅' : '⚠️'}</div>
                                <div class="font-bold text-sm text-white">${isApproved ? 'Kayıtlarımız Mutabıktır (Onaylandı)' : 'Fark / İtiraz Bildirimi Yapıldı'}</div>
                                <div class="text-xs opacity-90">
                                    ${isApproved ? `Bu mutabakat <b>${escapeHtml(rec.responder_name || 'Yetkili')}</b> ${rec.responder_title ? `(${escapeHtml(rec.responder_title)})` : ''} tarafından ${new Date(rec.response_at).toLocaleString('tr-TR')} tarihinde onaylanmıştır.` : `İtiraz Bildiren: <b>${escapeHtml(rec.responder_name || 'Yetkili')}</b> ${rec.responder_title ? `(${escapeHtml(rec.responder_title)})` : ''}<br>İlettiğiniz not: "${escapeHtml(rec.response_note || '')}"`}
                                </div>
                            </div>
                        ` : `
                            <div class="space-y-4">
                                <div class="text-center text-xs text-slate-400">
                                    Lütfen yukarıdaki bakiye ve ekstreye göre mutabakat durumunuzu seçiniz:
                                </div>

                                <div class="grid grid-cols-1 sm:grid-cols-2 gap-3" id="mainChoiceButtons">
                                    <button type="button" onclick="showApprovalForm()" class="w-full py-3.5 px-4 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs sm:text-sm flex items-center justify-center gap-2 shadow-lg shadow-emerald-950 transition-all">
                                        <span>✅ Kayıtlarımız Mutabıktır</span>
                                    </button>

                                    <button type="button" onclick="showDisputeForm()" class="w-full py-3.5 px-4 rounded-2xl bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs sm:text-sm flex items-center justify-center gap-2 shadow-lg shadow-rose-950 transition-all">
                                        <span>❌ Fark Var (Mutabık Değiliz)</span>
                                    </button>
                                </div>

                                <!-- Onay Formu (Yetkili Adı & Görevi & Opsiyonel Not) -->
                                <div id="approvalForm" class="hidden bg-slate-950 p-5 rounded-2xl border border-emerald-500/40 space-y-3.5 mt-4 animate-in fade-in">
                                    <div class="flex items-center gap-2 text-xs font-bold text-emerald-400 pb-2 border-b border-slate-800">
                                        <span>✅ Cari Mutabakat Onay Formu</span>
                                    </div>
                                    <p class="text-[11px] text-slate-400">
                                        Şirketiniz adına mutabakatı onaylayan yetkili kişinin bilgilerini giriniz:
                                    </p>
                                    <div>
                                        <label class="block text-[11px] font-semibold text-slate-300 mb-1">Yetkili Adı Soyadı <span class="text-emerald-400">* (Zorunlu)</span></label>
                                        <input type="text" id="approveName" placeholder="Örn: Ahmet Yılmaz" class="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white text-xs outline-none focus:border-emerald-500">
                                    </div>
                                    <div>
                                        <label class="block text-[11px] font-semibold text-slate-300 mb-1">Görevi / Unvanı <span class="text-emerald-400">* (Zorunlu)</span></label>
                                        <input type="text" id="approveTitle" placeholder="Örn: Muhasebe Müdürü, Mali Müşavir, Şirket Müdürü" class="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white text-xs outline-none focus:border-emerald-500">
                                    </div>
                                    <div>
                                        <label class="block text-[11px] font-semibold text-slate-300 mb-1">Açıklama / Ek Not <span class="text-slate-400 font-normal">(Opsiyonel)</span></label>
                                        <textarea id="approveNote" rows="2" placeholder="Varsa belirtmek istediğiniz ek not veya referans..." class="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white text-xs outline-none focus:border-emerald-500"></textarea>
                                    </div>
                                    <div class="flex items-center justify-end gap-2 pt-2">
                                        <button type="button" onclick="hideApprovalForm()" class="px-3.5 py-1.5 text-xs text-slate-400 hover:text-white">İptal</button>
                                        <button type="button" onclick="handleApproveSubmit()" class="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-xl shadow-md flex items-center gap-1.5">
                                            <span>✅ Resmi Olarak Onayla</span>
                                        </button>
                                    </div>
                                </div>

                                <!-- Fark Bildirim Formu (Ad Soyad, Ünvan, Açıklama, Belge Zorunlu) -->
                                <div id="disputeForm" class="hidden bg-slate-950 p-5 rounded-2xl border border-rose-500/40 space-y-3.5 mt-4 animate-in fade-in">
                                    <div class="flex items-center gap-2 text-xs font-bold text-rose-400 pb-2 border-b border-slate-800">
                                        <span>❌ Fark / İtiraz Bildirim Formu</span>
                                    </div>
                                    <p class="text-[11px] text-slate-400">
                                        Lütfen işlemi yapan yetkilinin bilgilerini, itiraz gerekçesini ve firmanıza ait cari ekstre belgesini giriniz:
                                    </p>
                                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                        <div>
                                            <label class="block text-[11px] font-semibold text-slate-300 mb-1">Yetkili Adı Soyadı <span class="text-rose-400">* (Zorunlu)</span></label>
                                            <input type="text" id="disputeName" placeholder="Örn: Ahmet Yılmaz" class="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white text-xs outline-none focus:border-rose-500">
                                        </div>
                                        <div>
                                            <label class="block text-[11px] font-semibold text-slate-300 mb-1">Görevi / Unvanı <span class="text-rose-400">* (Zorunlu)</span></label>
                                            <input type="text" id="disputeTitle" placeholder="Örn: Muhasebe Müdürü" class="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white text-xs outline-none focus:border-rose-500">
                                        </div>
                                    </div>
                                    <div>
                                        <label class="block text-[11px] text-slate-400 mb-1">Sizin Kayıtlarınızdaki Bakiye (TL - Opsiyonel)</label>
                                        <input type="number" id="statedBalance" placeholder="Örn: 15000" class="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white text-xs outline-none focus:border-rose-500">
                                    </div>
                                    <div>
                                        <label class="block text-[11px] text-slate-300 font-semibold mb-1">Farkın Nedeni / Açıklamanız <span class="text-rose-400">* (Zorunlu)</span></label>
                                        <textarea id="disputeNote" rows="2" placeholder="Örn: Eylül faturası tarafımıza ulaşmadı veya ödeme kaydı eksik..." class="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white text-xs outline-none focus:border-rose-500"></textarea>
                                    </div>
                                    <div>
                                        <label class="block text-[11px] text-slate-300 font-semibold mb-1">Cari Ekstre / Muavin Belgesi Yükleyiniz <span class="text-rose-400">* (Zorunlu)</span></label>
                                        <input type="file" id="disputeFile" accept=".pdf,.xlsx,.xls,.csv,.png,.jpg,.jpeg,.doc,.docx" class="w-full bg-slate-900 border border-rose-500/50 rounded-xl px-3 py-2 text-white text-xs file:mr-3 file:py-1 file:px-2.5 file:rounded-lg file:border-0 file:text-xs file:font-bold file:bg-rose-600 file:text-white hover:file:bg-rose-500 cursor-pointer outline-none focus:border-rose-500">
                                        <p class="text-[10px] text-slate-400 mt-1">Uyuşmazlığın muhasebemizce incelenmesi için firmanızın cari hesap ekstresi veya muavini zorunludur (PDF, Excel, Görsel - Maks 15MB).</p>
                                    </div>
                                    <div class="flex items-center justify-end gap-2 pt-1">
                                        <button type="button" onclick="hideDisputeForm()" class="px-3.5 py-1.5 text-xs text-slate-400 hover:text-white">İptal</button>
                                        <button type="button" onclick="handleDisputeSubmit()" class="px-5 py-2.5 bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold rounded-xl shadow-md">
                                            <span>📩 İtiraz & Ekstreyi İlet</span>
                                        </button>
                                    </div>
                                </div>
                            </div>
                        `}
                    </div>

                    <div class="text-center text-[11px] text-slate-500 pt-3 border-t border-slate-800">
                        Güvenli Veri Tabanı İletişimi • © ${new Date().getFullYear()} OSGB Finans Yönetimi
                    </div>
                </div>

                <script>
                    const TOKEN = "${token}";
                    const hasResponded = ${hasResponded ? 'true' : 'false'};

                    function showApprovalForm() {
                        document.getElementById('approvalForm')?.classList.remove('hidden');
                        document.getElementById('disputeForm')?.classList.add('hidden');
                        document.getElementById('approveName')?.focus();
                    }
                    function hideApprovalForm() {
                        document.getElementById('approvalForm')?.classList.add('hidden');
                    }

                    function showDisputeForm() {
                        document.getElementById('disputeForm')?.classList.remove('hidden');
                        document.getElementById('approvalForm')?.classList.add('hidden');
                        document.getElementById('disputeName')?.focus();
                    }
                    function hideDisputeForm() {
                        document.getElementById('disputeForm')?.classList.add('hidden');
                    }

                    async function handleApproveSubmit() {
                        const name = document.getElementById('approveName')?.value.trim();
                        const title = document.getElementById('approveTitle')?.value.trim();
                        const note = document.getElementById('approveNote')?.value.trim();
                        if (!name) {
                            alert('Lütfen adınızı ve soyadınızı giriniz.');
                            document.getElementById('approveName')?.focus();
                            return;
                        }
                        if (!title) {
                            alert('Lütfen şirketteki görevinizi / unvanınızı giriniz (Örn: Muhasebe Müdürü).');
                            document.getElementById('approveTitle')?.focus();
                            return;
                        }

                        try {
                            const res = await fetch('/api/mutabakat/public-respond', {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ 
                                    token: TOKEN, 
                                    status: 'MUTABIK',
                                    responderName: name,
                                    responderTitle: title,
                                    responseNote: note || null
                                })
                            });
                            const data = await res.json();
                            if (res.ok) {
                                renderSuccessView('MUTABIK', name, title);
                            } else {
                                alert(data.error || 'İşlem başarısız.');
                            }
                        } catch (e) {
                            alert('Bağlantı hatası oluştu.');
                        }
                    }

                    async function handleDisputeSubmit() {
                        const name = document.getElementById('disputeName')?.value.trim();
                        const title = document.getElementById('disputeTitle')?.value.trim();
                        const note = document.getElementById('disputeNote')?.value.trim();
                        const balance = document.getElementById('statedBalance')?.value;

                        if (!name) {
                            alert('Lütfen adınızı ve soyadınızı giriniz.');
                            document.getElementById('disputeName')?.focus();
                            return;
                        }
                        if (!title) {
                            alert('Lütfen şirketteki görevinizi / unvanınızı giriniz.');
                            document.getElementById('disputeTitle')?.focus();
                            return;
                        }
                        if (!note) {
                            alert('Lütfen farkın nedenini belirten kısa bir açıklama yazınız (Zorunludur).');
                            document.getElementById('disputeNote')?.focus();
                            return;
                        }

                        const fileInput = document.getElementById('disputeFile');
                        if (!fileInput || !fileInput.files || !fileInput.files[0]) {
                            alert('Lütfen firmanıza ait cari hesap ekstresi veya muavin belgesini yükleyiniz (Zorunludur).');
                            fileInput?.focus();
                            return;
                        }

                        const f = fileInput.files[0];
                        if (f.size > 15 * 1024 * 1024) {
                            alert('Yüklenen dosya boyutu 15MB sınırını aşamaz.');
                            return;
                        }

                        const disputeFileName = f.name;
                        const disputeFileBase64 = await new Promise((res, rej) => {
                            const r = new FileReader();
                            r.onload = () => res(r.result);
                            r.onerror = rej;
                            r.readAsDataURL(f);
                        });

                        try {
                            const res = await fetch('/api/mutabakat/public-respond', {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({
                                    token: TOKEN,
                                    status: 'FARK_VAR',
                                    responderName: name,
                                    responderTitle: title,
                                    responseBalance: balance || null,
                                    responseNote: note,
                                    disputeFile: disputeFileBase64,
                                    disputeFileName: disputeFileName
                                })
                            });
                            const data = await res.json();
                            if (res.ok) {
                                renderSuccessView('FARK_VAR', name, title);
                            } else {
                                alert(data.error || 'İşlem başarısız.');
                            }
                        } catch (e) {
                            alert('Bağlantı hatası oluştu.');
                        }
                    }

                    function renderSuccessView(status, name, title) {
                        const isApp = status === 'MUTABIK';
                        document.getElementById('actionContainer').innerHTML = \`
                            <div class="p-6 rounded-2xl \${isApp ? 'bg-emerald-500/10 border border-emerald-500/30 text-emerald-400' : 'bg-rose-500/10 border border-rose-500/30 text-rose-400'} text-center space-y-2.5 animate-in zoom-in-95">
                                <div class="text-4xl">\${isApp ? '✅' : '📩'}</div>
                                <div class="font-bold text-base text-white">\${isApp ? 'Mutabakatınız Onaylandı!' : 'Fark Bildiriminiz Alındı!'}</div>
                                <div class="text-xs text-slate-300">
                                    Yetkili: <b>\${name || 'Yetkili'}</b> \${title ? \`(\${title})\` : ''}
                                </div>
                                <div class="text-[11px] opacity-80 pt-1">
                                    \${isApp ? 'Onayınız şirketimiz muhasebe departmanına resmi kayıt olarak iletilmiştir. Teşekkür ederiz.' : 'İlettiğiniz itiraz notu finans ekibimize iletilmiştir, inceleme sonrası sizinle iletişime geçilecektir.'}
                                </div>
                            </div>
                        \`;
                    }

                    // E-postadaki direkt onay ve itiraz butonlarını otomatik tetikle
                    window.addEventListener('DOMContentLoaded', () => {
                        const urlParams = new URLSearchParams(window.location.search);
                        const initialAction = urlParams.get('action');

                        if (!hasResponded) {
                            if (initialAction === 'approve') {
                                setTimeout(() => {
                                    showApprovalForm();
                                    document.getElementById('approvalForm')?.scrollIntoView({ behavior: 'smooth' });
                                }, 200);
                            } else if (initialAction === 'dispute') {
                                setTimeout(() => {
                                    showDisputeForm();
                                    document.getElementById('disputeForm')?.scrollIntoView({ behavior: 'smooth' });
                                }, 200);
                            }
                        }
                    });
                </script>
            </body>
            </html>
        `);
    } catch (e) {
        console.error('Landing page hatası:', e);
        res.status(500).send('Mutabakat sayfası yüklenemedi.');
    }
});

const buildPath = path.join(__dirname, 'build');
if (fs.existsSync(buildPath)) {
    const assetsDir = path.join(buildPath, 'assets');
    const gzipCache = new Map();
    app.get('/assets/:fileName', (req, res, next) => {
        try {
            const acceptEncoding = String(req.headers['accept-encoding'] || '');
            if (!acceptEncoding.includes('gzip')) return next();
            const safeName = path.basename(String(req.params.fileName || ''));
            if (!safeName || safeName !== req.params.fileName) return next();
            const isJs = safeName.endsWith('.js');
            const isCss = safeName.endsWith('.css');
            if (!isJs && !isCss) return next();
            const filePath = path.join(assetsDir, safeName);
            if (!filePath.startsWith(assetsDir + path.sep)) return next();
            let gzBuf = gzipCache.get(safeName);
            if (!gzBuf) {
                if (!fs.existsSync(filePath)) return next();
                const raw = fs.readFileSync(filePath);
                gzBuf = zlib.gzipSync(raw, { level: 6 });
                gzipCache.set(safeName, gzBuf);
            }
            res.setHeader('Content-Type', isJs ? 'application/javascript; charset=utf-8' : 'text/css; charset=utf-8');
            res.setHeader('Content-Encoding', 'gzip');
            res.setHeader('Vary', 'Accept-Encoding');
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
            return res.send(gzBuf);
        } catch (_) {
            return next();
        }
    });
    app.use(express.static(buildPath));
    app.get('*', (req, res) => res.sendFile(path.join(buildPath, 'index.html')));
} else {
    app.get('*', (req, res) => res.send('UI Yok.'));
}

server.listen(PORT, '0.0.0.0', () => {
    console.log(`===========================================`);
    console.log(`OSGB SQLite Server Başlatıldı!`);
    console.log(`Yerel Ağ Adresi: http://${ip.address()}:${PORT}`);
    console.log(`Lokal Adres: http://localhost:${PORT}`);
    console.log(`===========================================`);

    // Cari Mutabakat Otopilot Zamanlayıcısı: 15 dakikada bir kontrol eder
    setInterval(() => {
        runReconciliationAutopilot().catch(err => console.error('[Otopilot Periyodik Hata]:', err.message));
    }, 15 * 60 * 1000);
    // Sunucu başladıktan 10 saniye sonra otopilot kontrolü ve yarım kalan arka plan toplu gönderim kuyruklarını kaldığı yerden sürdür
    setTimeout(async () => {
        runReconciliationAutopilot().catch(err => console.error('[Otopilot Başlangıç Kontrolü Hatası]:', err.message));
        if (db) {
            try {
                const runningJobs = await db.all("SELECT id FROM bulk_send_jobs WHERE status = 'RUNNING'");
                for (const r of (runningJobs || [])) {
                    console.log(`[Arka Plan Toplu Gönderim] Sunucu yeniden başladı, kaldığı yerden devam ediliyor: ${r.id}`);
                    processBulkSendJob(r.id).catch(err => console.error('[Bulk Auto-Resume Hata]:', err.message));
                }
            } catch (e) {
                console.error('[Bulk Auto-Resume Sorgu Hatası]:', e.message);
            }
        }
    }, 10000);
});
