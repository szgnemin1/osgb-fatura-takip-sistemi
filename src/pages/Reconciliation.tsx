/* Copyright (c) 2026 Mehmet Emin Sezgin (szgn_emin) <m.e.sezgin04@gmail.com>. Lisans: PolyForm Noncommercial 1.0.0 — Kaynak kod açıktır; yazılı izin olmadan satılamaz, ticari amaçla kullanılamaz veya ücretli bir sisteme dahil edilemez. */
import React, { useState, useEffect } from 'react';
import { db } from '../services/db';
import { trIncludes } from '../utils/turkishSearch';
import { 
  QrCode, Smartphone, RefreshCw, Send, CheckCircle2, AlertCircle, 
  AlertTriangle, Clock, X, Check, Copy, Download, Search, 
  Loader2, Phone, Power, Edit2, ShieldAlert, Mail, Settings, AtSign, Calendar, Bell, FileSpreadsheet, Archive, Paperclip,
  Bot, Zap, ChevronDown, ChevronUp, FileText, ArrowRight, MessageSquare
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import * as XLSX from 'xlsx';
import { ReconciliationItem, WhatsAppStatus, SmtpConfig, ReconciliationStats, ReconciliationStage, QuarterScheduleInfo, AutopilotStatus } from '../types';
import { WaAntiBanModal } from '../components/WaAntiBanModal';

export const Reconciliation: React.FC = () => {
  const getInitialCutoffDate = () => {
    const d = new Date();
    return d.toISOString().slice(0, 10);
  };

  const [selectedPeriod, setSelectedPeriod] = useState(getInitialCutoffDate);
  const [quarterSchedules, setQuarterSchedules] = useState<QuarterScheduleInfo[]>([]);
  const [selectedQuarterKey, setSelectedQuarterKey] = useState<'Q1' | 'Q2' | 'Q3' | 'Q4' | null>(null);

  // Otopilot State
  const [autopilotStatus, setAutopilotStatus] = useState<AutopilotStatus | null>(null);
  const [isRunningAutopilotCheck, setIsRunningAutopilotCheck] = useState(false);
  const [isTogglingAutopilot, setIsTogglingAutopilot] = useState(false);
  const [showManualTools, setShowManualTools] = useState(false);
  const [showAutopilotLogsModal, setShowAutopilotLogsModal] = useState(false);
  const [showAntiBanModal, setShowAntiBanModal] = useState(false);
  const [antiBanStatus, setAntiBanStatus] = useState<{ config: any; todayWaSentCount: number; remainingToday: number; withinWorkingHours: boolean } | null>(null);

  const loadAntiBanStatus = async () => {
    try {
      const res = await db.getWaAntiBanSettings();
      setAntiBanStatus(res);
    } catch (_) {}
  };
  const [reconBulkJob, setReconBulkJob] = useState<any | null>(null);
  const [isControllingReconJob, setIsControllingReconJob] = useState(false);
  const prevReconJobRef = React.useRef<{ status: string | null; sent: number }>({ status: null, sent: 0 });
  const [showAutopilotSettingsModal, setShowAutopilotSettingsModal] = useState(false);
  const [isSavingSchedules, setIsSavingSchedules] = useState(false);
  const [scheduleError, setScheduleError] = useState('');
  const [scheduleDraft, setScheduleDraft] = useState<Record<'Q1' | 'Q2' | 'Q3' | 'Q4', { initial: string; reminder1: string; reminder2: string; reminder3: string }>>({
    Q1: { initial: '', reminder1: '', reminder2: '', reminder3: '' },
    Q2: { initial: '', reminder1: '', reminder2: '', reminder3: '' },
    Q3: { initial: '', reminder1: '', reminder2: '', reminder3: '' },
    Q4: { initial: '', reminder1: '', reminder2: '', reminder3: '' }
  });
  
  // Şablon Önizleme Modalı
  const [previewStage, setPreviewStage] = useState<ReconciliationStage | null>(null);
  const [previewData, setPreviewData] = useState<{ emailSubject: string; whatsappCaption: string } | null>(null);
  const [isLoadingPreview, setIsLoadingPreview] = useState(false);

  // İlk Gönderim Kuralı (7 Günlük e-Fatura / Ayın 8'i) Uyarı Modalı
  const [earlySendWarning, setEarlySendWarning] = useState<{
    isTooEarly: boolean;
    warning: string;
    recommendedDate: string;
    action: 'single' | 'batch';
    targetId?: string;
    stage?: ReconciliationStage;
  } | null>(null);

  // Veri Listeleri
  const [items, setItems] = useState<ReconciliationItem[]>([]);
  const [pendingItems, setPendingItems] = useState<ReconciliationItem[]>([]);
  const [approvedItems, setApprovedItems] = useState<ReconciliationItem[]>([]);
  const [disputedItems, setDisputedItems] = useState<ReconciliationItem[]>([]);

  // Kolay Anlaşılır Eylemsel Sekmeler: DISPUTED | PENDING | APPROVED | ALL
  const [activeTab, setActiveTab] = useState<'DISPUTED' | 'PENDING' | 'APPROVED' | 'ALL'>('PENDING');

  // Mutabıklar Sekmesi State'leri
  const [approvedSearchTerm, setApprovedSearchTerm] = useState('');
  const [showOnlyLatestApproved, setShowOnlyLatestApproved] = useState(true);

  // İstatistikler
  const [stats, setStats] = useState<ReconciliationStats>({
    total: 0,
    sent: 0,
    approved: 0,
    disputed: 0,
    pending: 0,
    allPendingCount: 0,
    allApprovedCount: 0,
    allDisputedCount: 0,
    hasPhone: 0,
    hasEmail: 0,
    hasBoth: 0,
    missingContact: 0
  });

  const [isLoading, setIsLoading] = useState(false);
  const [isPreparing, setIsPreparing] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'APPROVED' | 'DISPUTED' | 'SENT' | 'PENDING_SEND' | 'HAS_BOTH' | 'PHONE_ONLY' | 'EMAIL_ONLY' | 'MISSING_CONTACT'>('all');

  const formatDateTR = (dateStr: string) => {
    if (!dateStr) return '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      const [y, m, d] = dateStr.split('-');
      return `${d}.${m}.${y}`;
    }
    return dateStr;
  };

  // WhatsApp Durumu
  const [waStatus, setWaStatus] = useState<WhatsAppStatus>({ isConnected: false, qrCode: null });
  const [isLoadingWa, setIsLoadingWa] = useState(false);
  const [showQRModal, setShowQRModal] = useState(false);

  // SMTP Durumu ve Ayarları
  const [smtpConfig, setSmtpConfig] = useState<SmtpConfig>({
    host: '',
    port: 587,
    secure: false,
    user: '',
    pass: '',
    from_address: ''
  });
  const [showSmtpModal, setShowSmtpModal] = useState(false);
  const [isSavingSmtp, setIsSavingSmtp] = useState(false);
  const [testEmailTarget, setTestEmailTarget] = useState('');
  const [isSendingTestMail, setIsSendingTestMail] = useState(false);

  // Yönetici Bildirim Numarası State (Durum Işığına Entegre)
  const [managerPhone, setManagerPhone] = useState('');
  const [showManagerModal, setShowManagerModal] = useState(false);
  const [tempManagerPhone, setTempManagerPhone] = useState('');
  const [isSavingManagerPhone, setIsSavingManagerPhone] = useState(false);
  const [isTestingManagerPhone, setIsTestingManagerPhone] = useState(false);
  const [managerModalSuccess, setManagerModalSuccess] = useState('');
  const [managerModalError, setManagerModalError] = useState('');

  // İletişim Bilgisi Düzenleme (Telefon & E-Posta)
  const [editingContactFirmId, setEditingContactFirmId] = useState<string | null>(null);
  const [editedPhone, setEditedPhone] = useState('');
  const [editedEmail, setEditedEmail] = useState('');

  // Toplu Firma Telefon & E-Posta Giriş Modalı
  const [showBulkContactModal, setShowBulkContactModal] = useState(false);
  const [bulkContactRows, setBulkContactRows] = useState<{
    firmId: string;
    firmName: string;
    phone: string;
    email: string;
    originalPhone: string;
    originalEmail: string;
  }[]>([]);
  const [bulkContactSearch, setBulkContactSearch] = useState('');
  const [bulkContactOnlyMissing, setBulkContactOnlyMissing] = useState(false);
  const [isSavingBulkContacts, setIsSavingBulkContacts] = useState(false);

  const openBulkContactModal = () => {
    try {
      const allFirms = db.getFirms() || [];
      const sorted = [...allFirms].sort((a, b) => String(a?.name || '').localeCompare(String(b?.name || ''), 'tr'));
      setBulkContactRows(
        sorted.map(f => ({
          firmId: String(f?.id || ''),
          firmName: String(f?.name || 'İsimsiz Firma'),
          phone: f?.phone != null ? String(f.phone) : '',
          email: f?.email != null ? String(f.email) : '',
          originalPhone: f?.phone != null ? String(f.phone) : '',
          originalEmail: f?.email != null ? String(f.email) : ''
        })).filter(r => r.firmId)
      );
      setBulkContactSearch('');
      setBulkContactOnlyMissing(false);
      setShowBulkContactModal(true);
    } catch (err: any) {
      console.error('Toplu telefon modalı açılırken hata:', err);
      setErrorMsg('Firma listesi yüklenemedi: ' + (err?.message || 'Bilinmeyen hata'));
    }
  };

  const handleBulkContactFieldChange = (firmId: string, field: 'phone' | 'email', value: string) => {
    setBulkContactRows(prev => prev.map(row => row.firmId === firmId ? { ...row, [field]: String(value ?? '') } : row));
  };

  const handleSaveBulkContacts = async () => {
    const changed = bulkContactRows.filter(
      r => String(r.phone || '').trim() !== String(r.originalPhone || '').trim() ||
           String(r.email || '').trim() !== String(r.originalEmail || '').trim()
    );
    if (changed.length === 0) {
      setShowBulkContactModal(false);
      return;
    }
    setIsSavingBulkContacts(true);
    setErrorMsg('');
    try {
      const res = await db.bulkUpdateReconciliationContacts(
        changed.map(c => ({
          firmId: c.firmId,
          phone: String(c.phone || '').trim(),
          email: String(c.email || '').trim()
        }))
      );
      await db.initData();
      await loadData();
      setSuccessMsg(res.message || `${changed.length} firmanın telefon / e-posta bilgisi güncellendi.`);
      setShowBulkContactModal(false);
    } catch (err: any) {
      setErrorMsg(err.message || 'İletişim bilgileri kaydedilemedi.');
    } finally {
      setIsSavingBulkContacts(false);
    }
  };

  // İtiraz / Not Görüntüleme Modalı (Tablodan açılabilmesi için)
  const [selectedDisputeItem, setSelectedDisputeItem] = useState<ReconciliationItem | null>(null);

  // İtiraz Çözümleme State
  const [resolvingDisputeItem, setResolvingDisputeItem] = useState<ReconciliationItem | null>(null);
  const [resolutionType, setResolutionType] = useState<'OURS_CORRECT' | 'CLIENT_CORRECT' | 'RESEND'>('OURS_CORRECT');
  const [resolutionNote, setResolutionNote] = useState('');
  const [createAdjustment, setCreateAdjustment] = useState(true);
  const [customBalanceInput, setCustomBalanceInput] = useState('');
  const [isResolving, setIsResolving] = useState(false);

  const handleOpenResolveModal = (item: ReconciliationItem) => {
    setResolvingDisputeItem(item);
    setResolutionType('OURS_CORRECT');
    setResolutionNote('');
    setCreateAdjustment(true);
    setCustomBalanceInput(item.response_balance != null ? String(item.response_balance) : '');
  };

  const handleExecuteResolveDispute = async () => {
    if (!resolvingDisputeItem) return;
    setIsResolving(true);
    try {
      let finalNewBalance: number | null = null;
      if (resolutionType === 'CLIENT_CORRECT') {
        finalNewBalance = resolvingDisputeItem.response_balance != null ? Number(resolvingDisputeItem.response_balance) : Number(resolvingDisputeItem.balance);
      } else if (resolutionType === 'RESEND' && customBalanceInput.trim()) {
        const parsed = Number(customBalanceInput.replace(',', '.'));
        if (!isNaN(parsed)) finalNewBalance = parsed;
      }

      const res = await db.resolveDispute({
        id: resolvingDisputeItem.id,
        resolutionType,
        resolutionNote,
        createAdjustmentTransaction: resolutionType === 'CLIENT_CORRECT' ? createAdjustment : false,
        newBalance: finalNewBalance
      });

      setSuccessMsg(res.message || "İtiraz başarıyla çözümlendi.");
      setResolvingDisputeItem(null);
      await db.initData(true);
      await loadData();
    } catch (e: any) {
      setErrorMsg("İtiraz çözümlenemedi: " + e.message);
    } finally {
      setIsResolving(false);
    }
  };

  // Toplu Gönderim State
  const [showBatchModal, setShowBatchModal] = useState(false);
  const [pendingFilter, setPendingFilter] = useState<'ALL' | 'OVERDUE'>('ALL');
  const [isRemindingBulk, setIsRemindingBulk] = useState(false);
  const [isExportingZip, setIsExportingZip] = useState(false);
  const [isSendingBatch, setIsSendingBatch] = useState(false);

  // Tekli Gönderim State
  const [sendingSingleId, setSendingSingleId] = useState<string | null>(null);
  const [copiedToken, setCopiedToken] = useState<string | null>(null);

  // Bildirimler
  const [successMsg, setSuccessMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const loadWhatsAppStatus = async () => {
    try {
      const status = await db.getWhatsAppStatus();
      setWaStatus(status);
    } catch (_) {}
  };

  const loadSmtpConfig = async () => {
    try {
      const cfg = await db.getSmtpConfig();
      setSmtpConfig(cfg);
    } catch (_) {}
  };

  const loadManagerSettings = async () => {
    try {
      const res = await db.getReconciliationSettings();
      setManagerPhone(res.managerPhone || '');
    } catch (_) {}
  };

  const loadReconBulkJob = async () => {
    try {
      const res = await db.getLatestBulkJob('RECONCILIATION');
      const job = res?.job || null;
      const prev = prevReconJobRef.current;
      const newSent = Number(job?.sent_count) || 0;
      prevReconJobRef.current = { status: job?.status || null, sent: newSent };
      setReconBulkJob(job);
      if ((prev.status === 'RUNNING' && job && job.status !== 'RUNNING') || (newSent > prev.sent && prev.status === 'RUNNING')) {
        await loadData();
      }
    } catch (_) {}
  };

  useEffect(() => {
    loadReconBulkJob();
    loadAntiBanStatus();
  }, []);

  useEffect(() => {
    if (!reconBulkJob || reconBulkJob.status !== 'RUNNING') return;
    const t = setInterval(() => {
      loadReconBulkJob();
    }, 3000);
    return () => clearInterval(t);
  }, [reconBulkJob?.id, reconBulkJob?.status]);

  const handlePauseReconBulkJob = async () => {
    if (!reconBulkJob?.id) return;
    setIsControllingReconJob(true);
    try {
      const res = await db.pauseBulkJob(reconBulkJob.id);
      setReconBulkJob(res.job || null);
      setSuccessMsg('Toplu mutabakat gönderimi durduruldu. İstediğiniz zaman kaldığı yerden devam edebilirsiniz.');
    } catch (e: any) {
      setErrorMsg(e.message || 'Durdurulamadı.');
    } finally {
      setIsControllingReconJob(false);
    }
  };

  const handleResumeReconBulkJob = async () => {
    if (!reconBulkJob?.id) return;
    setIsControllingReconJob(true);
    try {
      const res = await db.resumeBulkJob(reconBulkJob.id, true);
      setReconBulkJob(res.job || null);
      prevReconJobRef.current = { status: res.job?.status || 'RUNNING', sent: Number(res.job?.sent_count) || 0 };
      setSuccessMsg('Toplu mutabakat gönderimi kaldığı yerden arka planda devam ediyor.');
    } catch (e: any) {
      setErrorMsg(e.message || 'Devam ettirilemedi.');
    } finally {
      setIsControllingReconJob(false);
    }
  };

  const handleClearReconBulkJob = async () => {
    if (!reconBulkJob?.id) return;
    setIsControllingReconJob(true);
    try {
      await db.clearBulkJob(reconBulkJob.id);
      setReconBulkJob(null);
      prevReconJobRef.current = { status: null, sent: 0 };
    } catch (e: any) {
      setErrorMsg(e.message || 'Temizlenemedi.');
    } finally {
      setIsControllingReconJob(false);
    }
  };

  const loadAutopilotStatus = async () => {
    try {
      const res = await db.getAutopilotStatus();
      setAutopilotStatus(res);
    } catch (_) {}
  };

  const handleRunAutopilotCheck = async () => {
    try {
      setIsRunningAutopilotCheck(true);
      const res = await db.runAutopilotCheckNow(true);
      await loadAutopilotStatus();
      await loadData();
      if (res.skipped) {
        setErrorMsg(res.message || 'Otomatik gönderim kapalı durumda. Önce devreye alın.');
      } else {
        setSuccessMsg('Otopilot kontrolü tamamlandı: ' + (res.message || 'İşlemler güncellendi.'));
      }
    } catch (e: any) {
      setErrorMsg('Otopilot kontrol hatası: ' + e.message);
    } finally {
      setIsRunningAutopilotCheck(false);
    }
  };

  const handleToggleAutopilot = async () => {
    const currentlyActive = autopilotStatus ? autopilotStatus.autopilotActive === true : false;
    const nextEnabled = !currentlyActive;

    setIsTogglingAutopilot(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await db.toggleAutopilot(nextEnabled);
      setAutopilotStatus(prev => ({
        autopilotActive: res.autopilotActive,
        today: prev?.today || new Date().toISOString().slice(0, 10),
        connections: prev?.connections || {
          whatsapp: { connected: false, phoneNumber: null },
          smtp: { configured: false, host: null, user: null },
          telegram: { configured: false, botUsername: null, allowedUsersCount: 0 },
          managerPhone: null
        },
        nextScheduledEvent: prev?.nextScheduledEvent || null,
        recentLogs: prev?.recentLogs || []
      }));
      await loadAutopilotStatus();
      setSuccessMsg(res.message || (nextEnabled ? 'Otomatik gönderim devreye alındı.' : 'Otomatik gönderim kapatıldı.'));
    } catch (e: any) {
      setErrorMsg(e.message || 'Otomatik gönderim durumu değiştirilemedi.');
    } finally {
      setIsTogglingAutopilot(false);
    }
  };

  const buildDraftFromSchedules = (list: QuarterScheduleInfo[]) => {
    const next: Record<'Q1' | 'Q2' | 'Q3' | 'Q4', { initial: string; reminder1: string; reminder2: string; reminder3: string }> = {
      Q1: { initial: '', reminder1: '', reminder2: '', reminder3: '' },
      Q2: { initial: '', reminder1: '', reminder2: '', reminder3: '' },
      Q3: { initial: '', reminder1: '', reminder2: '', reminder3: '' },
      Q4: { initial: '', reminder1: '', reminder2: '', reminder3: '' }
    };
    for (const q of list || []) {
      const getD = (stName: string) => {
        const s = q.stages.find(x => x.stage === stName);
        return s ? (s.adjustedDate || s.targetDate || '') : '';
      };
      next[q.quarterKey] = {
        initial: getD('INITIAL'),
        reminder1: getD('REMINDER_1'),
        reminder2: getD('REMINDER_2'),
        reminder3: getD('FINAL_NOTICE')
      };
    }
    return next;
  };

  const openAutopilotSettingsModal = async () => {
    setScheduleError('');
    try {
      const year = new Date(selectedPeriod || new Date()).getFullYear() || new Date().getFullYear();
      let list = quarterSchedules;
      if (!list || list.length === 0) {
        const res = await db.getReconciliationSchedules(year);
        list = res.schedules || [];
        setQuarterSchedules(list);
      }
      setScheduleDraft(buildDraftFromSchedules(list));
    } catch (e: any) {
      setScheduleError(e.message || 'Takvim tarihleri yüklenemedi.');
    }
    setShowAutopilotSettingsModal(true);
  };

  const handleSaveSchedules = async (reset = false) => {
    setIsSavingSchedules(true);
    setScheduleError('');
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const year = new Date(selectedPeriod || new Date()).getFullYear() || new Date().getFullYear();
      const res = await db.saveReconciliationSchedules(reset ? null : scheduleDraft, reset, year);
      setQuarterSchedules(res.schedules || []);
      setScheduleDraft(buildDraftFromSchedules(res.schedules || []));
      await loadAutopilotStatus();
      setSuccessMsg(res.message || (reset ? 'Takvim varsayılana sıfırlandı.' : 'Gönderim ve hatırlatma tarihleri kaydedildi.'));
      if (!reset) setShowAutopilotSettingsModal(false);
    } catch (e: any) {
      setScheduleError(e.message || 'Takvim tarihleri kaydedilemedi.');
    } finally {
      setIsSavingSchedules(false);
    }
  };

  const handleSaveManagerPhone = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSavingManagerPhone(true);
    setManagerModalError('');
    setManagerModalSuccess('');
    try {
      const res = await db.saveReconciliationSettings(tempManagerPhone);
      setManagerPhone(res.managerPhone);
      setManagerModalSuccess('Yönetici bildirim numarası başarıyla kaydedildi.');
      setTimeout(() => setShowManagerModal(false), 1200);
      await loadData();
    } catch (err: any) {
      setManagerModalError(err.message || 'Numara kaydedilemedi.');
    } finally {
      setIsSavingManagerPhone(false);
    }
  };

  const handleTestManagerPhone = async () => {
    setIsTestingManagerPhone(true);
    setManagerModalError('');
    setManagerModalSuccess('');
    try {
      const res = await db.testManagerNotification(tempManagerPhone);
      setManagerModalSuccess(res.message || 'Test bildirimi WhatsApp üzerinden başarıyla iletildi.');
    } catch (err: any) {
      setManagerModalError(err.message || 'Test bildirimi gönderilemedi.');
    } finally {
      setIsTestingManagerPhone(false);
    }
  };

  const loadData = async () => {
    setIsLoading(true);
    setErrorMsg('');
    try {
      const data = await db.getReconciliations(selectedPeriod);
      setItems(data.items || []);
      setPendingItems(data.pendingItems || []);
      setApprovedItems(data.approvedItems || []);
      if (data.disputedItems) setDisputedItems(data.disputedItems);
      setStats(data.stats || {
        total: 0,
        sent: 0,
        approved: 0,
        disputed: 0,
        pending: 0,
        allPendingCount: 0,
        hasPhone: 0,
        hasEmail: 0,
        hasBoth: 0,
        missingContact: 0
      });
      // Eğer itiraz / fark varsa ve kullanıcı pending sekmesindeyse itiraza odakla
      if (data.disputedItems && data.disputedItems.length > 0 && activeTab === 'PENDING') {
        setActiveTab('DISPUTED');
      }
    } catch (err: any) {
      console.error('Mutabakat verileri yüklenemedi:', err);
      setErrorMsg(err.message || 'Veriler yüklenemedi.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadWhatsAppStatus();
    loadSmtpConfig();
    loadManagerSettings();
    loadQuarterSchedules();
    loadAutopilotStatus();
    loadData();

    // Periyodik kontrol: WhatsApp 5s, Mutabakat 7s, Otopilot 10s
    const waInterval = setInterval(loadWhatsAppStatus, 5000);
    const apInterval = setInterval(loadAutopilotStatus, 10000);
    const dataInterval = setInterval(() => {
      db.getReconciliations(selectedPeriod).then(data => {
        if (data) {
          if (data.items) setItems(data.items);
          if (data.pendingItems) setPendingItems(data.pendingItems);
          if (data.approvedItems) setApprovedItems(data.approvedItems);
          if (data.disputedItems) setDisputedItems(data.disputedItems);
          if (data.stats) setStats(data.stats);
        }
      }).catch(() => {});
    }, 7000);

    return () => {
      clearInterval(waInterval);
      clearInterval(apInterval);
      clearInterval(dataInterval);
    };
  }, [selectedPeriod]);

  // Listeyi Döneme Göre Hesapla & Veritabanına Yaz
  const handlePrepareList = async () => {
    setIsPreparing(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await db.prepareReconciliations(selectedPeriod);
      setSuccessMsg(`Başarılı! Toplam ${res.count} firma mutabakat dönemine hazırlandı.`);
      await loadData();
    } catch (err: any) {
      setErrorMsg(err.message || 'Mutabakat listesi oluşturulamadı.');
    } finally {
      setIsPreparing(false);
    }
  };

  // WhatsApp Bağlantısını Yeniden Başlat (QR Üret)
  const handleRestartWhatsApp = async () => {
    setIsLoadingWa(true);
    try {
      await db.restartWhatsApp();
      setShowQRModal(true);
      await loadWhatsAppStatus();
    } catch (err: any) {
      setErrorMsg(err.message || 'WhatsApp başlatılamadı.');
    } finally {
      setIsLoadingWa(false);
    }
  };

  // WhatsApp Bağlantısını Kes
  const handleDisconnectWhatsApp = async () => {
    if (!window.confirm("WhatsApp bağlantısını sonlandırmak istediğinize emin misiniz?")) return;
    try {
      await db.disconnectWhatsApp();
      await loadWhatsAppStatus();
      setSuccessMsg("WhatsApp bağlantısı kesildi.");
    } catch (err: any) {
      setErrorMsg(err.message || 'Bağlantı kesilemedi.');
    }
  };

  // SMTP Ayarlarını Kaydet
  const handleSaveSmtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSavingSmtp(true);
    setErrorMsg('');
    try {
      await db.saveSmtpConfig(smtpConfig);
      setSuccessMsg('SMTP e-posta ayarları başarıyla kaydedildi.');
      setShowSmtpModal(false);
      await loadSmtpConfig();
    } catch (err: any) {
      setErrorMsg(err.message || 'SMTP ayarları kaydedilemedi.');
    } finally {
      setIsSavingSmtp(false);
    }
  };

  // SMTP Test E-Postası Gönder
  const handleSendTestEmail = async () => {
    if (!testEmailTarget || !testEmailTarget.includes('@')) {
      setErrorMsg('Lütfen geçerli bir test e-posta adresi girin.');
      return;
    }
    setIsSendingTestMail(true);
    setErrorMsg('');
    try {
      const res = await db.sendTestEmail(testEmailTarget);
      setSuccessMsg(res.message || 'Test e-postası başarıyla iletildi.');
    } catch (err: any) {
      setErrorMsg(err.message || 'Test e-postası gönderilemedi.');
    } finally {
      setIsSendingTestMail(false);
    }
  };

  // İletişim Bilgilerini Kaydet (Telefon & E-Posta)
  const handleSaveContact = async (firmId: string) => {
    try {
      await db.updateReconciliationContact(firmId, editedPhone, editedEmail);
      setEditingContactFirmId(null);
      setSuccessMsg("İletişim bilgileri başarıyla güncellendi.");
      await loadData();
    } catch (err: any) {
      setErrorMsg(err.message || 'İletişim bilgileri güncellenemedi.');
    }
  };

  // Tekli Gönderim
  const handleSendSingle = async (item: ReconciliationItem, stage: ReconciliationStage = 'INITIAL', force = false) => {
    const hasPhone = Boolean(item.phone && item.phone.trim().length >= 10);
    const hasEmail = Boolean(item.email && item.email.includes('@'));

    if (!hasPhone && !hasEmail) {
      setErrorMsg(`"${item.firm_name}" için ne telefon ne de e-posta adresi kayıtlı. Lütfen düzenleyip bilgi ekleyiniz.`);
      return;
    }

    if (hasPhone && !hasEmail && !waStatus.isConnected) {
      setErrorMsg("WhatsApp bağlı değil! Lütfen önce QR kodu okutun.");
      setShowQRModal(true);
      return;
    }

    setSendingSingleId(item.id);
    setErrorMsg('');
    try {
      const res = await db.sendReconciliationSingle(item.id, stage, force);
      if (res.isTooEarly && !force) {
        setEarlySendWarning({
          isTooEarly: true,
          warning: res.warning || '',
          recommendedDate: res.recommendedDate || '',
          action: 'single',
          targetId: item.id,
          stage
        });
        return;
      }
      setSuccessMsg(res.message || `"${item.firm_name}" firmasına mutabakat mektubu başarıyla iletildi.`);
      await loadData();
    } catch (err: any) {
      setErrorMsg(err.message || 'Gönderim başarısız.');
    } finally {
      setSendingSingleId(null);
    }
  };

  // Toplu Çoklu Kanal Gönderimi
  const handleStartBatch = async (stage: ReconciliationStage = 'INITIAL', force = false) => {
    setShowBatchModal(false);
    setIsSendingBatch(true);
    setErrorMsg('');
    setSuccessMsg('');

    try {
      const res = await db.sendReconciliationBatch(selectedPeriod, undefined, stage, force);
      if (res.isTooEarly && !force) {
        setEarlySendWarning({
          isTooEarly: true,
          warning: res.warning || '',
          recommendedDate: res.recommendedDate || '',
          action: 'batch',
          stage
        });
        return;
      }
      setSuccessMsg(res.message || 'Toplu gönderim başarıyla başlatıldı!');
      await loadReconBulkJob();
      await loadData();
    } catch (err: any) {
      setErrorMsg(err.message || 'Toplu gönderim sırasında bir hata oluştu.');
    } finally {
      setIsSendingBatch(false);
    }
  };

  // Müşteri Onay Linkini Kopyala
  const handleCopyLink = (token: string) => {
    const url = `${window.location.origin}/mutabakat/${token}`;
    navigator.clipboard.writeText(url);
    setCopiedToken(token);
    setTimeout(() => setCopiedToken(null), 2000);
  };

  // Durumu Sıfırla (Gönderilmedi Durumuna Al)
  const handleResetStatus = async (id: string) => {
    if (!window.confirm("Bu mutabakat durumunu sıfırlayıp 'Gönderilmedi' durumuna almak istediğinize emin misiniz?")) return;
    try {
      await db.resetReconciliationStatus(id);
      setSuccessMsg("Mutabakat durumu başarıyla sıfırlandı.");
      await loadData();
    } catch (e: any) {
      setErrorMsg("Durum sıfırlanamadı: " + e.message);
    }
  };

  // Filtreleme (Genel Tablo İçin)
  const filteredItems = items.filter(item => {
    const matchesSearch = !searchTerm.trim() ||
                          trIncludes(item.firm_name, searchTerm) ||
                          trIncludes(item.phone, searchTerm) ||
                          trIncludes(item.email, searchTerm);
    if (!matchesSearch) return false;

    const hasPhone = Boolean(item.phone && item.phone.trim().length >= 10);
    const hasEmail = Boolean(item.email && item.email.includes('@'));

    if (statusFilter === 'all') return true;
    if (statusFilter === 'HAS_BOTH') return hasPhone && hasEmail;
    if (statusFilter === 'PHONE_ONLY') return hasPhone && !hasEmail;
    if (statusFilter === 'EMAIL_ONLY') return !hasPhone && hasEmail;
    if (statusFilter === 'MISSING_CONTACT') return !hasPhone && !hasEmail;
    return item.status === statusFilter;
  });

  // Mutabıklar Listesi İçin Filtreleme
  const filteredApproved = approvedItems.filter(item => {
    if (showOnlyLatestApproved && !item.is_latest) return false;
    if (!approvedSearchTerm.trim()) return true;
    return (
      trIncludes(item.firm_name, approvedSearchTerm) ||
      trIncludes(item.phone, approvedSearchTerm) ||
      trIncludes(item.email, approvedSearchTerm) ||
      trIncludes(item.responder_name, approvedSearchTerm)
    );
  });

  // Onay Bekleyenler Listesi İçin Filtreleme
  const filteredPending = pendingItems.filter(item => {
    if (pendingFilter === 'OVERDUE') {
      const days = item.sent_at ? Math.floor((Date.now() - new Date(item.sent_at).getTime()) / (1000 * 60 * 60 * 24)) : 0;
      return days >= 3;
    }
    return true;
  });

  const overduePendingCount = pendingItems.filter(item => {
    const days = item.sent_at ? Math.floor((Date.now() - new Date(item.sent_at).getTime()) / (1000 * 60 * 60 * 24)) : 0;
    return days >= 3;
  }).length;

  // İtiraz / Fark Listesi (Tarihten bağımsız disputedItems öncelikli)
  const effectiveDisputed = disputedItems.length > 0 ? disputedItems : items.filter(i => i.status === 'DISPUTED');

  const handleBulkRemind = async (stage: ReconciliationStage = 'REMINDER_1', minDays = 0) => {
    if (isRemindingBulk) return;
    const confirmMsg = minDays > 0 
      ? `3 günden uzun süredir yanıt vermeyen tüm firmalara (${overduePendingCount} firma) tekrar mutabakat mektubu ve hatırlatma iletilecektir. Devam edilsin mi?`
      : `Onay bekleyen tüm firmalara (${pendingItems.length} firma) tekrar mutabakat hatırlatması iletilecektir. Devam edilsin mi?`;
    if (!window.confirm(confirmMsg)) return;

    try {
      setIsRemindingBulk(true);
      const res = await db.remindPendingReconciliations(undefined, minDays, stage);
      if (res?.job) {
        setReconBulkJob(res.job);
      } else {
        await loadReconBulkJob();
      }
      setSuccessMsg(res.message || 'Hatırlatma gönderim kuyruğu başlatıldı.');
    } catch (err: any) {
      setErrorMsg(err.message || 'Hatırlatma başlatılamadı.');
    } finally {
      setIsRemindingBulk(false);
    }
  };

  const handleExportZip = async (period?: string) => {
    if (isExportingZip) return;
    try {
      setIsExportingZip(true);
      await db.downloadReconciliationZip(period, 'APPROVED');
      setSuccessMsg('Onaylı mutabakat PDF arşivi (ZIP) başarıyla indirildi.');
    } catch (err: any) {
      setErrorMsg(err.message || 'ZIP arşivi indirilemedi: ' + err.message);
    } finally {
      setIsExportingZip(false);
    }
  };

  const handleExportApprovedToExcel = () => {
    if (filteredApproved.length === 0) return;
    const exportData = filteredApproved.map((item, idx) => {
      const recBal = Number(item.balance) || 0;
      const currBal = Number(item.current_balance !== undefined ? item.current_balance : item.balance) || 0;
      const diff = currBal - recBal;
      return {
        'Sıra': idx + 1,
        'Firma Adı': item.firm_name,
        'Telefon': item.phone || '',
        'E-Posta': item.email || '',
        'Son Mutabakat Dönemi': item.period,
        'Müşteri Onay Zamanı': item.response_at ? new Date(item.response_at).toLocaleString('tr-TR') : '',
        'O Sıra Olan Bakiye (TL)': recBal,
        'Anlık Güncel Bakiye (TL)': currBal,
        'Bakiye Değişimi (TL)': diff,
        'Durum': Math.abs(diff) < 0.01 ? 'Bakiye Denk (Değişmedi)' : diff > 0 ? 'Borç Arttı (+)' : 'Ödeme/Alacak Arttı (-)',
        'Onaylayan Yetkili': item.responder_name ? `${item.responder_name} (${item.responder_title || 'Yetkili'})` : '',
        'Onay IP': item.client_ip || ''
      };
    });
    const ws = XLSX.utils.json_to_sheet(exportData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Mutabık Firmalar");
    XLSX.writeFile(wb, `Mutabik_Firmalar_Listesi_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  const loadQuarterSchedules = async () => {
    try {
      const year = new Date(selectedPeriod || new Date()).getFullYear();
      const res = await db.getReconciliationSchedules(year);
      setQuarterSchedules(res.schedules || []);
      detectActiveQuarter(selectedPeriod, res.schedules || []);
    } catch (_) {}
  };

  const detectActiveQuarter = (period: string, schedules: QuarterScheduleInfo[]) => {
    if (!period) return;
    const match = schedules.find(s => s.cutoffDate === period);
    if (match) setSelectedQuarterKey(match.quarterKey);
    else {
      const m = parseInt(period.split('-')[1], 10);
      if (m === 3) setSelectedQuarterKey('Q1');
      else if (m === 6) setSelectedQuarterKey('Q2');
      else if (m === 9) setSelectedQuarterKey('Q3');
      else if (m === 12) setSelectedQuarterKey('Q4');
      else setSelectedQuarterKey(null);
    }
  };

  const handleSelectQuarter = (qKey: 'Q1' | 'Q2' | 'Q3' | 'Q4') => {
    setSelectedQuarterKey(qKey);
    const targetSched = quarterSchedules.find(s => s.quarterKey === qKey);
    if (targetSched) {
      setSelectedPeriod(targetSched.cutoffDate);
    } else {
      const year = new Date().getFullYear();
      if (qKey === 'Q1') setSelectedPeriod(`${year}-03-31`);
      else if (qKey === 'Q2') setSelectedPeriod(`${year}-06-30`);
      else if (qKey === 'Q3') setSelectedPeriod(`${year}-09-30`);
      else if (qKey === 'Q4') setSelectedPeriod(`${year}-12-31`);
    }
  };

  const openPreviewModal = async (stage: ReconciliationStage) => {
    try {
      setIsLoadingPreview(true);
      setPreviewStage(stage);
      const data = await db.getTemplatePreview(stage, selectedPeriod);
      setPreviewData(data);
    } catch (e: any) {
      setErrorMsg('Şablon önizleme yüklenemedi: ' + e.message);
    } finally {
      setIsLoadingPreview(false);
    }
  };

  const handleConfirmEarlySend = async () => {
    if (!earlySendWarning) return;
    const { action, targetId, stage } = earlySendWarning;
    setEarlySendWarning(null);

    if (action === 'single' && targetId) {
      const targetItem = items.find(i => i.id === targetId) || pendingItems.find(i => i.id === targetId);
      if (targetItem) {
        await handleSendSingle(targetItem, stage || 'INITIAL', true);
      }
    } else if (action === 'batch') {
      await handleStartBatch(stage || 'INITIAL', true);
    }
  };

  const isAutopilotActive = autopilotStatus ? autopilotStatus.autopilotActive === true : false;

  return (
    <div className="space-y-3.5 animate-in fade-in duration-200">
      
      {/* 1. ÜST BAŞLIK & ENTEGRASYON DURUMLARI */}
      <header className="flex flex-col xl:flex-row xl:items-center justify-between gap-2.5 pb-2.5 border-b border-slate-800">
        <h2 className="text-xl font-bold text-slate-100 flex items-center gap-2">
          <Bot className="w-5 h-5 text-emerald-400" />
          Cari Mutabakat
        </h2>

        {/* Durum Işıkları & Entegrasyon Rozetleri */}
        <div className="flex flex-wrap items-center gap-2 self-start xl:self-auto">
          
          {/* WhatsApp Durum Işığı */}
          <div className="flex items-center gap-2 p-1.5 px-3 rounded-xl bg-slate-900 border border-slate-800 shadow-sm">
            <div className={`w-2 h-2 rounded-full ${waStatus.isConnected ? 'bg-emerald-400 animate-pulse' : 'bg-rose-500'}`} />
            <div className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
              <Smartphone className="w-3.5 h-3.5 text-emerald-400" />
              <span>{waStatus.isConnected ? (waStatus.phoneNumber || 'WhatsApp Bağlı') : 'WhatsApp Bağlı Değil'}</span>
            </div>
            <div className="pl-1.5 border-l border-slate-800">
              {waStatus.isConnected ? (
                <button
                  type="button"
                  onClick={handleDisconnectWhatsApp}
                  className="p-1 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-slate-800 transition-colors"
                  title="WhatsApp Bağlantısını Kes"
                >
                  <Power className="w-3 h-3" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleRestartWhatsApp}
                  disabled={isLoadingWa}
                  className="px-2 py-0.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-white text-[10.5px] font-bold flex items-center gap-1 transition-colors"
                >
                  {isLoadingWa ? <Loader2 className="w-3 h-3 animate-spin" /> : <QrCode className="w-3 h-3" />}
                  <span>QR Bağla</span>
                </button>
              )}
            </div>
          </div>

          {/* E-Posta / SMTP Durum Işığı */}
          <div className="flex items-center gap-2 p-1.5 px-3 rounded-xl bg-slate-900 border border-slate-800 shadow-sm">
            <div className={`w-2 h-2 rounded-full ${smtpConfig.configured ? 'bg-sky-400' : 'bg-amber-500'}`} />
            <div className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
              <Mail className="w-3.5 h-3.5 text-sky-400" />
              <span>{smtpConfig.configured ? (smtpConfig.from_address || smtpConfig.user) : 'SMTP Yapılandırılmadı'}</span>
            </div>
            <div className="pl-1.5 border-l border-slate-800">
              <button
                type="button"
                onClick={() => setShowSmtpModal(true)}
                className="px-2 py-0.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-sky-400 text-[10.5px] font-bold flex items-center gap-1 transition-colors border border-slate-700"
                title="E-Posta (SMTP) Sunucu Ayarlarını Yapılandır"
              >
                <Settings className="w-3 h-3" />
                <span>SMTP</span>
              </button>
            </div>
          </div>

          {/* 🔔 YÖNETİCİ NUMARASI DURUM IŞIĞI (TIKLAYARAK ANINDA NUMARA YAZMA & DÜZENLEME) */}
          <button
            type="button"
            onClick={() => {
              setTempManagerPhone(managerPhone);
              setManagerModalError('');
              setManagerModalSuccess('');
              setShowManagerModal(true);
            }}
            className={`flex items-center gap-2 py-1 px-3 rounded-xl border shadow-sm transition-all group cursor-pointer text-left ${
              managerPhone 
                ? 'bg-slate-900 hover:bg-slate-800/80 border-amber-500/40 hover:border-amber-400' 
                : 'bg-rose-950/40 hover:bg-rose-900/50 border-rose-500/60 hover:border-rose-400 animate-pulse'
            }`}
            title="Müşteri yanıtlarının (Onay / İtiraz) anında geleceği yönetici WhatsApp numarasını belirlemek veya değiştirmek için tıklayın"
          >
            <div className="relative">
              <div className={`w-2.5 h-2.5 rounded-full ${managerPhone ? 'bg-amber-400 animate-pulse' : 'bg-rose-500 animate-ping'}`} />
              {managerPhone && <div className="w-2.5 h-2.5 rounded-full bg-amber-400/40 absolute inset-0 animate-ping" />}
            </div>
            <div>
              <div className={`text-[9.5px] font-bold leading-none ${managerPhone ? 'text-slate-400' : 'text-rose-300'}`}>
                {managerPhone ? 'Yönetici Bildirim Hattı' : '⚠️ Yönetici Numarası Yok'}
              </div>
              <div className="text-xs font-bold text-white mt-0.5 flex items-center gap-1.5 font-mono">
                {managerPhone ? (
                  <>
                    <span className="text-amber-300">{managerPhone}</span>
                    <Edit2 className="w-2.5 h-2.5 text-amber-400 opacity-60 group-hover:opacity-100 transition-opacity" />
                  </>
                ) : (
                  <>
                    <span className="text-rose-200">Numara Yaz / Belirle</span>
                    <span className="text-[10px] text-rose-300 underline">Tıkla ↗</span>
                  </>
                )}
              </div>
            </div>
          </button>

        </div>
      </header>

      {/* BİLDİRİMLER */}
      {successMsg && (
        <div className="bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 p-3 rounded-xl flex items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
            <span className="font-medium">{successMsg}</span>
          </div>
          <button onClick={() => setSuccessMsg('')} className="text-emerald-400/60 hover:text-emerald-300">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="bg-rose-500/10 border border-rose-500/30 text-rose-400 p-3 rounded-xl flex items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
            <span className="font-medium">{errorMsg}</span>
          </div>
          <button onClick={() => setErrorMsg('')} className="text-rose-400/60 hover:text-rose-300">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* 2. OTOMATİK GÖNDERİM (OTOPİLOT) KONTROL ŞERİDİ */}
      <div className={`border rounded-2xl px-3.5 py-2.5 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-3 transition-colors ${
        isAutopilotActive
          ? 'bg-slate-900 border-emerald-500/35'
          : 'bg-slate-900 border-rose-500/40'
      }`}>
        <div className="flex items-center gap-3 min-w-0">
          <div className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${
            isAutopilotActive
              ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400'
              : 'bg-rose-500/15 border-rose-500/40 text-rose-400'
          }`}>
            {isAutopilotActive ? <Zap className="w-4 h-4" /> : <Power className="w-4 h-4" />}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10.5px] font-extrabold border ${
                isAutopilotActive
                  ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                  : 'bg-rose-500/20 text-rose-300 border-rose-500/40'
              }`}>
                <span className={`w-1.5 h-1.5 rounded-full ${isAutopilotActive ? 'bg-emerald-400 animate-pulse' : 'bg-rose-400'}`} />
                {isAutopilotActive ? 'Otomatik Gönderim: DEVREDE' : 'Otomatik Gönderim: İPTAL / KAPALI'}
              </span>

              {isAutopilotActive && autopilotStatus?.nextScheduledEvent && (
                <span className="text-[11px] text-slate-300 font-medium truncate">
                  Sıradaki: <strong className="text-white">{autopilotStatus.nextScheduledEvent.quarterName} • {autopilotStatus.nextScheduledEvent.stageName}</strong>{' '}
                  ({formatDateTR(autopilotStatus.nextScheduledEvent.targetDate)}
                  {autopilotStatus.nextScheduledEvent.isToday
                    ? ' — BUGÜN'
                    : `, ${autopilotStatus.nextScheduledEvent.daysRemaining} gün`})
                </span>
              )}
            </div>
            {!isAutopilotActive && (
              <p className="text-[11px] text-rose-200/80 mt-0.5">
                Otomatik çeyrek dönem gönderimleri ve hatırlatmalar durduruldu. Yalnızca manuel gönderim çalışır.
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap justify-end">
          <button
            type="button"
            onClick={handleToggleAutopilot}
            disabled={isTogglingAutopilot}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors disabled:opacity-50 ${
              isAutopilotActive
                ? 'bg-rose-600/90 hover:bg-rose-500 text-white border border-rose-500/50'
                : 'bg-emerald-600 hover:bg-emerald-500 text-white border border-emerald-500/50'
            }`}
            title={isAutopilotActive ? 'Otomatik gönderim ve hatırlatmaları durdur' : 'Otomatik gönderim ve hatırlatmaları tekrar başlat'}
          >
            {isTogglingAutopilot ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Power className="w-3.5 h-3.5" />
            )}
            <span>{isAutopilotActive ? 'Otomatik Gönderimi Kapat' : 'Otomatik Gönderimi Devreye Al'}</span>
          </button>

          <button
            type="button"
            onClick={openAutopilotSettingsModal}
            className="px-2.5 py-1.5 rounded-xl bg-blue-600/20 hover:bg-blue-600/30 text-blue-300 border border-blue-500/40 text-xs font-semibold flex items-center gap-1.5 transition-colors"
            title="Otomatik gönderim ve hatırlatma tarihlerini ayarla"
          >
            <Settings className="w-3.5 h-3.5 text-blue-400" />
            <span>Ayarlar</span>
          </button>

          <button
            type="button"
            onClick={() => setShowAntiBanModal(true)}
            className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 border transition-colors ${
              antiBanStatus?.config?.enabled === false
                ? 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700'
                : 'bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border-amber-500/40'
            }`}
            title="WhatsApp hız limiti, parti molası, günlük kota ve E-posta öncelikli mod ayarları"
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            <span>
              WP Anti-Ban
              {antiBanStatus ? ` (${antiBanStatus.todayWaSentCount}/${antiBanStatus.config.dailyLimit})` : ''}
            </span>
          </button>

          {isAutopilotActive && (
            <button
              type="button"
              onClick={handleRunAutopilotCheck}
              disabled={isRunningAutopilotCheck}
              className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold flex items-center gap-1.5 transition-colors disabled:opacity-50"
              title="Bugüne denk gelen görevleri şimdi kontrol et"
            >
              {isRunningAutopilotCheck ? <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" /> : <RefreshCw className="w-3.5 h-3.5 text-emerald-400" />}
              <span>Kontrol Et</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowAutopilotLogsModal(true)}
            className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 text-xs font-semibold flex items-center gap-1"
            title="Otomatik gönderim günlüklerini görüntüle"
          >
            <Clock className="w-3.5 h-3.5 text-slate-400" />
            <span>Günlükler</span>
          </button>
        </div>
      </div>

      {/* SUNUCU ARKA PLAN TOPLU MUTABAKAT GÖNDERİM KARTI */}
      {reconBulkJob && (() => {
        const total = Number(reconBulkJob.total_count) || 0;
        const sent = Number(reconBulkJob.sent_count) || 0;
        const failed = Number(reconBulkJob.failed_count) || 0;
        const pending = Number(reconBulkJob.pending_count) || 0;
        const pct = total > 0 ? Math.min(100, Math.round(((sent + failed) / total) * 100)) : 0;
        const isRunning = reconBulkJob.status === 'RUNNING';
        const isPaused = reconBulkJob.status === 'PAUSED';
        const canResume = !isRunning && (isPaused || pending > 0 || failed > 0);
        return (
          <div className={`rounded-2xl border px-3.5 py-2.5 shadow-sm flex flex-col gap-2 ${
            isRunning
              ? 'bg-emerald-950/35 border-emerald-500/40'
              : isPaused
                ? 'bg-amber-950/35 border-amber-500/40'
                : failed > 0
                  ? 'bg-rose-950/30 border-rose-500/40'
                  : 'bg-slate-900 border-slate-700'
          }`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                {isRunning ? (
                  <Loader2 className="w-4 h-4 animate-spin text-emerald-400 shrink-0" />
                ) : isPaused ? (
                  <Clock className="w-4 h-4 text-amber-400 shrink-0" />
                ) : failed > 0 ? (
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                )}
                <div className="min-w-0">
                  <div className="text-xs font-bold text-white flex items-center gap-2 flex-wrap">
                    <span>{reconBulkJob.title || 'Arka Plan Toplu Mutabakat Gönderimi'}</span>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold border ${
                      isRunning ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' :
                      isPaused ? 'bg-amber-500/20 text-amber-300 border-amber-500/40' :
                      failed > 0 ? 'bg-rose-500/20 text-rose-300 border-rose-500/40' :
                      'bg-blue-500/20 text-blue-300 border-blue-500/40'
                    }`}>
                      {isRunning ? 'ARKA PLANDA GÖNDERİLİYOR' : isPaused ? 'DURDURULDU' : 'TAMAMLANDI'}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-300 mt-0.5">
                    <strong>{sent}</strong>/{total} gönderildi
                    {failed > 0 && <span className="text-rose-300"> • <strong>{failed}</strong> hata</span>}
                    {pending > 0 && <span className="text-amber-300"> • <strong>{pending}</strong> bekliyor</span>}
                    {reconBulkJob.current_label && <span className="text-slate-400"> • {reconBulkJob.current_label}</span>}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                {isRunning && (
                  <button
                    type="button"
                    disabled={isControllingReconJob}
                    onClick={handlePauseReconBulkJob}
                    className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold disabled:opacity-50"
                  >
                    Durdur
                  </button>
                )}
                {canResume && (
                  <button
                    type="button"
                    disabled={isControllingReconJob}
                    onClick={handleResumeReconBulkJob}
                    className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1 disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>Kaldığı Yerden Devam Et</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={isControllingReconJob}
                  onClick={handleClearReconBulkJob}
                  className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold border border-slate-700 disabled:opacity-50"
                  title="Kuyruk kartını kapat ve temizle"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="w-full h-1.5 bg-slate-950 rounded-full overflow-hidden">
              <div className="h-full bg-emerald-500 transition-all duration-300" style={{ width: `${pct}%` }} />
            </div>

            <div className="text-[10.5px] text-slate-400">
              Sunucu arka planda gönderiyor — tarayıcıyı kapatsanız veya oturumdan çıksanız da devam eder.
              {reconBulkJob.last_error && <span className="text-rose-300 ml-2">Son hata: {reconBulkJob.last_error}</span>}
            </div>
          </div>
        );
      })()}

      {/* 3. TARİH SEÇİMİ & HIZLI İŞLEMLER ÇUBUĞU */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl px-3.5 py-2.5 shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-2 bg-slate-950 border border-slate-700 rounded-xl px-2.5 py-1.5">
            <Calendar className="w-3.5 h-3.5 text-blue-400 shrink-0" />
            <span className="text-[11px] font-semibold text-slate-400 whitespace-nowrap">Tarih:</span>
            <input
              type="date"
              value={selectedPeriod}
              onChange={(e) => {
                setSelectedPeriod(e.target.value);
                setSelectedQuarterKey(null);
              }}
              className="bg-transparent text-xs font-bold text-white outline-none cursor-pointer"
            />
          </div>

          <div className="flex items-center gap-1 bg-slate-950 border border-slate-800 rounded-xl p-0.5">
            {(['Q1', 'Q2', 'Q3', 'Q4'] as const).map(qKey => (
              <button
                key={qKey}
                type="button"
                onClick={() => handleSelectQuarter(qKey)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors ${
                  selectedQuarterKey === qKey
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'text-slate-400 hover:text-white hover:bg-slate-800'
                }`}
              >
                {qKey}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handlePrepareList}
            disabled={isPreparing}
            className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold flex items-center gap-1.5 transition-colors disabled:opacity-50"
          >
            {isPreparing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
            <span>Listeyi Hazırla</span>
          </button>

          <button
            type="button"
            onClick={() => setShowBatchModal(true)}
            disabled={isSendingBatch || items.length === 0}
            className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 transition-colors disabled:opacity-40"
            title="Seçili tarihteki bekleyen mutabakatları toplu gönder"
          >
            {isSendingBatch ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
            <span>Toplu Gönder</span>
          </button>
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <button
            type="button"
            onClick={() => setShowManualTools(!showManualTools)}
            className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1 border transition-colors ${
              showManualTools
                ? 'bg-slate-800 text-white border-slate-600'
                : 'bg-slate-950 text-slate-300 border-slate-800 hover:border-slate-700 hover:text-white'
            }`}
            title="4 aşamalı yasal takvim ve mesaj şablonlarını göster/gizle"
          >
            <Calendar className="w-3.5 h-3.5 text-slate-400" />
            <span>Takvim & Şablon</span>
            {showManualTools ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>

          <button
            type="button"
            onClick={openBulkContactModal}
            className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold flex items-center gap-1.5 transition-colors"
            title="Tüm firmaların telefon ve e-posta bilgilerini tek ekrandan düzenle"
          >
            <Phone className="w-3.5 h-3.5" />
            <span>İletişim Gir</span>
            {stats.missingContact > 0 && (
              <span className="bg-amber-400 text-slate-950 text-[10px] font-extrabold px-1.5 rounded-full">
                {stats.missingContact} eksik
              </span>
            )}
          </button>
        </div>
      </div>

      {/* 4. TEK KOMPAKT 4'LÜ SEKME & ÖZET ÇUBUĞU (MÜKERRER KARTLAR KALDIRILDI) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        <button
          type="button"
          onClick={() => setActiveTab('DISPUTED')}
          className={`p-3 rounded-xl border text-left transition-all flex items-center justify-between gap-2 ${
            activeTab === 'DISPUTED'
              ? 'bg-rose-950/50 border-rose-500 ring-1 ring-rose-500/40 shadow-md'
              : 'bg-slate-900 border-slate-800 hover:border-rose-500/50'
          }`}
        >
          <div className="min-w-0">
            <div className="text-[11px] font-bold text-rose-300 flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Fark / İtiraz</span>
            </div>
            <div className="flex items-center gap-2 mt-1">
              <span className="text-2xl font-extrabold text-white font-mono leading-none">{effectiveDisputed.length}</span>
              {effectiveDisputed.length > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-rose-500/25 text-rose-200 text-[9.5px] font-bold border border-rose-500/40 animate-pulse">
                  İncele
                </span>
              )}
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('PENDING')}
          className={`p-3 rounded-xl border text-left transition-all flex items-center justify-between gap-2 ${
            activeTab === 'PENDING'
              ? 'bg-amber-950/50 border-amber-500 ring-1 ring-amber-500/40 shadow-md'
              : 'bg-slate-900 border-slate-800 hover:border-amber-500/50'
          }`}
        >
          <div className="min-w-0">
            <div className="text-[11px] font-bold text-amber-300 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Onay Bekleyenler</span>
            </div>
            <div className="flex items-center gap-2 mt-1">
              <span className="text-2xl font-extrabold text-white font-mono leading-none">{pendingItems.length}</span>
              {overduePendingCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-rose-500/20 text-rose-300 text-[9.5px] font-bold border border-rose-500/30">
                  {overduePendingCount} geciken
                </span>
              )}
            </div>
          </div>
        </button>

        <div
          onClick={() => setActiveTab('APPROVED')}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') setActiveTab('APPROVED'); }}
          className={`p-3 rounded-xl border text-left transition-all cursor-pointer flex items-center justify-between gap-2 ${
            activeTab === 'APPROVED'
              ? 'bg-emerald-950/50 border-emerald-500 ring-1 ring-emerald-500/40 shadow-md'
              : 'bg-slate-900 border-slate-800 hover:border-emerald-500/50'
          }`}
        >
          <div className="min-w-0">
            <div className="text-[11px] font-bold text-emerald-300 flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Mutabıklar & Arşiv</span>
            </div>
            <div className="text-2xl font-extrabold text-white font-mono leading-none mt-1">
              {approvedItems.filter(i => i.is_latest).length}
            </div>
          </div>
          <div className="flex flex-col gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => handleExportZip()}
              disabled={approvedItems.length === 0 || isExportingZip}
              className="px-2 py-0.5 rounded-md bg-sky-700/80 hover:bg-sky-600 text-sky-100 text-[10px] font-bold flex items-center gap-1 disabled:opacity-40"
              title="Onaylı PDF arşivini ZIP indir"
            >
              <Archive className="w-3 h-3" />
              <span>ZIP</span>
            </button>
            <button
              type="button"
              onClick={handleExportApprovedToExcel}
              disabled={filteredApproved.length === 0}
              className="px-2 py-0.5 rounded-md bg-emerald-700 hover:bg-emerald-600 text-emerald-100 text-[10px] font-bold flex items-center gap-1 disabled:opacity-40"
              title="Onaylı listeyi Excel indir"
            >
              <FileSpreadsheet className="w-3 h-3" />
              <span>Excel</span>
            </button>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setActiveTab('ALL')}
          className={`p-3 rounded-xl border text-left transition-all flex items-center justify-between gap-2 ${
            activeTab === 'ALL'
              ? 'bg-slate-800 border-slate-500 ring-1 ring-slate-500/40 shadow-md'
              : 'bg-slate-900 border-slate-800 hover:border-slate-600'
          }`}
        >
          <div className="min-w-0">
            <div className="text-[11px] font-bold text-slate-300 flex items-center gap-1.5">
              <FileText className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Tüm Firmalar</span>
            </div>
            <div className="text-2xl font-extrabold text-white font-mono leading-none mt-1">{items.length}</div>
          </div>
        </button>
      </div>

      {/* 4B. YASAL TAKVİM & MESAJ ŞABLONLARI (İSTEĞE BAĞLI AÇILIR PANEL) */}
      {showManualTools && (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-3.5 space-y-2.5 animate-in fade-in">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-emerald-400" />
              4 Aşamalı Yasal Takvim & Mesaj Şablonları
              {selectedQuarterKey && <span className="text-emerald-400">({selectedQuarterKey})</span>}
            </span>
            <button
              type="button"
              onClick={() => setShowManualTools(false)}
              className="text-slate-400 hover:text-white p-1"
              title="Kapat"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          {(() => {
            const activeSchedule = quarterSchedules.find(s => s.quarterKey === selectedQuarterKey) || quarterSchedules[2];
            if (!activeSchedule) {
              return <div className="text-xs text-slate-400 py-2">Takvim bilgisi yükleniyor...</div>;
            }
            return (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-2.5">
                {activeSchedule.stages.map((st, idx) => {
                  const stageColors = {
                    'INITIAL': { border: 'border-sky-500/30', bg: 'bg-sky-500/5', badge: 'bg-sky-500/20 text-sky-300 border-sky-500/30', btn: 'bg-sky-600 hover:bg-sky-500 text-white' },
                    'REMINDER_1': { border: 'border-amber-500/30', bg: 'bg-amber-500/5', badge: 'bg-amber-500/20 text-amber-300 border-amber-500/30', btn: 'bg-amber-600 hover:bg-amber-500 text-white' },
                    'REMINDER_2': { border: 'border-orange-500/30', bg: 'bg-orange-500/5', badge: 'bg-orange-500/20 text-orange-300 border-orange-500/30', btn: 'bg-orange-600 hover:bg-orange-500 text-white' },
                    'FINAL_NOTICE': { border: 'border-rose-500/30', bg: 'bg-rose-500/5', badge: 'bg-rose-500/20 text-rose-300 border-rose-500/30', btn: 'bg-rose-600 hover:bg-rose-500 text-white' }
                  }[st.stage];
                  return (
                    <div key={st.stage} className={`p-3 rounded-xl border ${stageColors.border} ${stageColors.bg} flex flex-col justify-between gap-2`}>
                      <div>
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-[10px] font-bold text-slate-400 uppercase">Aşama {idx + 1}</span>
                          <span className={`text-[9.5px] px-1.5 py-0.5 rounded font-semibold border ${stageColors.badge}`}>{st.targetDesc}</span>
                        </div>
                        <div className="text-xs font-bold text-white mt-1">{st.name}</div>
                        <p className="text-[10.5px] text-slate-300 mt-1 leading-snug">{st.ruleDesc}</p>
                        {st.weekendNote && (
                          <div className="mt-1.5 text-[9.5px] text-amber-300/90 bg-amber-500/10 border border-amber-500/20 px-1.5 py-0.5 rounded">
                            {st.weekendNote}
                          </div>
                        )}
                      </div>
                      <div className="pt-2 border-t border-slate-800/60 flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            if (st.stage === 'INITIAL') setShowBatchModal(true);
                            else handleBulkRemind(st.stage);
                          }}
                          className={`flex-1 py-1 px-2 rounded-lg text-[10.5px] font-bold transition-colors ${stageColors.btn}`}
                        >
                          {st.stage === 'INITIAL' ? 'İlk Gönder' : 'Hatırlat'}
                        </button>
                        <button
                          type="button"
                          onClick={() => openPreviewModal(st.stage)}
                          className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[10.5px] font-semibold border border-slate-700 transition-colors"
                          title="Mesaj şablonunu önizle"
                        >
                          Şablon
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })()}
        </div>
      )}

      {/* 5. SEKME İÇERİKLERİ */}
      <div className="space-y-4">
        
        {/* ============================================================ */}
        {/* SEKME 1: ⚠️ İNCELEME GEREKENLER (FARK / İTİRAZ BİLDİRİMLERİ) */}
        {/* ============================================================ */}
        {activeTab === 'DISPUTED' && (
          <div className="space-y-3 animate-in fade-in">
            {effectiveDisputed.length === 0 ? (
              <div className="text-center py-12 px-4 rounded-2xl bg-slate-900/60 border border-slate-800 text-slate-400">
                <CheckCircle2 className="w-10 h-10 mx-auto text-emerald-400 mb-2 opacity-80" />
                <h4 className="text-white font-bold text-sm">Harika! İncelenmesi gereken bir bakiye itirazı veya ekstre farkı bulunmuyor.</h4>
                <p className="text-xs text-slate-400 mt-1 max-w-md mx-auto">
                  Müşterileriniz mutabakat linki üzerinden "Mutabık Değiliz" seçip açıklama veya ekstre yüklediğinde burada listelenir ve yönetici WhatsApp hattına anlık bildirim düşer.
                </p>
              </div>
            ) : (
              <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden shadow-lg">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-950 border-b border-slate-800 text-slate-400 font-semibold text-[11px]">
                      <tr>
                        <th className="py-2.5 px-2.5">Firma & İletişim</th>
                        <th className="py-2.5 px-2">Dönem</th>
                        <th className="py-2.5 px-2">Yetkili</th>
                        <th className="py-2.5 px-2 text-right">Bizdeki</th>
                        <th className="py-2.5 px-2 text-right">Beyan</th>
                        <th className="py-2.5 px-2 text-center">Fark</th>
                        <th className="py-2.5 px-2">Not & Belge</th>
                        <th className="py-2.5 px-2.5 text-right">İşlem</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      {effectiveDisputed.map((item) => {
                        const recBal = Number(item.balance) || 0;
                        const clientBal = item.response_balance != null ? Number(item.response_balance) : null;
                        const diff = clientBal != null ? (recBal - clientBal) : null;
                        const cleanPhone = (item.phone || '').replace(/\D/g, '');

                        return (
                          <tr key={item.id} className="hover:bg-slate-800/40 transition-colors">
                            {/* Firma Adı & İletişim */}
                            <td className="py-2 px-2.5 max-w-[190px]">
                              <div className="font-semibold text-white text-xs leading-tight truncate" title={item.firm_name}>{item.firm_name}</div>
                              <div className="flex items-center gap-1.5 mt-0.5 text-[10px] text-slate-400 flex-wrap">
                                {item.phone && (
                                  <span className="font-mono text-emerald-400 flex items-center gap-0.5">
                                    <Phone className="w-2.5 h-2.5" /> {item.phone}
                                  </span>
                                )}
                                {item.email && (
                                  <span className="text-sky-400 truncate max-w-[125px]" title={item.email}>
                                    {item.email}
                                  </span>
                                )}
                              </div>
                            </td>

                            {/* Dönem & İtiraz Zamanı */}
                            <td className="py-2 px-2 whitespace-nowrap">
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-800 text-slate-200 font-mono text-[10px] border border-slate-700">
                                {formatDateTR(item.period)}
                              </span>
                              {item.response_at && (
                                <div className="text-[9.5px] text-rose-300/80 mt-0.5">
                                  {new Date(item.response_at).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' })}
                                </div>
                              )}
                            </td>

                            {/* İtiraz Eden Yetkili */}
                            <td className="py-2 px-2 whitespace-nowrap" title={item.client_ip ? `IP: ${item.client_ip}` : undefined}>
                              <div className="font-semibold text-rose-300 text-[11px]">
                                {item.responder_name || 'Yetkili'}
                              </div>
                              <div className="text-[9.5px] text-slate-400">
                                {item.responder_title || 'Yetkili'}
                              </div>
                            </td>

                            {/* Bizdeki Bakiye */}
                            <td className="py-2 px-2 text-right font-mono font-bold whitespace-nowrap text-[11px]">
                              {recBal > 0 ? (
                                <span className="text-rose-400">{recBal.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} ₺</span>
                              ) : recBal < 0 ? (
                                <span className="text-emerald-400">-{Math.abs(recBal).toLocaleString('tr-TR', { minimumFractionDigits: 2 })} ₺</span>
                              ) : (
                                <span className="text-slate-400">0,00 ₺</span>
                              )}
                            </td>

                            {/* Müşterinin Belirttiği */}
                            <td className="py-2 px-2 text-right font-mono font-bold whitespace-nowrap text-[11px]">
                              {clientBal != null ? (
                                <span className="text-amber-300 font-bold">{clientBal.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} ₺</span>
                              ) : (
                                <span className="text-slate-500 italic text-[10px]">—</span>
                              )}
                            </td>

                            {/* Fark Durumu */}
                            <td className="py-2 px-2 text-center whitespace-nowrap">
                              {diff != null ? (
                                Math.abs(diff) < 0.01 ? (
                                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 text-[10px] font-bold">
                                    <Check className="w-3 h-3" /> Denk
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-300 border border-rose-500/30 text-[10px] font-bold" title="Kayıtlarımız ile müşteri bildirimi arasındaki bakiye farkı">
                                    {Math.abs(diff).toLocaleString('tr-TR', { minimumFractionDigits: 2 })} ₺
                                  </span>
                                )
                              ) : (
                                <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-400 text-[10px] font-bold">
                                  Fark
                                </span>
                              )}
                            </td>

                            {/* Müşteri Notu & Belge */}
                            <td className="py-2 px-2 max-w-[175px]">
                              {item.response_note ? (
                                <div 
                                  className="text-slate-300 text-[11px] truncate cursor-pointer hover:text-white hover:underline"
                                  onClick={() => setSelectedDisputeItem(item)}
                                  title={item.response_note}
                                >
                                  "{item.response_note}"
                                </div>
                              ) : (
                                <div className="text-slate-500 italic text-[10px]">Açıklama yok</div>
                              )}

                              {item.dispute_file_name ? (
                                <div className="mt-1">
                                  <a
                                    href={`/api/mutabakat/dispute-file/${item.token}`}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-sky-500/20 hover:bg-sky-500/30 text-sky-300 border border-sky-500/30 text-[9.5px] font-bold transition-colors"
                                    title="Karşı firmanın yüklediği ekstreyi indir / aç"
                                  >
                                    <Paperclip className="w-2.5 h-2.5 text-sky-400 shrink-0" />
                                    <span className="truncate max-w-[115px] font-mono">{item.dispute_file_name}</span>
                                    <Download className="w-2.5 h-2.5 text-sky-300 shrink-0" />
                                  </a>
                                </div>
                              ) : (
                                <div className="text-[9.5px] text-slate-500 mt-0.5">Belge yok</div>
                              )}
                            </td>

                            {/* İşlemler */}
                            <td className="py-2 px-2.5 text-right whitespace-nowrap">
                              <div className="flex items-center justify-end gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleOpenResolveModal(item)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[11px] shadow-sm shadow-emerald-950 transition-all hover:scale-105 mr-1"
                                  title="İtirazı Çözümle (Bizim Bakiye veya Müşteri Beyanını Sisteme İşle)"
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  <span>Çözümle</span>
                                </button>
                                {cleanPhone && (
                                  <a
                                    href={`https://wa.me/90${cleanPhone.replace(/^0+/, '').replace(/^90/, '')}`}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="p-1 rounded bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 transition-colors"
                                    title="Müşteriyle WhatsApp'tan İletişime Geç"
                                  >
                                    <MessageSquare className="w-3.5 h-3.5" />
                                  </a>
                                )}
                                <button
                                  type="button"
                                  onClick={() => setSelectedDisputeItem(item)}
                                  className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors"
                                  title="İtiraz Detaylarını Gör"
                                >
                                  <FileText className="w-3.5 h-3.5" />
                                </button>
                                <a
                                  href={`/mutabakat/${item.token}/pdf`}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors"
                                  title="Resmi Mutabakat Mektubunu İndir / Önizle (PDF)"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                </a>
                                <button
                                  type="button"
                                  onClick={() => handleCopyLink(item.token)}
                                  className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors"
                                  title="Onay Linkini Kopyala"
                                >
                                  {copiedToken === item.token ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleResetStatus(item.id)}
                                  className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-rose-400 transition-colors"
                                  title="Durumu Sıfırla (Gönderilmediye Al)"
                                >
                                  <RefreshCw className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ============================================================ */}
        {/* SEKME 2: ⏳ MÜŞTERİ ONAYI BEKLEYENLER */}
        {/* ============================================================ */}
        {activeTab === 'PENDING' && (
          <div className="space-y-3 animate-in fade-in">
            {/* Üst Filtre & Toplu Hatırlatma Butonları */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-900 p-3 rounded-xl border border-slate-800">
              <div className="flex items-center gap-2">
                <div className="flex items-center bg-slate-950 p-0.5 rounded-lg border border-slate-800 text-xs">
                  <button
                    type="button"
                    onClick={() => setPendingFilter('ALL')}
                    className={`px-3 py-1 rounded-md transition-all font-semibold ${pendingFilter === 'ALL' ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30' : 'text-slate-400 hover:text-slate-200'}`}
                  >
                    Tümü ({pendingItems.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingFilter('OVERDUE')}
                    className={`px-3 py-1 rounded-md transition-all font-semibold flex items-center gap-1.5 ${pendingFilter === 'OVERDUE' ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30' : 'text-slate-400 hover:text-slate-200'}`}
                  >
                    <span>⏳ 3+ Gün Bekleyenler</span>
                    <span className="px-1.5 py-0.2 rounded-full bg-rose-500/30 text-rose-200 text-[10px] font-bold">{overduePendingCount}</span>
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleBulkRemind('REMINDER_1', pendingFilter === 'OVERDUE' ? 3 : 0)}
                  disabled={filteredPending.length === 0 || isRemindingBulk}
                  className="px-3.5 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold flex items-center gap-1.5 transition-colors disabled:opacity-40 shadow-sm"
                  title="Listelenen tüm firmalara otomatik hatırlatma gönder"
                >
                  {isRemindingBulk ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Bell className="w-3.5 h-3.5" />}
                  <span>{pendingFilter === 'OVERDUE' ? 'Gecikenlere Toplu Hatırlat' : 'Tümüne Hatırlat'}</span>
                </button>
              </div>
            </div>

            {/* Bekleyenler Tablosu */}
            {filteredPending.length === 0 ? (
              <div className="text-center py-12 px-4 rounded-2xl bg-slate-900/60 border border-slate-800 text-slate-400">
                <CheckCircle2 className="w-10 h-10 mx-auto text-emerald-400 mb-2 opacity-80" />
                <h4 className="text-white font-bold text-sm">Şu an müşteri onayı bekleyen açık mutabakat bulunmuyor.</h4>
                <p className="text-xs text-slate-400 mt-1">
                  Otopilot bir sonraki çeyrek dönem yasal tarihinde firmalara otomatik bildirim gönderecektir.
                </p>
              </div>
            ) : (
              <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden shadow-lg">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-950 border-b border-slate-800 text-slate-400 font-semibold text-[11px]">
                      <tr>
                        <th className="py-2.5 px-3">Firma Adı & İletişim</th>
                        <th className="py-2.5 px-3">Kesim Tarihi</th>
                        <th className="py-2.5 px-3 text-right">Mutabakat Bakiyesi</th>
                        <th className="py-2.5 px-3 text-center">Gönderilen Kanal</th>
                        <th className="py-2.5 px-3 text-center">Gönderim & Bekleme Süresi</th>
                        <th className="py-2.5 px-3 text-right">İşlemler</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      {filteredPending.map((pItem) => {
                        const balanceNum = Number(pItem.balance) || 0;
                        const sentTime = pItem.sent_at ? new Date(pItem.sent_at).getTime() : 0;
                        const daysWaiting = sentTime ? Math.floor((Date.now() - sentTime) / (1000 * 60 * 60 * 24)) : 0;
                        return (
                          <tr key={pItem.id} className="hover:bg-slate-800/40 transition-colors">
                            <td className="py-2 px-3">
                              <div className="font-semibold text-white text-xs">{pItem.firm_name}</div>
                              <div className="flex items-center gap-2 mt-0.5 text-[10px] text-slate-400">
                                {pItem.phone && <span>📱 {pItem.phone}</span>}
                                {pItem.email && <span>✉️ {pItem.email}</span>}
                              </div>
                            </td>
                            <td className="py-2 px-3 whitespace-nowrap">
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-800 text-slate-200 font-mono text-[10.5px] border border-slate-700">
                                🗓️ {formatDateTR(pItem.period)}
                              </span>
                            </td>
                            <td className="py-2 px-3 text-right font-mono font-bold whitespace-nowrap">
                              {balanceNum > 0 ? (
                                <span className="text-rose-400">{balanceNum.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL (Borç)</span>
                              ) : balanceNum < 0 ? (
                                <span className="text-emerald-400">{Math.abs(balanceNum).toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL (Alacak)</span>
                              ) : (
                                <span className="text-slate-400">0.00 TL (Denk)</span>
                              )}
                            </td>
                            <td className="py-2 px-3 text-center whitespace-nowrap">
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-sky-500/10 text-sky-400 border border-sky-500/20 text-[10px] font-semibold">
                                {pItem.sent_channels === 'BOTH' ? '📱+✉️ İkisi' : pItem.sent_channels === 'EMAIL' ? '✉️ E-Posta' : '📱 WhatsApp'}
                              </span>
                            </td>
                            <td className="py-2 px-3 text-center whitespace-nowrap">
                              <div className="text-slate-300 text-[10.5px]">
                                {pItem.sent_at ? new Date(pItem.sent_at).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' }) : '-'}
                              </div>
                              <div className="mt-0.5">
                                {daysWaiting >= 3 ? (
                                  <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 font-bold text-[9.5px] border border-rose-500/30">
                                    ⏳ {daysWaiting} gündür bekliyor
                                  </span>
                                ) : daysWaiting > 0 ? (
                                  <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 font-medium text-[9.5px] border border-amber-500/30">
                                    ⏳ {daysWaiting} gün oldu
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-sky-500/10 text-sky-300 font-medium text-[9.5px] border border-sky-500/20">
                                    ✨ Bugün iletildi
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="py-2 px-3 text-right whitespace-nowrap">
                              <div className="flex items-center justify-end gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleCopyLink(pItem.token)}
                                  className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors"
                                  title="Onay Linkini Kopyala"
                                >
                                  {copiedToken === pItem.token ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                                </button>
                                <a
                                  href={`/mutabakat/${pItem.token}/pdf`}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors"
                                  title="PDF İndir / Önizle"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                </a>
                                <button
                                  type="button"
                                  onClick={() => handleSendSingle(pItem)}
                                  disabled={sendingSingleId === pItem.id}
                                  className="px-2 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/30 text-[10.5px] font-bold flex items-center gap-1 transition-colors disabled:opacity-50"
                                  title="Tekrar Hatırlatma Gönder"
                                >
                                  {sendingSingleId === pItem.id ? <Loader2 className="w-2.5 h-2.5 animate-spin" /> : <Send className="w-2.5 h-2.5" />}
                                  <span>Hatırlat</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleResetStatus(pItem.id)}
                                  className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-rose-400 transition-colors"
                                  title="Durumu Sıfırla (Gönderilmediye Al)"
                                >
                                  <RefreshCw className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ============================================================ */}
        {/* SEKME 3: ✅ MUTABIK KALINANLAR & ARŞİV */}
        {/* ============================================================ */}
        {activeTab === 'APPROVED' && (
          <div className="space-y-3 animate-in fade-in">
            {/* Üst Arama & Dışa Aktarma Çubuğu */}
            <div className="p-3 bg-slate-900 border border-slate-800 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="relative flex-1 sm:max-w-xs">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={approvedSearchTerm}
                  onChange={(e) => setApprovedSearchTerm(e.target.value)}
                  placeholder="Firma, yetkili veya telefon ara..."
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg pl-8 pr-2.5 py-1.5 text-xs text-white outline-none focus:border-emerald-500"
                />
              </div>

              <div className="flex items-center gap-3 flex-wrap">
                <label className="flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={showOnlyLatestApproved}
                    onChange={(e) => setShowOnlyLatestApproved(e.target.checked)}
                    className="rounded border-slate-700 text-emerald-600 focus:ring-emerald-500 bg-slate-900 cursor-pointer"
                  />
                  <span>Sadece En Son Mutabakatı Göster</span>
                </label>

                <button
                  type="button"
                  onClick={handleExportApprovedToExcel}
                  disabled={filteredApproved.length === 0}
                  className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-bold flex items-center gap-1.5 transition-colors disabled:opacity-40"
                  title="Listeyi Excel formatında indir"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  <span>Excel İndir</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleExportZip()}
                  disabled={filteredApproved.length === 0 || isExportingZip}
                  className="px-3 py-1.5 rounded-lg bg-sky-700 hover:bg-sky-600 text-white text-xs font-bold flex items-center gap-1.5 transition-colors disabled:opacity-40"
                  title="Onaylanan tüm resmi PDF mektuplarını tek bir ZIP dosyasında indir"
                >
                  {isExportingZip ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Archive className="w-3.5 h-3.5" />}
                  <span>PDF'leri ZIP İndir</span>
                </button>
              </div>
            </div>

            {/* Mutabıklar Tablosu */}
            {filteredApproved.length === 0 ? (
              <div className="text-center py-12 px-4 rounded-2xl bg-slate-900/60 border border-slate-800 text-slate-400">
                <CheckCircle2 className="w-10 h-10 mx-auto text-slate-600 mb-2" />
                <span className="text-slate-300 font-medium text-sm">Mutabık kalınmış firma kaydı bulunamadı.</span>
              </div>
            ) : (
              <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden shadow-lg">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-950 border-b border-slate-800 text-slate-400 font-semibold text-[11px]">
                      <tr>
                        <th className="py-2.5 px-3">Firma Adı & İletişim</th>
                        <th className="py-2.5 px-3">Son Mutabakat Tarihi</th>
                        <th className="py-2.5 px-3 text-right">O Sıra Olan Bakiye</th>
                        <th className="py-2.5 px-3 text-right">Anlık Güncel Bakiye</th>
                        <th className="py-2.5 px-3 text-center">Bakiye Değişimi</th>
                        <th className="py-2.5 px-3">Onaylayan Yetkili</th>
                        <th className="py-2.5 px-3 text-right">İşlemler</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      {filteredApproved.map((item) => {
                        const recBal = Number(item.balance) || 0;
                        const currBal = Number(item.current_balance !== undefined ? item.current_balance : item.balance) || 0;
                        const diff = currBal - recBal;

                        return (
                          <tr key={item.id} className="hover:bg-slate-800/40 transition-colors">
                            {/* Firma Adı & İletişim */}
                            <td className="py-2 px-3">
                              <div className="font-semibold text-white text-xs">{item.firm_name}</div>
                              <div className="flex items-center gap-2 mt-0.5 text-[10px] text-slate-400">
                                {item.phone && <span>📱 {item.phone}</span>}
                                {item.email && <span>✉️ {item.email}</span>}
                              </div>
                            </td>

                            {/* Son Mutabakat Tarihi */}
                            <td className="py-2 px-3 whitespace-nowrap">
                              <div className="font-mono text-xs text-slate-200">
                                🗓️ {formatDateTR(item.period)}
                              </div>
                              {item.response_at && (
                                <div className="text-[10px] text-slate-400 mt-0.5">
                                  Onay: {new Date(item.response_at).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' })}
                                </div>
                              )}
                            </td>

                            {/* O Sıra Olan Bakiye */}
                            <td className="py-2 px-3 text-right font-mono font-bold whitespace-nowrap">
                              {recBal > 0 ? (
                                <span className="text-rose-400">{recBal.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL <span className="text-[10px] font-normal">(Borç)</span></span>
                              ) : recBal < 0 ? (
                                <span className="text-emerald-400">{Math.abs(recBal).toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL <span className="text-[10px] font-normal">(Alacak)</span></span>
                              ) : (
                                <span className="text-slate-400">0.00 TL (Denk)</span>
                              )}
                            </td>

                            {/* Anlık Güncel Bakiye */}
                            <td className="py-2 px-3 text-right font-mono font-bold whitespace-nowrap">
                              {currBal > 0 ? (
                                <span className="text-rose-400">{currBal.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL <span className="text-[10px] font-normal">(Borç)</span></span>
                              ) : currBal < 0 ? (
                                <span className="text-emerald-400">{Math.abs(currBal).toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL <span className="text-[10px] font-normal">(Alacak)</span></span>
                              ) : (
                                <span className="text-slate-400">0.00 TL (Denk)</span>
                              )}
                            </td>

                            {/* Bakiye Değişimi */}
                            <td className="py-2 px-3 text-center whitespace-nowrap">
                              {Math.abs(diff) < 0.01 ? (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 text-[10px] font-bold">
                                  <Check className="w-3 h-3" /> Denk (Değişmedi)
                                </span>
                              ) : diff > 0 ? (
                                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-rose-500/10 text-rose-400 border border-rose-500/20 text-[10px] font-bold" title="Mutabakattan sonra yeni fatura veya borç eklendi">
                                  +{diff.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-sky-500/10 text-sky-400 border border-sky-500/20 text-[10px] font-bold" title="Mutabakattan sonra tahsilat/ödeme yapıldı">
                                  {diff.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL
                                </span>
                              )}
                            </td>

                            {/* Onaylayan Yetkili */}
                            <td className="py-2 px-3 whitespace-nowrap">
                              <div className="font-semibold text-slate-200 text-xs">
                                👤 {item.responder_name || 'Yetkili'}
                              </div>
                              {item.responder_title && (
                                <div className="text-[10px] text-slate-400">
                                  {item.responder_title}
                                </div>
                              )}
                            </td>

                            {/* İşlemler */}
                            <td className="py-2 px-3 text-right whitespace-nowrap">
                              <div className="flex items-center justify-end gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleCopyLink(item.token)}
                                  className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors"
                                  title="Onay Linkini Kopyala"
                                >
                                  {copiedToken === item.token ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                                </button>
                                <a
                                  href={`/mutabakat/${item.token}/pdf`}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors"
                                  title="Onaylı Mutabakat Mektubunu İndir / Önizle (PDF)"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                </a>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ============================================================ */}
        {/* SEKME 4: 📋 TÜM FİRMALAR & GENEL CARİ HAREKETLER */}
        {/* ============================================================ */}
        {activeTab === 'ALL' && (
          <div className="space-y-3 animate-in fade-in">
            {/* Arama ve Filtreleme Çubuğu */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="flex items-center gap-1 overflow-x-auto pb-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setStatusFilter('all')}
                  className={`px-2.5 py-1 rounded-lg font-semibold transition-colors whitespace-nowrap text-xs ${statusFilter === 'all' ? 'bg-slate-700 text-white' : 'text-slate-400 hover:bg-slate-800'}`}
                >
                  Tümü ({items.length})
                </button>
                <button
                  type="button"
                  onClick={() => setStatusFilter('HAS_BOTH')}
                  className={`px-2.5 py-1 rounded-lg font-semibold transition-colors whitespace-nowrap text-xs ${statusFilter === 'HAS_BOTH' ? 'bg-sky-600 text-white' : 'text-slate-400 hover:bg-slate-800'}`}
                >
                  📱+✉️ İki Kanalı Olan ({stats.hasBoth || 0})
                </button>
                <button
                  type="button"
                  onClick={() => setStatusFilter('PHONE_ONLY')}
                  className={`px-2.5 py-1 rounded-lg font-semibold transition-colors whitespace-nowrap text-xs ${statusFilter === 'PHONE_ONLY' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:bg-slate-800'}`}
                >
                  📱 Sadece WhatsApp ({stats.hasPhone ? Math.max(0, stats.hasPhone - (stats.hasBoth || 0)) : 0})
                </button>
                <button
                  type="button"
                  onClick={() => setStatusFilter('EMAIL_ONLY')}
                  className={`px-2.5 py-1 rounded-lg font-semibold transition-colors whitespace-nowrap text-xs ${statusFilter === 'EMAIL_ONLY' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:bg-slate-800'}`}
                >
                  ✉️ Sadece E-Posta ({stats.hasEmail ? Math.max(0, stats.hasEmail - (stats.hasBoth || 0)) : 0})
                </button>
                <button
                  type="button"
                  onClick={() => setStatusFilter('APPROVED')}
                  className={`px-2.5 py-1 rounded-lg font-semibold transition-colors whitespace-nowrap text-xs ${statusFilter === 'APPROVED' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:bg-slate-800'}`}
                >
                  ✅ Mutabık ({stats.approved})
                </button>
                <button
                  type="button"
                  onClick={() => setStatusFilter('DISPUTED')}
                  className={`px-2.5 py-1 rounded-lg font-semibold transition-colors whitespace-nowrap text-xs ${statusFilter === 'DISPUTED' ? 'bg-rose-600 text-white' : 'text-slate-400 hover:bg-slate-800'}`}
                >
                  ⚠️ Fark Bildiren ({stats.disputed})
                </button>
                <button
                  type="button"
                  onClick={() => setStatusFilter('SENT')}
                  className={`px-2.5 py-1 rounded-lg font-semibold transition-colors whitespace-nowrap text-xs ${statusFilter === 'SENT' ? 'bg-amber-600 text-white' : 'text-slate-400 hover:bg-slate-800'}`}
                >
                  ⏳ Bekleyen ({stats.pending})
                </button>
                <button
                  type="button"
                  onClick={() => setStatusFilter('MISSING_CONTACT')}
                  className={`px-2.5 py-1 rounded-lg font-semibold transition-colors whitespace-nowrap text-xs ${statusFilter === 'MISSING_CONTACT' ? 'bg-rose-700 text-white' : 'text-slate-400 hover:bg-slate-800'}`}
                >
                  ⚠️ Eksik İletişim ({stats.missingContact || 0})
                </button>
              </div>

              {/* Arama Input */}
              <div className="relative w-full sm:w-60">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Firma, telefon veya e-posta ara..."
                  className="w-full bg-slate-900 border border-slate-700 rounded-lg pl-8 pr-2.5 py-1 text-xs text-white outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            {/* Tablo */}
            <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden shadow-lg">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-950 border-b border-slate-800 text-slate-400 font-semibold text-[11px]">
                    <tr>
                      <th className="py-2.5 px-3">Firma Adı</th>
                      <th className="py-2.5 px-3">İletişim Bilgileri (WhatsApp & E-Posta)</th>
                      <th className="py-2.5 px-3 text-center">Hedef Kanal</th>
                      <th className="py-2.5 px-3 text-right">Dönem Bakiyesi</th>
                      <th className="py-2.5 px-3 text-center">Mutabakat Durumu</th>
                      <th className="py-2.5 px-3 text-right">İşlemler</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {isLoading ? (
                      <tr>
                        <td colSpan={6} className="py-8 text-center text-slate-400">
                          <Loader2 className="w-5 h-5 animate-spin mx-auto mb-1.5 text-emerald-400" />
                          <span>Mutabakat verileri hesaplanıyor...</span>
                        </td>
                      </tr>
                    ) : filteredItems.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-8 text-center text-slate-500 text-xs">
                          Bu filtre ile eşleşen firma kaydı bulunamadı.
                        </td>
                      </tr>
                    ) : (
                      filteredItems.map((item) => {
                        const isEditingContact = editingContactFirmId === item.firm_id;
                        const balanceNum = Number(item.balance) || 0;
                        const hasPhone = Boolean(item.phone && item.phone.trim().length >= 10);
                        const hasEmail = Boolean(item.email && item.email.includes('@'));

                        return (
                          <tr key={item.id} className="hover:bg-slate-800/40 transition-colors">
                            {/* Firma Adı */}
                            <td className="py-1.5 px-3">
                              <div className="font-semibold text-slate-200 text-xs leading-tight">{item.firm_name}</div>
                              <div className="text-[10px] text-slate-400 mt-0.5 leading-none">
                                Fatura: {item.total_billed?.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL | 
                                Ödenen: {item.total_paid?.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL
                              </div>
                            </td>

                            {/* İletişim Bilgileri (Telefon & E-Posta) */}
                            <td className="py-1.5 px-3">
                              {isEditingContact ? (
                                <div className="flex flex-col gap-1 bg-slate-950 p-1.5 rounded-lg border border-emerald-500/50">
                                  <div className="flex items-center gap-1.5">
                                    <Phone className="w-3 h-3 text-emerald-400 shrink-0" />
                                    <input
                                      type="text"
                                      value={editedPhone}
                                      onChange={(e) => setEditedPhone(e.target.value)}
                                      placeholder="05xx xxx xx xx"
                                      className="bg-slate-900 border border-slate-700 rounded px-1.5 py-0.5 text-white text-[11px] w-32 outline-none focus:border-emerald-500 font-mono"
                                    />
                                  </div>
                                  <div className="flex items-center gap-1.5">
                                    <Mail className="w-3 h-3 text-sky-400 shrink-0" />
                                    <input
                                      type="email"
                                      value={editedEmail}
                                      onChange={(e) => setEditedEmail(e.target.value)}
                                      placeholder="muhasebe@firma.com"
                                      className="bg-slate-900 border border-slate-700 rounded px-1.5 py-0.5 text-white text-[11px] w-40 outline-none focus:border-sky-500"
                                    />
                                  </div>
                                  <div className="flex items-center justify-end gap-1 pt-0.5">
                                    <button
                                      type="button"
                                      onClick={() => setEditingContactFirmId(null)}
                                      className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 hover:text-white text-[9.5px]"
                                    >
                                      İptal
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleSaveContact(item.firm_id)}
                                      className="px-2 py-0.5 rounded bg-emerald-600 text-white hover:bg-emerald-500 text-[9.5px] font-bold flex items-center gap-1"
                                    >
                                      <Check className="w-2.5 h-2.5" /> Kaydet
                                    </button>
                                  </div>
                                </div>
                              ) : (
                                <div className="space-y-0.5 group">
                                  <div className="flex items-center gap-1 text-[11px]">
                                    <Phone className="w-2.5 h-2.5 text-emerald-400 shrink-0" />
                                    {hasPhone ? (
                                      <span className="font-mono text-slate-300">{item.phone}</span>
                                    ) : (
                                      <span className="text-slate-500 italic text-[10px]">Tel Yok</span>
                                    )}
                                  </div>
                                  <div className="flex items-center gap-1 text-[11px]">
                                    <Mail className="w-2.5 h-2.5 text-sky-400 shrink-0" />
                                    {hasEmail ? (
                                      <span className="text-slate-300 truncate max-w-[160px]" title={item.email}>{item.email}</span>
                                    ) : (
                                      <span className="text-slate-500 italic text-[10px]">E-Posta Yok</span>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingContactFirmId(item.firm_id);
                                        setEditedPhone(item.phone || '');
                                        setEditedEmail(item.email || '');
                                      }}
                                      className="opacity-0 group-hover:opacity-100 p-0.5 text-slate-400 hover:text-white transition-opacity ml-1"
                                      title="İletişim Bilgilerini Düzenle"
                                    >
                                      <Edit2 className="w-2.5 h-2.5" />
                                    </button>
                                  </div>
                                </div>
                              )}
                            </td>

                            {/* Hedef Kanal */}
                            <td className="py-1.5 px-3 text-center whitespace-nowrap">
                              {hasPhone && hasEmail ? (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-gradient-to-r from-emerald-500/15 to-sky-500/15 border border-sky-500/30 text-sky-300 text-[10px] font-bold">
                                  <span>📱+✉️ İkisi</span>
                                </span>
                              ) : hasPhone ? (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-[10px] font-medium">
                                  <Smartphone className="w-2.5 h-2.5" /> WhatsApp
                                </span>
                              ) : hasEmail ? (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-sky-500/10 border border-sky-500/30 text-sky-400 text-[10px] font-medium">
                                  <Mail className="w-2.5 h-2.5" /> E-Posta
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-rose-500/10 border border-rose-500/30 text-rose-400 text-[9.5px] font-semibold">
                                  İletişim Yok
                                </span>
                              )}

                              {item.sent_channels && (
                                <div className="text-[9px] text-slate-400 mt-0.5 leading-none">
                                  {item.sent_channels === 'BOTH' ? '📱+✉️ Gönderildi' : `${item.sent_channels} Gönderildi`}
                                </div>
                              )}
                            </td>

                            {/* Bakiye */}
                            <td className="py-1.5 px-3 text-right font-mono font-bold whitespace-nowrap text-xs">
                              {balanceNum > 0 ? (
                                <span className="text-rose-400">
                                  {balanceNum.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL <span className="text-[10px] font-normal">(Borç)</span>
                                </span>
                              ) : balanceNum < 0 ? (
                                <span className="text-emerald-400">
                                  {Math.abs(balanceNum).toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL <span className="text-[10px] font-normal">(Alacak)</span>
                                </span>
                              ) : (
                                <span className="text-slate-400">0.00 TL</span>
                              )}
                            </td>

                            {/* Durum Rozeti */}
                            <td className="py-1.5 px-3 text-center whitespace-nowrap">
                              {item.status === 'APPROVED' ? (
                                <div className="inline-flex flex-col items-center">
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 text-[10px] font-bold">
                                    <CheckCircle2 className="w-3 h-3" /> Mutabık
                                  </span>
                                  {item.responder_name && (
                                    <div className="text-[9.5px] text-slate-300 mt-0.5 truncate max-w-[140px]" title={`${item.responder_name} (${item.responder_title || 'Yetkili'})`}>
                                      👤 {item.responder_name}
                                    </div>
                                  )}
                                </div>
                              ) : item.status === 'DISPUTED' ? (
                                <div className="inline-flex flex-col items-center">
                                  <button
                                    type="button"
                                    onClick={() => setSelectedDisputeItem(item)}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-500/15 border border-rose-500/30 text-rose-400 text-[10px] font-bold hover:bg-rose-500/25 transition-colors"
                                    title="Müşteri itiraz notunu incelemek için tıklayın"
                                  >
                                    <AlertTriangle className="w-3 h-3" /> Fark Bildirildi
                                    {item.dispute_file_name && <Paperclip className="w-2.5 h-2.5 text-sky-400 ml-0.5 inline" title="Müşteri ekstre yükledi" />}
                                  </button>
                                  {item.responder_name && (
                                    <div className="text-[9.5px] text-rose-300/80 mt-0.5 truncate max-w-[140px]" title={`${item.responder_name} (${item.responder_title || 'Yetkili'})`}>
                                      👤 {item.responder_name}
                                    </div>
                                  )}
                                </div>
                              ) : item.status === 'SENT' ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/30 text-amber-300 text-[10px] font-medium">
                                  <Clock className="w-3 h-3" /> Yanıt Bekleniyor
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-slate-800 text-slate-400 text-[10px]">
                                  Gönderilmedi
                                </span>
                              )}
                            </td>

                            {/* İşlemler */}
                            <td className="py-1.5 px-3 text-right whitespace-nowrap">
                              <div className="flex items-center justify-end gap-1">
                                <a
                                  href={`/mutabakat/${item.token}/pdf`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="p-1 rounded text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
                                  title="Resmi Mutabakat Mektubu ve Cari Ekstreyi İndir (PDF)"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                </a>

                                <button
                                  type="button"
                                  onClick={() => handleCopyLink(item.token)}
                                  className="p-1 rounded text-slate-400 hover:text-sky-400 hover:bg-slate-800 transition-colors"
                                  title="Müşteri Onay Bağlantısını Kopyala"
                                >
                                  {copiedToken === item.token ? (
                                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                                  ) : (
                                    <Copy className="w-3.5 h-3.5" />
                                  )}
                                </button>

                                <button
                                  type="button"
                                  onClick={() => handleSendSingle(item)}
                                  disabled={sendingSingleId === item.id || (!hasPhone && !hasEmail)}
                                  className={`p-1 rounded transition-colors disabled:opacity-30 ${
                                    hasPhone && hasEmail
                                      ? 'text-sky-400 hover:text-sky-300 hover:bg-sky-500/10'
                                      : hasPhone
                                      ? 'text-emerald-400 hover:text-emerald-300 hover:bg-emerald-500/10'
                                      : 'text-blue-400 hover:text-blue-300 hover:bg-blue-500/10'
                                  }`}
                                  title={
                                    hasPhone && hasEmail
                                      ? "Hem WhatsApp hem E-Posta ile Gönder"
                                      : hasPhone
                                      ? "WhatsApp ile Gönder"
                                      : hasEmail
                                      ? "E-Posta ile Gönder"
                                      : "İletişim bilgisi eksik"
                                  }
                                >
                                  {sendingSingleId === item.id ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" />
                                  ) : (
                                    <Send className="w-3.5 h-3.5" />
                                  )}
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

      </div>

      {/* (Yasal Takvim & Mesaj Şablonları paneli yukarıdaki 4B bölümüne taşındı; mükerrer manuel araçlar kaldırıldı) */}

      {/* ============================================================ */}
      {/* 7. TÜM MODALLAR */}
      {/* ============================================================ */}

      {/* WHATSAPP QR KOD BAĞLANTI MODALI */}
      {showQRModal && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4 animate-fade-in">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl max-w-sm w-full p-6 text-center space-y-4">
            <div className="flex justify-between items-center pb-2 border-b border-slate-800">
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <Smartphone className="w-5 h-5 text-emerald-400" /> WhatsApp Cihaz Bağla
              </h3>
              <button onClick={() => setShowQRModal(false)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="bg-white p-4 rounded-2xl inline-block shadow-inner mx-auto">
              {waStatus.qrCode ? (
                <QRCodeSVG value={waStatus.qrCode} size={220} />
              ) : waStatus.isConnected ? (
                <div className="w-[220px] h-[220px] flex flex-col items-center justify-center text-emerald-600 gap-2">
                  <CheckCircle2 className="w-16 h-16" />
                  <span className="font-bold text-sm">Bağlantı Başarılı!</span>
                </div>
              ) : (
                <div className="w-[220px] h-[220px] flex flex-col items-center justify-center text-slate-500 gap-2">
                  <Loader2 className="w-8 h-8 animate-spin text-emerald-500" />
                  <span className="text-xs">QR Kod Üretiliyor...</span>
                </div>
              )}
            </div>

            <div className="text-left bg-slate-950/60 p-3.5 rounded-xl border border-slate-800 text-xs text-slate-300 space-y-1.5">
              <div className="font-bold text-emerald-400">Nasıl Bağlanır?</div>
              <ol className="list-decimal list-inside space-y-1 text-slate-400">
                <li>Telefonunuzda WhatsApp'ı açın.</li>
                <li><b>Bağlı Cihazlar</b> menüsüne girin.</li>
                <li><b>Cihaz Bağla</b> butonuna basıp yukarıdaki QR kodu okutun.</li>
              </ol>
            </div>

            <button
              type="button"
              onClick={handleRestartWhatsApp}
              disabled={isLoadingWa}
              className="w-full py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-xl text-xs font-semibold flex items-center justify-center gap-2"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>QR Kodu Yenile</span>
            </button>
          </div>
        </div>
      )}

      {/* SMTP / E-POSTA AYARLARI MODALI */}
      {showSmtpModal && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4 animate-fade-in">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl max-w-lg w-full p-6 space-y-4">
            <div className="flex justify-between items-center pb-3 border-b border-slate-800">
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <Mail className="w-5 h-5 text-sky-400" /> E-Posta (SMTP) Sunucu Ayarları
              </h3>
              <button onClick={() => setShowSmtpModal(false)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveSmtp} className="space-y-3 text-xs">
              <div className="grid grid-cols-3 gap-2">
                <div className="col-span-2">
                  <label className="block text-slate-400 mb-1">SMTP Sunucu Host (Örn: smtp.gmail.com)</label>
                  <input
                    type="text"
                    required
                    value={smtpConfig.host}
                    onChange={(e) => setSmtpConfig({ ...smtpConfig, host: e.target.value })}
                    placeholder="smtp.gmail.com"
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white outline-none focus:border-sky-500"
                  />
                </div>
                <div className="col-span-1">
                  <label className="block text-slate-400 mb-1">Port</label>
                  <input
                    type="number"
                    required
                    value={smtpConfig.port}
                    onChange={(e) => setSmtpConfig({ ...smtpConfig, port: Number(e.target.value) })}
                    placeholder="587"
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white outline-none focus:border-sky-500"
                  />
                </div>
              </div>

              <div className="flex items-center gap-2 pt-1">
                <input
                  type="checkbox"
                  id="secureToggle"
                  checked={smtpConfig.secure}
                  onChange={(e) => setSmtpConfig({ ...smtpConfig, secure: e.target.checked })}
                  className="rounded bg-slate-950 border-slate-700 text-sky-500 focus:ring-0"
                />
                <label htmlFor="secureToggle" className="text-slate-300 text-[11px] cursor-pointer">
                  SSL / TLS Kullan (Port 465 için zorunludur, Port 587 için kapalı tutunuz)
                </label>
              </div>

              <div>
                <label className="block text-slate-400 mb-1">Kullanıcı Adı / E-Posta</label>
                <input
                  type="text"
                  required
                  value={smtpConfig.user}
                  onChange={(e) => setSmtpConfig({ ...smtpConfig, user: e.target.value })}
                  placeholder="muhasebe@sirketiniz.com"
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white outline-none focus:border-sky-500"
                />
              </div>

              <div>
                <label className="block text-slate-400 mb-1">Şifre / Uygulama Şifresi</label>
                <input
                  type="password"
                  value={smtpConfig.pass}
                  onChange={(e) => setSmtpConfig({ ...smtpConfig, pass: e.target.value })}
                  placeholder={smtpConfig.configured ? "Değiştirmek istemiyorsanız boş bırakın" : "SMTP şifreniz veya 16 haneli uygulama şifresi"}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white outline-none focus:border-sky-500"
                />
                
                <div className="bg-amber-500/10 border border-amber-500/30 rounded-xl p-3 text-[11px] text-amber-300 space-y-1.5 mt-2">
                  <div className="font-bold flex items-center gap-1.5">
                    <span>💡 Gmail Kullanıcıları İçin Zorunlu Adım:</span>
                  </div>
                  <div className="text-slate-300 leading-relaxed">
                    Google güvenlik kuralları gereği standart Gmail şifrenizi kabul etmez. Google Hesabınızda 2 Adımlı Doğrulama etkinken <b>16 haneli bir Uygulama Şifresi</b> üretip buraya yapıştırmalısınız.
                  </div>
                  <a
                    href="https://myaccount.google.com/apppasswords"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-sky-400 hover:text-sky-300 font-bold underline pt-0.5"
                  >
                    👉 Google Uygulama Şifresi oluşturun (myaccount.google.com/apppasswords)
                  </a>
                </div>
              </div>

              <div>
                <label className="block text-slate-400 mb-1">Gönderici Başlığı & Adresi (Opsiyonel)</label>
                <input
                  type="text"
                  value={smtpConfig.from_address}
                  onChange={(e) => setSmtpConfig({ ...smtpConfig, from_address: e.target.value })}
                  placeholder='"OSGB ProFinans" <muhasebe@sirketiniz.com>'
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white outline-none focus:border-sky-500"
                />
              </div>

              <div className="pt-2 border-t border-slate-800 flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setShowSmtpModal(false)}
                  className="px-3.5 py-2 bg-slate-800 text-slate-300 rounded-xl hover:bg-slate-700"
                >
                  İptal
                </button>
                <button
                  type="submit"
                  disabled={isSavingSmtp}
                  className="px-5 py-2 bg-sky-600 hover:bg-sky-500 text-white rounded-xl font-bold flex items-center gap-1.5 shadow-md shadow-sky-950"
                >
                  {isSavingSmtp ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                  <span>Ayarları Kaydet</span>
                </button>
              </div>
            </form>

            {/* Test E-Postası Alanı */}
            <div className="bg-slate-950 p-3.5 rounded-xl border border-slate-800 space-y-2 mt-2 text-xs">
              <div className="font-semibold text-slate-300 flex items-center gap-1.5">
                <AtSign className="w-3.5 h-3.5 text-sky-400" />
                <span>SMTP Bağlantı Testi</span>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="email"
                  value={testEmailTarget}
                  onChange={(e) => setTestEmailTarget(e.target.value)}
                  placeholder="Test alıcı e-postası (örn: adiniz@domain.com)"
                  className="flex-1 bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-white outline-none text-xs focus:border-sky-500"
                />
                <button
                  type="button"
                  onClick={handleSendTestEmail}
                  disabled={isSendingTestMail}
                  className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-sky-300 rounded-lg font-semibold flex items-center gap-1.5 border border-slate-700 disabled:opacity-50"
                >
                  {isSendingTestMail ? <Loader2 className="w-3 h-3 animate-spin" /> : <Send className="w-3 h-3" />}
                  <span>Test Gönder</span>
                </button>
              </div>
            </div>

          </div>
        </div>
      )}

      {/* YÖNETİCİ WHATSAPP BİLDİRİM NUMARASI MODALI */}
      {showManagerModal && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4 animate-fade-in">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl max-w-md w-full p-6 space-y-4">
            <div className="flex justify-between items-center pb-3 border-b border-slate-800">
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <Bell className="w-5 h-5 text-amber-400" /> Yönetici WhatsApp Bildirim Hattı
              </h3>
              <button onClick={() => setShowManagerModal(false)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-slate-300 leading-relaxed">
              Müşterileriniz mutabakatı onayladığında (<b>Mutabıkız</b>) veya itiraz ettiğinde (<b>Fark Var</b>), şirket WhatsApp hattınız üzerinden bu yönetici numarasına anlık olarak ayrıntılı bildirim mesajı iletilir.
            </p>

            {managerModalSuccess && (
              <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-xs flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{managerModalSuccess}</span>
              </div>
            )}

            {managerModalError && (
              <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-400 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{managerModalError}</span>
              </div>
            )}

            <form onSubmit={handleSaveManagerPhone} className="space-y-4 text-xs">
              <div>
                <label className="block text-slate-300 font-semibold mb-1">
                  Yönetici Telefon Numarası
                </label>
                <div className="relative">
                  <Phone className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
                  <input
                    type="tel"
                    required
                    autoFocus
                    value={tempManagerPhone}
                    onChange={(e) => setTempManagerPhone(e.target.value)}
                    placeholder="05XXXXXXXXX"
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl pl-9 pr-3 py-2.5 text-white font-mono text-sm outline-none focus:border-amber-500"
                  />
                </div>
                <span className="text-[11px] text-slate-500 mt-1 block">
                  Örn: 05321234567 veya 905321234567
                </span>
              </div>

              <div className="pt-2 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={handleTestManagerPhone}
                  disabled={isTestingManagerPhone || !tempManagerPhone || !waStatus.isConnected}
                  className="px-3 py-2 bg-slate-800 hover:bg-slate-700 text-amber-300 rounded-xl font-semibold flex items-center justify-center gap-1.5 border border-slate-700 disabled:opacity-50 transition-colors"
                  title={!waStatus.isConnected ? 'WhatsApp bağlı olmadığı için test gönderilemez' : 'Test bildirimi gönder'}
                >
                  {isTestingManagerPhone ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                  <span>Test Bildirimi Gönder</span>
                </button>

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowManagerModal(false)}
                    className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl font-semibold"
                  >
                    İptal
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingManagerPhone}
                    className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-xl flex items-center justify-center gap-1.5 shadow-md disabled:opacity-50 transition-colors"
                  >
                    {isSavingManagerPhone ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                    <span>Kaydet</span>
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* TOPLU GÖNDERİM ONAY MODALI */}
      {showBatchModal && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4 animate-fade-in">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center gap-3 text-emerald-400 pb-3 border-b border-slate-800">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-emerald-500/20 to-sky-500/20 border border-sky-500/30 flex items-center justify-center">
                <Send className="w-5 h-5 text-sky-400" />
              </div>
              <div>
                <h3 className="text-base font-bold text-white">Çoklu Kanal Toplu Mutabakat</h3>
                <p className="text-xs text-slate-400">WhatsApp & E-Posta Akıllı Dağıtım</p>
              </div>
            </div>

            <div className="bg-slate-950 p-4 rounded-xl border border-slate-800 space-y-2 text-xs text-slate-300">
              <div className="flex justify-between">
                <span className="text-slate-400">Kesim Tarihi:</span>
                <span className="font-bold text-white">{formatDateTR(selectedPeriod)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Toplam Hazır Firma:</span>
                <span className="font-bold text-white">{items.length}</span>
              </div>
              <div className="flex justify-between pt-1 border-t border-slate-900">
                <span className="text-sky-300">📱 + ✉️ İkisi de Olanlar (Her iki kanaldan):</span>
                <span className="font-bold text-sky-400">{stats.hasBoth || 0}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-emerald-300">📱 Sadece WhatsApp Olanlar:</span>
                <span className="font-bold text-emerald-400">{stats.hasPhone ? Math.max(0, stats.hasPhone - (stats.hasBoth || 0)) : 0}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-blue-300">✉️ Sadece E-Postası Olanlar:</span>
                <span className="font-bold text-blue-400">{stats.hasEmail ? Math.max(0, stats.hasEmail - (stats.hasBoth || 0)) : 0}</span>
              </div>
              <div className="flex justify-between text-rose-400">
                <span>⚠️ İletişim Bilgisi Olmayan (Atlanacak):</span>
                <span className="font-bold">{stats.missingContact || 0}</span>
              </div>
            </div>

            <div className="bg-sky-950/20 border border-sky-800/40 p-3 rounded-xl text-xs text-slate-300 flex items-start gap-2.5">
              <ShieldAlert className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
              <span>
                <b>Akıllı Dağıtım & Spam Güvenliği:</b> E-postası olana PDF ekli resmi e-posta, telefonu olana WhatsApp gönderilecek; ikisi olan firmalara ise her iki kanaldan birden iletilecektir. WhatsApp için insan benzeri 3-5 saniyelik anti-spam gecikmesi uygulanır.
              </span>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setShowBatchModal(false)}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold"
              >
                İptal
              </button>
              <button
                type="button"
                onClick={() => handleStartBatch('INITIAL', false)}
                className="px-5 py-2 rounded-xl bg-gradient-to-r from-emerald-600 via-teal-600 to-sky-600 hover:opacity-90 text-white text-xs font-bold flex items-center gap-1.5 shadow-lg shadow-emerald-950"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Gönderimi Başlat</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MÜŞTERİ İTİRAZ / FARK BİLDİRİMİ DETAY MODALI */}
      {selectedDisputeItem && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4 animate-fade-in">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl max-w-md w-full p-6 space-y-4">
            <div className="flex justify-between items-center pb-3 border-b border-slate-800">
              <div className="flex items-center gap-2.5 text-rose-400 font-bold text-sm">
                <AlertTriangle className="w-5 h-5" /> Müşteri Fark / İtiraz Bildirimi
              </div>
              <button onClick={() => setSelectedDisputeItem(null)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <span className="text-slate-400">Firma:</span>
                <div className="text-white font-bold text-sm mt-0.5">{selectedDisputeItem.firm_name}</div>
              </div>

              {selectedDisputeItem.responder_name && (
                <div>
                  <span className="text-slate-400">İtiraz Bildiren Yetkili:</span>
                  <div className="text-rose-300 font-semibold mt-0.5 flex items-center gap-1.5">
                    <span>👤 {selectedDisputeItem.responder_name} {selectedDisputeItem.responder_title ? `(${selectedDisputeItem.responder_title})` : ''}</span>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2 bg-slate-950 p-3 rounded-xl border border-slate-800">
                <div>
                  <span className="text-slate-400">Bizdeki Bakiye:</span>
                  <div className="text-rose-400 font-bold mt-0.5 font-mono">
                    {selectedDisputeItem.balance?.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL
                  </div>
                </div>
                <div>
                  <span className="text-slate-400">Müşterinin Belirttiği:</span>
                  <div className="text-emerald-400 font-bold mt-0.5 font-mono">
                    {selectedDisputeItem.response_balance != null ? `${selectedDisputeItem.response_balance.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL` : 'Belirtilmedi'}
                  </div>
                </div>
              </div>

              <div>
                <span className="text-slate-400 font-semibold">Müşteri Notu / Açıklaması:</span>
                <div className="bg-slate-950 p-3 rounded-xl border border-slate-800 text-slate-200 mt-1 italic">
                  "{selectedDisputeItem.response_note || 'Açıklama girilmedi.'}"
                </div>
              </div>

              {selectedDisputeItem.dispute_file_name && (
                <div>
                  <span className="text-slate-400 font-semibold">Karşı Firma Ekstresi / Belgesi:</span>
                  <div className="mt-1">
                    <a
                      href={`/api/mutabakat/dispute-file/${selectedDisputeItem.token}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 border border-sky-500/30 text-xs font-semibold transition-colors w-full"
                    >
                      <Paperclip className="w-4 h-4 text-sky-400 shrink-0" />
                      <span className="truncate flex-1 font-mono text-[11px]">{selectedDisputeItem.dispute_file_name}</span>
                      <Download className="w-3.5 h-3.5 text-sky-400 shrink-0 ml-1" />
                    </a>
                  </div>
                </div>
              )}

              <div className="text-[10px] text-slate-500 flex justify-between pt-2 border-t border-slate-800">
                <span>Yanıt Tarihi: {selectedDisputeItem.response_at ? new Date(selectedDisputeItem.response_at).toLocaleString('tr-TR') : '-'}</span>
                <span>IP: {selectedDisputeItem.client_ip || '-'}</span>
              </div>
            </div>

            <div className="flex justify-between items-center pt-3 border-t border-slate-800">
              <button
                type="button"
                onClick={() => {
                  const current = selectedDisputeItem;
                  setSelectedDisputeItem(null);
                  handleOpenResolveModal(current);
                }}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-md shadow-emerald-950 transition-all hover:scale-105"
              >
                <CheckCircle2 className="w-4 h-4" />
                İtirazı Çözümle & Sisteme İşle
              </button>
              <button
                type="button"
                onClick={() => setSelectedDisputeItem(null)}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-white rounded-xl text-xs font-semibold"
              >
                Kapat
              </button>
            </div>
          </div>
        </div>
      )}

      {/* İTİRAZ ÇÖZÜMLEME MODALI */}
      {resolvingDisputeItem && (
        <div className="fixed inset-0 bg-black/85 backdrop-blur-sm z-50 flex items-center justify-center p-4 animate-fade-in">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl max-w-lg w-full p-5 space-y-4 text-left max-h-[90vh] overflow-y-auto">
            {/* Başlık */}
            <div className="flex justify-between items-center pb-3 border-b border-slate-800">
              <div className="flex items-center gap-2.5 text-white font-bold text-sm">
                <div className="w-8 h-8 rounded-lg bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
                  <CheckCircle2 className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-white font-bold text-sm">Mutabakat İtirazını Çözümle</h3>
                  <p className="text-[11px] text-slate-400 font-normal">{resolvingDisputeItem.firm_name}</p>
                </div>
              </div>
              <button onClick={() => setResolvingDisputeItem(null)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Bakiye Karşılaştırma Kutusu */}
            {(() => {
              const recBal = Number(resolvingDisputeItem.balance) || 0;
              const clientBal = resolvingDisputeItem.response_balance != null ? Number(resolvingDisputeItem.response_balance) : null;
              const diff = clientBal != null ? (recBal - clientBal) : null;

              return (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-2 bg-slate-950 p-3 rounded-xl border border-slate-800 text-xs">
                    <div>
                      <span className="text-slate-400 block text-[10.5px]">Bizdeki Kayıt:</span>
                      <span className="text-rose-400 font-mono font-bold text-sm">
                        {recBal.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400 block text-[10.5px]">Müşteri Beyanı:</span>
                      <span className="text-emerald-400 font-mono font-bold text-sm">
                        {clientBal != null ? `${clientBal.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL` : 'Belirtilmedi'}
                      </span>
                    </div>
                    {diff != null && (
                      <div className="col-span-2 pt-2 border-t border-slate-900 flex justify-between items-center text-[11px]">
                        <span className="text-slate-400">Aradaki Bakiye Farkı:</span>
                        <span className="font-mono font-bold text-amber-300">
                          {Math.abs(diff).toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL
                          {diff > 0 ? ' (Bizde fazla borç)' : ' (Müşteride fazla borç)'}
                        </span>
                      </div>
                    )}
                  </div>

                  {resolvingDisputeItem.response_note && (
                    <div className="bg-slate-950/60 p-2.5 rounded-xl border border-slate-800 text-xs text-slate-300 italic">
                      <span className="text-slate-500 font-semibold not-italic block text-[10px] mb-0.5">Müşteri Notu:</span>
                      "{resolvingDisputeItem.response_note}"
                    </div>
                  )}

                  {resolvingDisputeItem.dispute_file_name && (
                    <div className="flex items-center justify-between p-2 rounded-xl bg-sky-500/10 border border-sky-500/20 text-xs">
                      <div className="flex items-center gap-2 text-sky-300 truncate">
                        <Paperclip className="w-3.5 h-3.5 shrink-0 text-sky-400" />
                        <span className="truncate font-mono text-[11px]">{resolvingDisputeItem.dispute_file_name}</span>
                      </div>
                      <a
                        href={`/api/mutabakat/dispute-file/${resolvingDisputeItem.token}`}
                        target="_blank"
                        rel="noreferrer"
                        className="px-2 py-1 rounded bg-sky-500/20 hover:bg-sky-500/30 text-sky-300 font-semibold text-[10.5px] transition-colors shrink-0 flex items-center gap-1"
                      >
                        <Download className="w-3 h-3" /> İndir
                      </a>
                    </div>
                  )}

                  {/* Çözüm Seçenekleri */}
                  <div className="space-y-2 pt-1">
                    <label className="text-xs font-bold text-slate-300 block">Çözüm Kararını Seçiniz:</label>

                    {/* SEÇENEK 1: BİZİM KAYIT DOĞRU */}
                    <label
                      onClick={() => setResolutionType('OURS_CORRECT')}
                      className={`block p-3 rounded-xl border cursor-pointer transition-all ${
                        resolutionType === 'OURS_CORRECT'
                          ? 'bg-emerald-950/40 border-emerald-500 ring-2 ring-emerald-500/30 shadow-md'
                          : 'bg-slate-950/40 border-slate-800 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-start gap-2.5">
                        <input
                          type="radio"
                          name="resolutionType"
                          value="OURS_CORRECT"
                          checked={resolutionType === 'OURS_CORRECT'}
                          onChange={() => setResolutionType('OURS_CORRECT')}
                          className="mt-1 text-emerald-600 focus:ring-emerald-500"
                        />
                        <div className="flex-1">
                          <div className="font-bold text-white text-xs flex items-center gap-1.5">
                            <span>✅ Bizim Kaydımız Doğru (Müşteri Kabul Etti)</span>
                          </div>
                          <p className="text-[11px] text-slate-400 mt-0.5 leading-snug">
                            Müşteri ile görüşüldü; faturayı atladığını teyit etti. Bizdeki bakiye (<strong className="text-white">${recBal.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL</strong>) ile mutabık olarak onaylanır ve arşive kaldırılır.
                          </p>
                        </div>
                      </div>
                    </label>

                    {/* SEÇENEK 2: MÜŞTERİ HAKLI */}
                    <label
                      onClick={() => setResolutionType('CLIENT_CORRECT')}
                      className={`block p-3 rounded-xl border cursor-pointer transition-all ${
                        resolutionType === 'CLIENT_CORRECT'
                          ? 'bg-amber-950/40 border-amber-500 ring-2 ring-amber-500/30 shadow-md'
                          : 'bg-slate-950/40 border-slate-800 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-start gap-2.5">
                        <input
                          type="radio"
                          name="resolutionType"
                          value="CLIENT_CORRECT"
                          checked={resolutionType === 'CLIENT_CORRECT'}
                          onChange={() => setResolutionType('CLIENT_CORRECT')}
                          className="mt-1 text-amber-500 focus:ring-amber-500"
                        />
                        <div className="flex-1">
                          <div className="font-bold text-white text-xs flex items-center gap-1.5">
                            <span>📝 Müşterinin Dediği Doğru (${clientBal != null ? `${clientBal.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL` : 'Beyan Tutarı'})</span>
                          </div>
                          <p className="text-[11px] text-slate-400 mt-0.5 leading-snug">
                            Müşterinin ekstre veya dekontu incelendi ve haklı bulundu. Mutabakat bakiyesi müşterinin tutarına eşitlenir ve mutabık olarak onaylanır.
                          </p>

                          {resolutionType === 'CLIENT_CORRECT' && diff != null && Math.abs(diff) >= 0.01 && (
                            <div className="mt-2.5 pt-2 border-t border-amber-500/20 space-y-2">
                              <label className="flex items-center gap-2 cursor-pointer text-xs text-amber-200">
                                <input
                                  type="checkbox"
                                  checked={createAdjustment}
                                  onChange={(e) => setCreateAdjustment(e.target.checked)}
                                  className="rounded text-amber-500 focus:ring-amber-500"
                                />
                                <span className="font-semibold text-[11px]">
                                  Otomatik Düzeltme Kaydı İşle: Aradaki ${Math.abs(diff).toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL fark için carisine hareket eklensin.
                                </span>
                              </label>

                              <div className="text-[10px] text-slate-400 flex items-center gap-1.5 pt-0.5">
                                <span>Alternatif:</span>
                                <a
                                  href={`/details?firmId=${resolvingDisputeItem.firm_id}`}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="text-amber-400 underline hover:text-amber-300 inline-flex items-center gap-0.5"
                                >
                                  Cari Detayına Git (Manuel Evrak Ekle) ↗
                                </a>
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    </label>

                    {/* SEÇENEK 3: DÜZELTİLDİ, YENİDEN ONAYA GÖNDER */}
                    <label
                      onClick={() => setResolutionType('RESEND')}
                      className={`block p-3 rounded-xl border cursor-pointer transition-all ${
                        resolutionType === 'RESEND'
                          ? 'bg-sky-950/40 border-sky-500 ring-2 ring-sky-500/30 shadow-md'
                          : 'bg-slate-950/40 border-slate-800 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-start gap-2.5">
                        <input
                          type="radio"
                          name="resolutionType"
                          value="RESEND"
                          checked={resolutionType === 'RESEND'}
                          onChange={() => setResolutionType('RESEND')}
                          className="mt-1 text-sky-500 focus:ring-sky-500"
                        />
                        <div className="flex-1">
                          <div className="font-bold text-white text-xs flex items-center gap-1.5">
                            <span>🔄 Düzeltildi, Müşteriye Güncel Link Gönder</span>
                          </div>
                          <p className="text-[11px] text-slate-400 mt-0.5 leading-snug">
                            Hata düzeltildi. Müşteriye güncel hesap özeti ile yeni onay linki (WhatsApp & E-posta) gönderilir.
                          </p>

                          {resolutionType === 'RESEND' && (
                            <div className="mt-2 pt-2 border-t border-sky-500/20">
                              <label className="text-[10px] text-slate-300 block mb-1">Gönderilecek Güncel Bakiye (TL):</label>
                              <input
                                type="text"
                                value={customBalanceInput}
                                onChange={(e) => setCustomBalanceInput(e.target.value)}
                                placeholder={String(recBal)}
                                className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1 text-xs text-white font-mono"
                              />
                            </div>
                          )}
                        </div>
                      </div>
                    </label>
                  </div>

                  {/* Yönetici Çözüm Notu */}
                  <div>
                    <label className="text-[11px] font-semibold text-slate-300 block mb-1">
                      Yönetici Notu / Görüşme Detayı (Opsiyonel):
                    </label>
                    <textarea
                      value={resolutionNote}
                      onChange={(e) => setResolutionNote(e.target.value)}
                      rows={2}
                      placeholder="Örn: Yetkili Ahmet Bey ile telefonla görüşüldü, atlanan 15.03 faturası kabul edildi..."
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-xs text-slate-200 placeholder-slate-600 focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                </div>
              );
            })()}

            {/* Butonlar */}
            <div className="flex justify-end gap-2 pt-3 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setResolvingDisputeItem(null)}
                disabled={isResolving}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-white rounded-xl text-xs font-semibold"
              >
                Vazgeç
              </button>
              <button
                type="button"
                onClick={handleExecuteResolveDispute}
                disabled={isResolving}
                className="px-5 py-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-lg shadow-emerald-950 transition-all hover:scale-105"
              >
                {isResolving ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Kaydediliyor...</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>İtirazı Çözümle & Sisteme İşle</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* İLK GÖNDERİM KURALI UYARI MODALI */}
      {earlySendWarning && (
        <div className="fixed inset-0 bg-black/85 backdrop-blur-sm z-50 flex items-center justify-center p-4 animate-fade-in">
          <div className="bg-slate-900 border border-amber-500/50 rounded-2xl shadow-2xl max-w-md w-full p-5 space-y-4 text-left">
            <div className="flex items-center gap-3 text-amber-400 font-bold text-base pb-3 border-b border-slate-800">
              <div className="w-9 h-9 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5 text-amber-400" />
              </div>
              <div>
                <h4 className="text-white font-bold text-sm">İlk Gönderim Kuralı Uyarısı</h4>
                <p className="text-[10.5px] text-amber-400/90 font-normal mt-0.5">e-Fatura / e-Arşiv Yasal 7 Günlük Süre</p>
              </div>
            </div>

            <div className="space-y-2.5 text-xs text-slate-300 leading-relaxed">
              <div className="bg-amber-500/10 border border-amber-500/25 p-3 rounded-xl text-amber-200 text-xs">
                {earlySendWarning.warning}
              </div>
              <p className="text-[11px] text-slate-400">
                Geriye dönük 7 günlük fatura kesim hakkı ve evrakların muhasebeye ulaşması nedeniyle dönem biter bitmez gönderilen mutabakatlarda sıkça fark çıkmaktadır.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row items-center justify-end gap-2 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setEarlySendWarning(null)}
                className="w-full sm:w-auto px-3.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold"
              >
                İptal Et
              </button>
              {earlySendWarning.recommendedDate && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedPeriod(earlySendWarning.recommendedDate);
                    setEarlySendWarning(null);
                    setSuccessMsg(`Kesim tarihi tavsiye edilen ${earlySendWarning.recommendedDate} tarihine ayarlandı.`);
                  }}
                  className="w-full sm:w-auto px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-md flex items-center justify-center gap-1.5"
                >
                  <span>🗓️ ${earlySendWarning.recommendedDate} Olarak Planla</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleConfirmEarlySend}
                className="w-full sm:w-auto px-3.5 py-1.5 rounded-xl bg-rose-600/20 hover:bg-rose-600/30 text-rose-300 border border-rose-500/30 text-xs font-bold"
                title="Kuralı atlayarak derhal gönderimi başlat"
              >
                <span>Yine de Şimdi Gönder</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ŞABLON ÖNİZLEME MODALI */}
      {previewStage && (
        <div className="fixed inset-0 bg-black/85 backdrop-blur-sm z-50 flex items-center justify-center p-3 sm:p-4 animate-fade-in">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden text-left">
            <div className="flex items-center justify-between p-3.5 px-4 border-b border-slate-800 bg-slate-950/70">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-sky-500/10 border border-sky-500/30 flex items-center justify-center text-sky-400">
                  <Mail className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-white">
                    {previewStage === 'INITIAL' && '1. Aşama: İlk Gönderim Şablonu'}
                    {previewStage === 'REMINDER_1' && '2. Aşama: 1. Hatırlatma Şablonu'}
                    {previewStage === 'REMINDER_2' && '3. Aşama: 2. Hatırlatma (KDV Öncesi) Şablonu'}
                    {previewStage === 'FINAL_NOTICE' && '4. Aşama: Son Yasal Uyarı (TTK m. 94) Şablonu'}
                  </h3>
                  <p className="text-[10.5px] text-slate-400">
                    Müşteriye hem WhatsApp hem de E-Posta kanalı üzerinden iletilen resmi metinler
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPreviewStage(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 space-y-4 overflow-y-auto flex-1 text-xs">
              {isLoadingPreview ? (
                <div className="py-12 text-center text-slate-400 flex flex-col items-center gap-2">
                  <Loader2 className="w-6 h-6 animate-spin text-emerald-400" />
                  <span>Şablon yükleniyor...</span>
                </div>
              ) : (
                <>
                  <div>
                    <div className="flex items-center justify-between pb-1.5">
                      <span className="font-bold text-emerald-400 flex items-center gap-1.5">
                        <span>📱 WhatsApp Mesaj Metni</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          if (previewData?.whatsappCaption) {
                            navigator.clipboard.writeText(previewData.whatsappCaption);
                            alert('WhatsApp mesaj metni kopyalandı.');
                          }
                        }}
                        className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 text-[10.5px] font-semibold flex items-center gap-1 border border-slate-700"
                      >
                        <Copy className="w-3 h-3" /> Metni Kopyala
                      </button>
                    </div>
                    <pre className="bg-slate-950 p-3.5 rounded-xl border border-slate-800 text-slate-200 font-sans text-xs whitespace-pre-wrap leading-relaxed">
                      {previewData?.whatsappCaption}
                    </pre>
                  </div>

                  <div>
                    <div className="flex items-center justify-between pb-1.5">
                      <span className="font-bold text-sky-400 flex items-center gap-1.5">
                        <span>✉️ E-Posta Konu & Başlık Vurgusu</span>
                      </span>
                    </div>
                    <div className="bg-slate-950 p-3.5 rounded-xl border border-slate-800 space-y-2">
                      <div>
                        <span className="text-slate-500 text-[10.5px] block">Konu Satırı (Subject):</span>
                        <div className="text-white font-mono font-semibold text-xs mt-0.5">
                          {previewData?.emailSubject}
                        </div>
                      </div>
                      <div className="pt-2 border-t border-slate-800 text-[11px] text-slate-400 leading-normal">
                        📌 E-posta içerisinde HTML formatında bakiye kartı, onay/itiraz butonları, 6102 sayılı TTK m. 94 yasal bilgilendirmesi ve ekstre dökümü PDF eki yer almaktadır.
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>

            <div className="p-3 px-4 border-t border-slate-800 bg-slate-950/40 flex justify-end">
              <button
                type="button"
                onClick={() => setPreviewStage(null)}
                className="px-4 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold"
              >
                Kapat
              </button>
            </div>
          </div>
        </div>
      )}

      {/* OTOPİLOT TAKVİM AYARLARI MODALI (4 KART × 4 TARİH) */}
      {showAutopilotSettingsModal && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-3 sm:p-4 animate-fade-in">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between p-3.5 px-4 border-b border-slate-800 bg-slate-950/70">
              <div className="flex items-center gap-2">
                <Settings className="w-4 h-4 text-blue-400" />
                <div>
                  <h3 className="text-sm font-bold text-white">Otomatik Gönderim &amp; Hatırlatma Takvimi</h3>
                  <p className="text-[11px] text-slate-400">Her karttaki 1. tarih <strong className="text-emerald-400">gönderim günü</strong>, diğer 3 tarih <strong className="text-amber-300">hatırlatma günleridir</strong>. Boş bırakılan hatırlatmalar atlanır.</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowAutopilotSettingsModal(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 overflow-y-auto flex-1 space-y-3">
              {scheduleError && (
                <div className="p-2.5 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-200 text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{scheduleError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {(['Q1', 'Q2', 'Q3', 'Q4'] as const).map((qKey, qIdx) => {
                  const labels: Record<'Q1' | 'Q2' | 'Q3' | 'Q4', string> = {
                    Q1: '1. Kart — 1. Çeyrek (Q1)',
                    Q2: '2. Kart — 2. Çeyrek (Q2)',
                    Q3: '3. Kart — 3. Çeyrek (Q3)',
                    Q4: '4. Kart — 4. Çeyrek (Q4)'
                  };
                  const subLabels: Record<'Q1' | 'Q2' | 'Q3' | 'Q4', string> = {
                    Q1: '31 Mart kapanışı',
                    Q2: '30 Haziran kapanışı',
                    Q3: '30 Eylül kapanışı',
                    Q4: '31 Aralık yıl sonu kapanışı'
                  };
                  const fields: Array<{ key: 'initial' | 'reminder1' | 'reminder2' | 'reminder3'; label: string; isInitial?: boolean }> = [
                    { key: 'initial', label: '1. Gönderim Günü', isInitial: true },
                    { key: 'reminder1', label: '2. 1. Hatırlatma' },
                    { key: 'reminder2', label: '3. 2. Hatırlatma' },
                    { key: 'reminder3', label: '4. 3. Hatırlatma' }
                  ];
                  const draft = scheduleDraft[qKey];
                  return (
                    <div key={qKey} className="rounded-xl border border-slate-700/80 bg-slate-950/60 p-3 space-y-2.5">
                      <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                        <div>
                          <div className="text-xs font-extrabold text-white">{labels[qKey]}</div>
                          <div className="text-[10.5px] text-slate-400">{subLabels[qKey]}</div>
                        </div>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-500/15 text-blue-300 border border-blue-500/30">
                          {qIdx + 1}/4
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {fields.map(f => (
                          <label key={f.key} className="block space-y-1">
                            <span className={`text-[10.5px] font-bold flex items-center gap-1 ${f.isInitial ? 'text-emerald-400' : 'text-amber-300'}`}>
                              {f.isInitial ? <Send className="w-3 h-3" /> : <Bell className="w-3 h-3" />}
                              {f.label}
                            </span>
                            <input
                              type="date"
                              value={draft[f.key] || ''}
                              onChange={(e) => {
                                const val = e.target.value;
                                setScheduleDraft(prev => ({
                                  ...prev,
                                  [qKey]: { ...prev[qKey], [f.key]: val }
                                }));
                              }}
                              className={`w-full px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 text-white border outline-none transition-colors ${
                                f.isInitial
                                  ? 'border-emerald-500/50 focus:border-emerald-400'
                                  : 'border-slate-700 focus:border-amber-400'
                              }`}
                            />
                          </label>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="p-3 px-4 border-t border-slate-800 bg-slate-950/60 flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => handleSaveSchedules(true)}
                disabled={isSavingSchedules}
                className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 text-xs font-semibold disabled:opacity-50"
              >
                Varsayılanlara Sıfırla
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowAutopilotSettingsModal(false)}
                  disabled={isSavingSchedules}
                  className="px-4 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold"
                >
                  İptal
                </button>
                <button
                  type="button"
                  onClick={() => handleSaveSchedules(false)}
                  disabled={isSavingSchedules}
                  className="px-4 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
                >
                  {isSavingSchedules ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                  <span>Kaydet</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* OTOPİLOT GÜNLÜKLERİ MODALI */}
      {showAutopilotLogsModal && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-3 sm:p-4 animate-fade-in">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl max-w-3xl w-full max-h-[85vh] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between p-3.5 px-4 border-b border-slate-800 bg-slate-950/70">
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 text-emerald-400" />
                <h3 className="text-sm font-bold text-white">Otopilot Otomasyon Günlükleri</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowAutopilotLogsModal(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 overflow-y-auto flex-1 space-y-2 text-xs">
              {!autopilotStatus?.recentLogs || autopilotStatus.recentLogs.length === 0 ? (
                <div className="text-center py-8 text-slate-400">Henüz kaydedilmiş bir otomasyon işlemi bulunmuyor.</div>
              ) : (
                autopilotStatus.recentLogs.map(log => (
                  <div key={log.id} className="p-2.5 rounded-xl bg-slate-950/60 border border-slate-800 flex items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${log.status === 'SUCCESS' ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30' : log.status === 'WARNING_CONNECTION' ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30' : 'bg-rose-500/20 text-rose-300 border border-rose-500/30'}`}>
                          {log.status === 'SUCCESS' ? 'BAŞARILI' : log.status === 'WARNING_CONNECTION' ? 'BAĞLANTI UYARISI' : 'HATA'}
                        </span>
                        <span className="font-bold text-white">{log.stage_name || log.stage}</span>
                        <span className="text-slate-400">({log.period})</span>
                      </div>
                      <div className="text-[11px] text-slate-400 mt-1">
                        {log.details || `Gönderilen: ${log.sent_count} Firma`}
                      </div>
                    </div>
                    <div className="text-right text-[10.5px] text-slate-400 shrink-0">
                      <div>{new Date(log.executed_at).toLocaleDateString('tr-TR')}</div>
                      <div>{new Date(log.executed_at).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })}</div>
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="p-3 px-4 border-t border-slate-800 bg-slate-950/50 flex justify-end">
              <button
                type="button"
                onClick={() => setShowAutopilotLogsModal(false)}
                className="px-4 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold"
              >
                Kapat
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TOPLU FİRMA TELEFON & E-POSTA GİRİŞ MODALI */}
      {showBulkContactModal && (() => {
        const q = String(bulkContactSearch || '').trim();
        const safeRows = Array.isArray(bulkContactRows) ? bulkContactRows : [];
        const filteredRows = safeRows.filter(r => {
          const p = String(r.phone || '').trim();
          if (bulkContactOnlyMissing && p.length >= 10) return false;
          if (!q) return true;
          return trIncludes(r.firmName, q) || trIncludes(p, q) || trIncludes(r.email, q);
        });
        const changedCount = safeRows.filter(
          r => String(r.phone || '').trim() !== String(r.originalPhone || '').trim() ||
               String(r.email || '').trim() !== String(r.originalEmail || '').trim()
        ).length;
        const missingPhoneCount = safeRows.filter(r => String(r.phone || '').trim().length < 10).length;

        return (
          <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6">
            <div className="bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl w-full max-w-4xl h-[85vh] flex flex-col overflow-hidden">
              {/* Başlık */}
              <div className="p-4 border-b border-slate-800 flex items-center justify-between gap-3 bg-slate-950/70 shrink-0">
                <div>
                  <h3 className="text-base font-bold text-white flex items-center gap-2">
                    <Phone className="w-5 h-5 text-indigo-400" />
                    <span>Firma Telefon & E-Posta Bilgilerini Gir</span>
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Toplam <strong className="text-white">{safeRows.length}</strong> firma • Telefonu eksik: <strong className="text-amber-400">{missingPhoneCount}</strong> • Değişiklik: <strong className="text-emerald-400">{changedCount}</strong>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowBulkContactModal(false)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Arama ve Filtre */}
              <div className="p-3 border-b border-slate-800 bg-slate-900 flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-center shrink-0">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={bulkContactSearch}
                    onChange={e => setBulkContactSearch(e.target.value)}
                    placeholder="Firma adı, telefon veya e-posta ara..."
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl pl-9 pr-3 py-2 text-xs text-white placeholder-slate-500 focus:border-indigo-500 outline-none"
                  />
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setBulkContactOnlyMissing(false)}
                    className={`px-3 py-2 rounded-xl text-xs font-bold transition-colors ${!bulkContactOnlyMissing ? 'bg-indigo-600 text-white' : 'bg-slate-800 text-slate-400 hover:text-white'}`}
                  >
                    Tümü ({safeRows.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setBulkContactOnlyMissing(true)}
                    className={`px-3 py-2 rounded-xl text-xs font-bold transition-colors ${bulkContactOnlyMissing ? 'bg-amber-600 text-white' : 'bg-slate-800 text-slate-400 hover:text-white'}`}
                  >
                    Telefonu Eksik ({missingPhoneCount})
                  </button>
                </div>
              </div>

              {/* Liste */}
              <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-slate-800/70">
                <div className="grid grid-cols-12 gap-2 px-4 py-2 bg-slate-950/80 text-[10px] font-bold uppercase text-slate-400 sticky top-0 z-10 border-b border-slate-800">
                  <div className="col-span-5">Firma Adı</div>
                  <div className="col-span-3">Telefon (WhatsApp)</div>
                  <div className="col-span-4">E-Posta Adresi</div>
                </div>
                {filteredRows.length === 0 ? (
                  <div className="p-8 text-center text-slate-500 text-xs">
                    Kriterlere uygun firma bulunamadı.
                  </div>
                ) : (
                  filteredRows.map((row) => {
                    const rowPhone = String(row.phone || '');
                    const rowEmail = String(row.email || '');
                    const isDirty = rowPhone.trim() !== String(row.originalPhone || '').trim() ||
                                    rowEmail.trim() !== String(row.originalEmail || '').trim();
                    return (
                      <div
                        key={row.firmId}
                        className={`grid grid-cols-12 gap-2 px-4 py-2 items-center transition-colors ${isDirty ? 'bg-emerald-500/10' : 'hover:bg-slate-800/40'}`}
                      >
                        <div className="col-span-5 text-xs font-medium text-slate-200 truncate" title={row.firmName}>
                          {row.firmName}
                          {isDirty && <span className="ml-1.5 text-[10px] text-emerald-400 font-bold">●</span>}
                        </div>
                        <div className="col-span-3">
                          <input
                            type="tel"
                            value={rowPhone}
                            onChange={e => handleBulkContactFieldChange(row.firmId, 'phone', e.target.value)}
                            placeholder="05XX XXX XX XX"
                            className={`w-full bg-slate-950 border rounded-lg px-2.5 py-1.5 text-xs text-white font-mono placeholder-slate-600 focus:border-indigo-500 outline-none ${
                              rowPhone.trim().length >= 10 ? 'border-slate-700' : 'border-amber-500/40'
                            }`}
                          />
                        </div>
                        <div className="col-span-4">
                          <input
                            type="email"
                            value={rowEmail}
                            onChange={e => handleBulkContactFieldChange(row.firmId, 'email', e.target.value)}
                            placeholder="muhasebe@firma.com"
                            className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white placeholder-slate-600 focus:border-indigo-500 outline-none"
                          />
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Alt Çubuk */}
              <div className="p-3.5 px-4 border-t border-slate-800 bg-slate-950/70 flex items-center justify-between gap-3 shrink-0">
                <span className="text-xs text-slate-400">
                  {changedCount > 0 ? (
                    <span className="text-emerald-400 font-semibold">{changedCount} firmada değişiklik yapıldı.</span>
                  ) : (
                    'Henüz değişiklik yapılmadı.'
                  )}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowBulkContactModal(false)}
                    className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold"
                  >
                    Vazgeç
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveBulkContacts}
                    disabled={isSavingBulkContacts || changedCount === 0}
                    className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-40 transition-colors shadow-md"
                  >
                    {isSavingBulkContacts ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                    <span>Değişiklikleri Kaydet ({changedCount})</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      <WaAntiBanModal
        open={showAntiBanModal}
        onClose={() => setShowAntiBanModal(false)}
        onSaved={(st) => {
          setAntiBanStatus(st);
          setSuccessMsg('WhatsApp Anti-Ban koruma ayarları kaydedildi.');
        }}
      />

    </div>
  );
};

export default Reconciliation;
