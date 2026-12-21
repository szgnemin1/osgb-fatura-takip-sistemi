/* Copyright (c) 2026 Mehmet Emin Sezgin (szgn_emin) <m.e.sezgin04@gmail.com>. Lisans: PolyForm Noncommercial 1.0.0 — Kaynak kod açıktır; yazılı izin olmadan satılamaz, ticari amaçla kullanılamaz veya ücretli bir sisteme dahil edilemez. */
import React, { useState, useEffect, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { trIncludes } from '../utils/turkishSearch';
import io from 'socket.io-client';
import {
  Receipt,
  Search,
  Filter,
  CheckCircle,
  Copy,
  Check,
  ClipboardCopy,
  XCircle,
  History,
  RotateCcw,
  KeyRound,
  ArrowRight,
  ArrowLeft,
  ShieldAlert,
  AlertTriangle
} from 'lucide-react';
import { InvoiceType, ServiceType } from '../types';

// --- YARDIMCI FONKSİYONLAR ---
const numberToTurkishText = (amount: number): string => {
  if (amount === 0) return "SIFIR";
  const ones = ["", "BİR", "İKİ", "ÜÇ", "DÖRT", "BEŞ", "ALTI", "YEDİ", "SEKİZ", "DOKUZ"];
  const tens = ["", "ON", "YİRMİ", "OTUZ", "KIRK", "ELLİ", "ALTMIŞ", "YETMİŞ", "SEKSEN", "DOKSAN"];
  const groups = ["", "BİN", "MİLYON", "MİLYAR"];
  const integerPart = Math.floor(amount);
  const decimalPart = Math.round((amount - integerPart) * 100);

  const convertGroup = (num: number) => {
    if (num === 0) return "";
    const h = Math.floor(num / 100);
    const t = Math.floor((num % 100) / 10);
    const o = num % 10;
    let res = "";
    if (h === 1) res += "YÜZ"; else if (h > 1) res += ones[h] + "YÜZ";
    res += tens[t] + ones[o];
    return res;
  };

  let str = "";
  let tempInt = integerPart;
  let groupIndex = 0;
  if (tempInt === 0) str = "SIFIR";
  while (tempInt > 0) {
    const part = tempInt % 1000;
    if (part > 0) {
      let partStr = convertGroup(part);
      if (groupIndex === 1 && part === 1) partStr = "";
      str = partStr + groups[groupIndex] + str;
    }
    tempInt = Math.floor(tempInt / 1000);
    groupIndex++;
  }
  let result = `YALNIZ${str}TÜRKLİRASI`;
  if (decimalPart > 0) result += convertGroup(decimalPart) + "KURUŞ";
  return result + "DIR.";
};

const formatCurrency = (val: number) => {
  return (val || 0).toLocaleString('tr-TR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }) + ' ₺';
};

// --- GÜÇLENDİRİLMİŞ KOPYALAMA FONKSİYONU ---
const safeCopyToClipboard = async (text: string) => {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
    } else {
      const textArea = document.createElement("textarea");
      textArea.value = text;
      textArea.style.position = "fixed";
      textArea.style.left = "-9999px";
      textArea.style.top = "0";
      textArea.setAttribute('readonly', '');
      document.body.appendChild(textArea);
      textArea.focus();
      textArea.select();
      const successful = document.execCommand('copy');
      document.body.removeChild(textArea);
      if (!successful) throw new Error('Fallback copy failed');
    }
  } catch (err) {
    console.error("Kopyalama hatası:", err);
  }
};

interface CopyActionButtonProps {
  text?: string | number;
  label: string;
  shortLabel?: string;
  copiedLabel?: string;
  title?: string;
  className?: string;
  valueToCopy?: string | number;
}

const CopyActionButton: React.FC<CopyActionButtonProps> = ({
  text,
  label,
  shortLabel,
  copiedLabel = 'Kopyalandı!',
  title,
  className = '',
  valueToCopy
}) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = (e: React.MouseEvent) => {
    e.stopPropagation();
    window.focus();
    const content = valueToCopy !== undefined ? valueToCopy : text;
    const val = typeof content === 'number' ? content.toFixed(2) : String(content || '');
    if (!val) return;
    safeCopyToClipboard(val).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      title={copied ? 'Kopyalandı!' : (title || label)}
      className={`inline-flex items-center justify-center gap-1 sm:gap-1.5 rounded-lg sm:rounded-xl font-bold transition-all duration-150 select-none active:scale-[0.98] ${
        copied
          ? 'bg-emerald-600 text-white border border-emerald-400 shadow-md shadow-emerald-900/40'
          : 'bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-600 hover:border-blue-400'
      } ${className}`}
    >
      {copied ? (
        <Check className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
      ) : (
        <Copy className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0 opacity-85" />
      )}
      {copied ? (
        <span className="truncate">{copiedLabel}</span>
      ) : shortLabel ? (
        <>
          <span className="hidden sm:inline truncate">{label}</span>
          <span className="sm:hidden truncate">{shortLabel}</span>
        </>
      ) : (
        <span className="truncate">{label}</span>
      )}
    </button>
  );
};

const InvoiceTypeBadge = ({ type, large = false }: { type?: string; large?: boolean }) => {
  const isEFatura = type === InvoiceType.E_FATURA;
  const sizeClass = large
    ? 'px-3 py-1.5 text-xs sm:text-sm rounded-xl'
    : 'px-1.5 py-0.5 text-[10px] rounded';
  if (isEFatura) {
    return (
      <span className={`inline-flex items-center font-extrabold bg-indigo-500/20 text-indigo-300 border border-indigo-400/40 whitespace-nowrap ${sizeClass}`}>
        {large ? 'E-FATURA' : 'E-FAT'}
      </span>
    );
  }
  return (
    <span className={`inline-flex items-center font-extrabold bg-amber-500/20 text-amber-300 border border-amber-400/40 whitespace-nowrap ${sizeClass}`}>
      {large ? 'E-ARŞİV' : 'E-ARŞ'}
    </span>
  );
};

interface TerminalInvoice {
  id: string;
  firmId: string;
  firmName: string;
  taxNumber: string;
  taxOffice: string;
  address: string;
  invoiceType: string;
  debt: number;
  credit?: number;
  date: string;
  description: string;
  category?: string;
  month: number;
  year: number;
  status: 'PENDING' | 'APPROVED';
  calculatedDetails?: {
    expertShare?: number;
    doctorShare?: number;
    extraItemAmount?: number;
    isHealthOnlyInvoice?: boolean;
  };
  priorBalance?: number;
  firm?: {
    id: string;
    name: string;
    taxNumber?: string;
    tcNumber?: string;
    sgkNumber?: string;
    taxOffice?: string;
    address?: string;
    defaultInvoiceType?: string;
    expertPercentage?: number;
    doctorPercentage?: number;
    serviceType?: string;
  };
}

interface BatchTerminalResponse {
  success: boolean;
  operatorName: string;
  code: string;
  batchId: string;
  totalCount: number;
  approvedCount: number;
  pendingCount: number;
  globalSettings?: {
    vatRateExpert?: number;
    vatRateDoctor?: number;
    simpleDebtMode?: boolean;
    bankInfo?: string;
  };
  invoices: TerminalInvoice[];
}

// --- AKILLI KOPYALAMA BUTONU ---
const TerminalSmartCopyButton: React.FC<{
  inv: TerminalInvoice;
  globalSettings?: any;
  className?: string;
}> = ({ inv, globalSettings, className = '' }) => {
  const [copied, setCopied] = useState(false);
  const priorBalance = inv.priorBalance || 0;
  const totalDebt = priorBalance + inv.debt;

  if (globalSettings?.simpleDebtMode && priorBalance <= 0.1) {
    return null;
  }

  const handleSmartTextCopy = (e: React.MouseEvent) => {
    e.stopPropagation();
    window.focus();
    try {
      const dateStr = new Date().toLocaleDateString('tr-TR');
      const bankText = globalSettings?.bankInfo || '';
      const formattedTotal = totalDebt.toFixed(2) + ' TL';
      let finalStr = "";

      if (globalSettings?.simpleDebtMode) {
        finalStr = `${dateStr} Tarihi itibariyle Toplam Borç Bakiyeniz: ${formattedTotal}'dir. ${bankText}`;
      } else {
        const textAmount = numberToTurkishText(inv.debt);
        finalStr = textAmount;
        if (priorBalance > 0.1) {
          finalStr += ` "${dateStr} Tarihi itibariyle Borç Bakiyesi: ${formattedTotal}'dir. ${bankText}`;
        }
      }

      safeCopyToClipboard(finalStr).then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      });
    } catch (err) {
      console.error(err);
    }
  };

  return (
    <button
      type="button"
      onClick={handleSmartTextCopy}
      className={`inline-flex items-center justify-center gap-1.5 rounded-xl font-bold transition-all duration-150 border active:scale-[0.98] ${
        copied
          ? 'bg-emerald-600 text-white border-emerald-400 shadow-md shadow-emerald-900/40'
          : 'bg-blue-600 hover:bg-blue-500 text-white border-blue-400/60 shadow-sm'
      } ${className}`}
      title={copied ? "Metin Kopyalandı!" : "Bakiyeyi ve Fatura Metnini Kopyala"}
    >
      {copied ? (
        <Check className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
      ) : (
        <ClipboardCopy className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
      )}
      {copied ? (
        <span className="truncate">Kopyalandı!</span>
      ) : (
        <>
          <span className="hidden sm:inline truncate">Bakiye / Metin Kopyala</span>
          <span className="sm:hidden truncate">Bakiye/Metin</span>
        </>
      )}
    </button>
  );
};

// ==========================================
// ANA BİLEŞEN: CUTTING PORTAL (Tam Ekran Tek-Tek Fatura Kesim Terminali)
// ==========================================
export const CuttingPortal: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialCode = searchParams.get('kod') || '';

  const [code, setCode] = useState(initialCode);
  const [pinInput, setPinInput] = useState(initialCode);
  const [batchData, setBatchData] = useState<BatchTerminalResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [approving, setApproving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<'PENDING' | 'HISTORY'>('PENDING');
  const [filterType, setFilterType] = useState<'ALL' | InvoiceType>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [currentIndex, setCurrentIndex] = useState(0);

  // Veri Çekme
  const fetchTerminalData = async (opCode: string) => {
    if (!opCode) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/batches/terminal/${opCode.trim()}`);
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || 'Bu koda ait aktif bir kesim görevi bulunamadı.');
      }
      const data: BatchTerminalResponse = await res.json();
      setBatchData(data);
      setCode(opCode.trim());
    } catch (e: any) {
      setError(e.message || 'Bağlantı hatası oluştu');
      setBatchData(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const q = searchParams.get('kod');
    if (q) {
      setPinInput(q);
      fetchTerminalData(q);
    }
  }, [searchParams]);

  // Socket.io Canlı Senkronizasyon
  useEffect(() => {
    const socket = io();
    const handleUpdate = () => {
      if (code) {
        fetchTerminalData(code);
      }
    };
    socket.on('batch_updated', handleUpdate);
    socket.on('transaction_approved', handleUpdate);
    socket.on('db_updated', handleUpdate);

    return () => {
      socket.off('batch_updated', handleUpdate);
      socket.off('transaction_approved', handleUpdate);
      socket.off('db_updated', handleUpdate);
      socket.disconnect();
    };
  }, [code]);

  // Giriş Yap
  const handlePinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!pinInput.trim()) return;
    setSearchParams({ kod: pinInput.trim() });
    fetchTerminalData(pinInput.trim());
  };

  // Bekleyen ve Onaylanan Listeleri
  const allInvoices = useMemo(() => batchData?.invoices || [], [batchData?.invoices]);
  const pendingInvoices = useMemo(() => {
    return allInvoices
      .filter(inv => inv.status === 'PENDING')
      .sort((a, b) => String(a.firmName ?? '').localeCompare(String(b.firmName ?? ''), 'tr'));
  }, [allInvoices]);

  const approvedInvoices = useMemo(() => {
    return allInvoices
      .filter(inv => inv.status === 'APPROVED')
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  }, [allInvoices]);

  // Filtreleme
  const filteredPending = useMemo(() => {
    return pendingInvoices.filter(inv => {
      const matchesType = filterType === 'ALL' || inv.invoiceType === filterType;
      const matchesSearch =
        !searchQuery.trim() ||
        trIncludes(inv.firmName, searchQuery) ||
        trIncludes(inv.taxNumber, searchQuery) ||
        trIncludes(inv.description, searchQuery);
      return matchesType && matchesSearch;
    });
  }, [pendingInvoices, filterType, searchQuery]);

  const filteredApproved = useMemo(() => {
    return approvedInvoices.filter(inv => {
      const matchesType = filterType === 'ALL' || inv.invoiceType === filterType;
      const matchesSearch =
        !searchQuery.trim() ||
        trIncludes(inv.firmName, searchQuery) ||
        trIncludes(inv.taxNumber, searchQuery) ||
        trIncludes(inv.description, searchQuery);
      return matchesType && matchesSearch;
    });
  }, [approvedInvoices, filterType, searchQuery]);

  // currentIndex sınırlarını her zaman geçerli aralıkta tut
  useEffect(() => {
    const maxIdx = Math.max(0, filteredPending.length - 1);
    setCurrentIndex(prev => (prev > maxIdx ? maxIdx : prev < 0 ? 0 : prev));
  }, [filteredPending.length]);

  // Klavye kısayolları (ArrowLeft / ArrowRight)
  useEffect(() => {
    if (activeTab !== 'PENDING' || filteredPending.length <= 1) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'ArrowRight') {
        setCurrentIndex(prev => Math.min(filteredPending.length - 1, prev + 1));
      } else if (e.key === 'ArrowLeft') {
        setCurrentIndex(prev => Math.max(0, prev - 1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTab, filteredPending.length]);

  // Global Ayarlar
  const globalSettings = batchData?.globalSettings || {
    vatRateExpert: 20,
    vatRateDoctor: 20,
    simpleDebtMode: false,
    bankInfo: ''
  };

  // Tekli Onay (Cariye İşleme)
  const handleApprove = async (id: string) => {
    if (!code || approving) return;
    setApproving(true);
    setActionError(null);
    try {
      const res = await fetch('/api/batches/terminal/approve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, transactionId: id })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setActionError(json.error || `Onay hatası (${res.status})`);
        return;
      }
      await fetchTerminalData(code);
    } catch (e: any) {
      console.error(e);
      setActionError(e?.message || 'Sunucuya ulaşılamadı.');
    } finally {
      setApproving(false);
    }
  };

  // Onayı Geri Al
  const handleUnapprove = async (id: string) => {
    if (!code) return;
    try {
      const res = await fetch('/api/batches/terminal/unapprove', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, transactionId: id })
      });
      if (res.ok) {
        await fetchTerminalData(code);
      }
    } catch (e) {
      console.error(e);
    }
  };

  // Aktif kartın tutar kırılımı
  const computeShares = (inv: TerminalInvoice) => {
    const firm = inv.firm;
    const isHealthInvoice =
      inv.category === 'HEALTH_EXAM' ||
      inv.calculatedDetails?.isHealthOnlyInvoice ||
      (inv.description && inv.description.toLowerCase().includes('sağlık tetkik'));

    let expertVal = isHealthInvoice ? 0 : (inv.calculatedDetails?.expertShare || 0);
    let doctorVal = isHealthInvoice ? 0 : (inv.calculatedDetails?.doctorShare || 0);
    const healthVal = isHealthInvoice
      ? (inv.calculatedDetails?.extraItemAmount || inv.debt)
      : (inv.calculatedDetails?.extraItemAmount || 0);

    if (!isHealthInvoice && expertVal === 0 && doctorVal === 0 && firm) {
      let eRate = firm.expertPercentage ?? 50;
      let dRate = firm.doctorPercentage ?? 50;
      if (firm.serviceType === ServiceType.EXPERT_ONLY) {
        dRate = 0;
        eRate = 100;
      }
      if (firm.serviceType === ServiceType.DOCTOR_ONLY) {
        eRate = 0;
        dRate = 100;
      }

      const vatExpert = globalSettings?.vatRateExpert ?? 20;
      const vatDoctor = globalSettings?.vatRateDoctor ?? 20;

      if (firm.serviceType === ServiceType.EXPERT_ONLY) {
        expertVal = inv.debt / (1 + vatExpert / 100);
      } else if (firm.serviceType === ServiceType.DOCTOR_ONLY) {
        doctorVal = inv.debt / (1 + vatDoctor / 100);
      } else {
        const grossExpert = inv.debt * (eRate / 100);
        const grossDoctor = inv.debt * (dRate / 100);
        expertVal = grossExpert / (1 + vatExpert / 100);
        doctorVal = grossDoctor / (1 + vatDoctor / 100);
      }
    }

    return { expertVal, doctorVal, healthVal, hasHealth: healthVal > 0 };
  };

  // --- EĞER KOD GİRİLMEDİYSE: 4 HANELİ GÜVENLİK GİRİŞ EKRANI ---
  if (!batchData) {
    return (
      <div className="h-[100dvh] w-full bg-slate-950 flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-6 sm:p-8 shadow-2xl">
          <div className="flex flex-col items-center text-center mb-6">
            <div className="p-4 bg-blue-500/10 border border-blue-500/30 rounded-2xl text-blue-400 mb-3 shadow-inner">
              <KeyRound className="w-9 h-9" />
            </div>
            <h2 className="text-xl font-bold text-slate-100">Fatura Kesim Terminali</h2>
            <p className="text-sm text-slate-400 mt-1">
              Lütfen size iletilen 4 haneli güvenlik şifrenizi girin.
            </p>
          </div>

          {error && (
            <div className="mb-4 p-3 bg-rose-500/10 border border-rose-500/30 rounded-xl flex items-center gap-2 text-rose-300 text-xs sm:text-sm">
              <ShieldAlert className="w-5 h-5 shrink-0 text-rose-400" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handlePinSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5 text-center tracking-wider">
                4 HANELİ GÜVENLİK ŞİFRESİ
              </label>
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={4}
                value={pinInput}
                onChange={e => setPinInput(e.target.value.replace(/\D/g, ''))}
                placeholder="••••"
                autoFocus
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-4 py-4 text-center text-3xl font-mono font-bold tracking-[0.45em] text-blue-300 placeholder-slate-700 outline-none focus:border-blue-500 transition-colors shadow-inner"
              />
            </div>

            <button
              type="submit"
              disabled={loading || pinInput.trim().length !== 4}
              className="w-full min-h-[54px] bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white font-bold py-3 rounded-xl text-base flex items-center justify-center gap-2 shadow-lg shadow-blue-500/20 transition-all disabled:opacity-50"
            >
              {loading ? (
                <span>Kontrol Ediliyor...</span>
              ) : (
                <>
                  <span>Giriş Yap & Faturaları Getir</span>
                  <ArrowRight className="w-5 h-5" />
                </>
              )}
            </button>
          </form>

          <p className="text-xs text-slate-500 text-center mt-5">
            Güvenlik gereği şifreler 4 haneli olup yöneticiniz tarafından yenilenebilir.
          </p>
        </div>
      </div>
    );
  }

  const progressPercent = batchData.totalCount > 0
    ? Math.round((batchData.approvedCount / batchData.totalCount) * 100)
    : 0;
  const activeInvoice = filteredPending[currentIndex] || null;
  const activeShares = activeInvoice ? computeShares(activeInvoice) : null;

  return (
    <div className="h-[100dvh] w-full flex flex-col overflow-hidden bg-slate-950 text-slate-100">
      {/* --- KOMPAKT ÜST BAR --- */}
      <header className="shrink-0 bg-slate-900/95 border-b border-slate-800 px-2 sm:px-3 py-1.5 shadow-lg">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-1.5">
          {/* Sol: Operatör + İlerleme */}
          <div className="flex items-center justify-between lg:justify-start gap-1.5 min-w-0">
            <div className="flex items-center gap-1.5 min-w-0">
              <div className="p-1 sm:p-1.5 bg-blue-500/10 border border-blue-500/30 rounded-lg text-blue-400 shrink-0">
                <Receipt className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              </div>
              <div className="flex items-center gap-1.5 bg-slate-950 border border-slate-800 px-2 py-0.5 sm:py-1 rounded-full text-[11px] sm:text-xs min-w-0">
                <span className="w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-full bg-emerald-400 animate-pulse shrink-0" />
                <span className="text-slate-100 font-bold truncate max-w-[95px] sm:max-w-none">{batchData.operatorName}</span>
                <span className="text-blue-400 font-mono text-[10px] sm:text-[11px] font-bold shrink-0">({code})</span>
                <button
                  type="button"
                  onClick={() => {
                    setBatchData(null);
                    setCode('');
                    setSearchParams({});
                  }}
                  className="text-slate-400 hover:text-white ml-0.5 text-[10px] sm:text-[11px] underline shrink-0"
                  title="Kodu Değiştir"
                >
                  Değiştir
                </button>
              </div>
            </div>

            <div
              data-testid="header-progress"
              className="flex items-center gap-1.5 bg-slate-950 px-2 py-0.5 sm:py-1 rounded-lg border border-slate-800 text-[11px] sm:text-xs shrink-0"
            >
              <div className="w-10 sm:w-20 bg-slate-800 h-1.5 sm:h-2 rounded-full overflow-hidden">
                <div
                  className="bg-emerald-500 h-full transition-all duration-300 rounded-full"
                  style={{ width: `${progressPercent}%` }}
                />
              </div>
              <span className="font-mono text-[10px] sm:text-[11px] font-bold text-emerald-400 whitespace-nowrap">
                {batchData.approvedCount}/{batchData.totalCount} (%{progressPercent})
              </span>
            </div>
          </div>

          {/* Sağ: Sekmeler, Filtre, Arama */}
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-1.5 min-w-0">
            <div className="flex bg-slate-950 p-0.5 rounded-lg border border-slate-800 shrink-0">
              <button
                type="button"
                onClick={() => setActiveTab('PENDING')}
                className={`flex items-center gap-1 px-2 py-1 rounded-md text-[11px] sm:text-xs font-bold transition-all whitespace-nowrap ${
                  activeTab === 'PENDING'
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Receipt className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                <span>Bekleyen ({pendingInvoices.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('HISTORY')}
                className={`flex items-center gap-1 px-2 py-1 rounded-md text-[11px] sm:text-xs font-bold transition-all whitespace-nowrap ${
                  activeTab === 'HISTORY'
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <History className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                <span>Kestiklerim ({approvedInvoices.length})</span>
              </button>
            </div>

            <div className="relative shrink-0">
              <Filter className="absolute left-2 top-1/2 -translate-y-1/2 w-3 h-3 sm:w-3.5 sm:h-3.5 text-slate-500 pointer-events-none" />
              <select
                data-testid="header-filter-select"
                value={filterType}
                onChange={e => {
                  setFilterType(e.target.value as any);
                  setCurrentIndex(0);
                }}
                className="bg-slate-950 border border-slate-700 text-slate-200 text-[11px] sm:text-xs rounded-lg pl-6 pr-1.5 py-1 outline-none cursor-pointer hover:border-blue-500 transition-colors"
              >
                <option value="ALL">Tümü</option>
                <option value={InvoiceType.E_FATURA}>E-Fatura</option>
                <option value={InvoiceType.E_ARSIV}>E-Arşiv</option>
              </select>
            </div>

            <div className="relative flex-1 min-w-[110px] sm:w-44">
              <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-3 h-3 sm:w-3.5 sm:h-3.5 text-slate-500 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={e => {
                  setSearchQuery(e.target.value);
                  setCurrentIndex(0);
                }}
                placeholder="Firma / VKN ara..."
                className="w-full bg-slate-950 border border-slate-700 rounded-lg pl-6 pr-6 py-1 text-[11px] sm:text-xs text-slate-100 placeholder-slate-500 outline-none focus:border-blue-500 transition-colors"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setCurrentIndex(0);
                  }}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300"
                  title="Temizle"
                >
                  <XCircle className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* ======================================================== */}
      {/* --- TAB 1: TEK TEK TAM EKRAN FATURA KESİM KOKPİTİ --- */}
      {/* ======================================================== */}
      {activeTab === 'PENDING' && (
        <main className="flex-1 min-h-0 w-full flex flex-col p-1.5 sm:p-3 overflow-hidden">
          {activeInvoice && activeShares ? (
            <section
              key={activeInvoice.id}
              data-testid="active-invoice-card"
              className="flex-1 min-h-0 w-full bg-slate-900 border border-slate-700/80 rounded-xl sm:rounded-2xl shadow-2xl flex flex-col overflow-hidden"
            >
              {/* ANA İÇERİK (Tüm pencere boyutlarında tek ekrana sığar) */}
              <div className="flex-1 min-h-0 overflow-y-auto p-2 sm:p-3 lg:p-5 flex flex-col gap-1.5 sm:gap-2.5 lg:gap-3">
                {/* 1. ÜST SATIR: Sayaç + Fatura Tipi + Firma Adı + Kopyala */}
                <div className="shrink-0 space-y-1.5 sm:space-y-2 border-b border-slate-800 pb-2 sm:pb-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                      <span
                        data-testid="invoice-counter"
                        className="inline-flex items-center px-2 py-0.5 sm:px-3 sm:py-1 rounded-lg sm:rounded-xl bg-blue-600/20 text-blue-300 border border-blue-500/40 font-mono text-xs sm:text-sm font-extrabold whitespace-nowrap"
                      >
                        {currentIndex + 1} / {filteredPending.length}
                      </span>
                      <InvoiceTypeBadge type={activeInvoice.invoiceType} />
                    </div>
                    {activeInvoice.description && (
                      <span className="hidden md:inline-flex text-xs text-slate-300 italic bg-slate-950/70 border border-slate-800 px-2.5 py-0.5 rounded-lg max-w-[320px] truncate">
                        {activeInvoice.description}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <h1 className="text-[clamp(0.95rem,2.1vw,1.75rem)] font-extrabold text-white leading-tight line-clamp-2 sm:line-clamp-1 select-text flex-1 min-w-0">
                      {activeInvoice.firmName}
                    </h1>
                    <CopyActionButton
                      text={activeInvoice.firmName}
                      label="Firma Adını Kopyala"
                      shortLabel="Firma"
                      title="Firma Adını Kopyala"
                      className="min-h-[32px] sm:min-h-[36px] lg:min-h-[42px] px-2.5 sm:px-3.5 text-xs sm:text-sm shrink-0"
                    />
                  </div>

                  {/* VKN / Vergi Dairesi / Adres Satırı */}
                  <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                    {activeInvoice.taxNumber ? (
                      <div className="inline-flex items-center gap-1.5 bg-slate-950 border border-slate-700 rounded-lg sm:rounded-xl px-2 py-0.5 sm:py-1">
                        <span className="text-[11px] sm:text-xs font-bold text-slate-400">VKN:</span>
                        <span
                          data-testid="invoice-vkn"
                          className="font-mono text-xs sm:text-sm lg:text-base font-extrabold text-amber-300 tracking-wide select-text whitespace-nowrap"
                        >
                          {activeInvoice.taxNumber}
                        </span>
                        <CopyActionButton
                          text={activeInvoice.taxNumber}
                          label="VKN Kopyala"
                          shortLabel="VKN"
                          title="VKN Kopyala"
                          className="min-h-[28px] sm:min-h-[30px] lg:min-h-[36px] px-2 sm:px-2.5 text-[11px] sm:text-xs"
                        />
                      </div>
                    ) : (
                      <div
                        data-testid="invoice-vkn-missing"
                        className="inline-flex items-center gap-1.5 bg-amber-500/15 border border-amber-500/40 text-amber-300 rounded-lg sm:rounded-xl px-2.5 py-0.5 sm:py-1 text-xs font-bold min-h-[28px] sm:min-h-[30px] lg:min-h-[36px]"
                      >
                        <AlertTriangle className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                        <span>VKN Girilmemiş</span>
                      </div>
                    )}

                    {activeInvoice.taxOffice && (
                      <div className="inline-flex items-center gap-1.5 bg-slate-950 border border-slate-800 rounded-lg sm:rounded-xl px-2 py-0.5 sm:py-1 max-w-full">
                        <span className="text-[11px] sm:text-xs text-slate-400 font-semibold shrink-0">V.D.:</span>
                        <span className="text-[11px] sm:text-xs text-slate-200 font-semibold select-text truncate max-w-[120px] md:max-w-[200px]">
                          {activeInvoice.taxOffice}
                        </span>
                        <CopyActionButton
                          text={activeInvoice.taxOffice}
                          label="Kopyala"
                          shortLabel="V.D."
                          title="Vergi Dairesini Kopyala"
                          className="min-h-[28px] sm:min-h-[30px] lg:min-h-[36px] px-2 text-[11px] sm:text-xs shrink-0"
                        />
                      </div>
                    )}

                    {activeInvoice.address && (
                      <div className="inline-flex items-center gap-1.5 bg-slate-950 border border-slate-800 rounded-lg sm:rounded-xl px-2 py-0.5 sm:py-1 max-w-full">
                        <span className="text-[11px] sm:text-xs text-slate-300 select-text truncate max-w-[140px] sm:max-w-[260px] lg:max-w-[380px]">
                          {activeInvoice.address}
                        </span>
                        <CopyActionButton
                          text={activeInvoice.address}
                          label="Adresi Kopyala"
                          shortLabel="Adres"
                          title="Adresi Kopyala"
                          className="min-h-[28px] sm:min-h-[30px] lg:min-h-[36px] px-2 text-[11px] sm:text-xs shrink-0"
                        />
                      </div>
                    )}
                  </div>
                </div>

                {/* 2. ORTA BÖLÜM: 3 HİZMET KARTI (Her boyutta yan yana) */}
                <div
                  data-testid="service-cards-grid"
                  className="grid grid-cols-3 gap-1.5 sm:gap-2.5 lg:gap-3 flex-1 min-h-0"
                >
                  {/* UZMAN */}
                  <div className="bg-slate-950/90 border border-blue-500/35 rounded-xl sm:rounded-2xl p-2 sm:p-2.5 lg:p-4 flex flex-col justify-between gap-1 sm:gap-1.5 lg:gap-2.5 min-h-0 min-w-0 overflow-hidden">
                    <div className="flex items-center justify-between gap-1 shrink-0">
                      <span className="inline-flex items-center gap-1 sm:gap-1.5 text-[11px] sm:text-sm font-extrabold tracking-wider text-blue-400 uppercase truncate">
                        <span className="w-2 h-2 sm:w-2.5 sm:h-2.5 rounded-full bg-blue-500 shrink-0" />
                        <span>Uzman</span>
                      </span>
                      <span className="hidden md:inline-flex text-[10px] sm:text-[11px] text-slate-500 font-semibold whitespace-nowrap">
                        KDV Hariç
                      </span>
                    </div>
                    <div className="font-mono tabular-nums text-[clamp(0.82rem,2.3vw,2.25rem)] font-black text-white tracking-tight text-center my-auto whitespace-nowrap select-text">
                      {formatCurrency(activeShares.expertVal)}
                    </div>
                    <div className="flex flex-col lg:flex-row gap-1.5 sm:gap-2 shrink-0">
                      <CopyActionButton
                        text={activeShares.expertVal}
                        label="Tutarı Kopyala"
                        shortLabel="Tutar"
                        title="Uzman Tutarını (Sayı) Kopyala"
                        className="w-full lg:flex-1 min-h-[32px] sm:min-h-[34px] lg:min-h-[48px] px-1.5 sm:px-3 text-[11px] sm:text-xs lg:text-sm"
                      />
                      <CopyActionButton
                        valueToCopy="İŞ GÜVENLİĞİ UZMANI HİZMET BEDELİ"
                        label="Metni Kopyala"
                        shortLabel="Metin"
                        title="İş Güvenliği Uzmanı Metnini Kopyala"
                        className="w-full lg:flex-1 min-h-[32px] sm:min-h-[34px] lg:min-h-[48px] px-1.5 sm:px-3 text-[11px] sm:text-xs lg:text-sm bg-blue-600/20 hover:bg-blue-600/35 text-blue-200 border-blue-500/50"
                      />
                    </div>
                  </div>

                  {/* HEKİM */}
                  <div className="bg-slate-950/90 border border-purple-500/35 rounded-xl sm:rounded-2xl p-2 sm:p-2.5 lg:p-4 flex flex-col justify-between gap-1 sm:gap-1.5 lg:gap-2.5 min-h-0 min-w-0 overflow-hidden">
                    <div className="flex items-center justify-between gap-1 shrink-0">
                      <span className="inline-flex items-center gap-1 sm:gap-1.5 text-[11px] sm:text-sm font-extrabold tracking-wider text-purple-400 uppercase truncate">
                        <span className="w-2 h-2 sm:w-2.5 sm:h-2.5 rounded-full bg-purple-500 shrink-0" />
                        <span>Hekim</span>
                      </span>
                      <span className="hidden md:inline-flex text-[10px] sm:text-[11px] text-slate-500 font-semibold whitespace-nowrap">
                        KDV Hariç
                      </span>
                    </div>
                    <div className="font-mono tabular-nums text-[clamp(0.82rem,2.3vw,2.25rem)] font-black text-white tracking-tight text-center my-auto whitespace-nowrap select-text">
                      {formatCurrency(activeShares.doctorVal)}
                    </div>
                    <div className="flex flex-col lg:flex-row gap-1.5 sm:gap-2 shrink-0">
                      <CopyActionButton
                        text={activeShares.doctorVal}
                        label="Tutarı Kopyala"
                        shortLabel="Tutar"
                        title="Hekim Tutarını (Sayı) Kopyala"
                        className="w-full lg:flex-1 min-h-[32px] sm:min-h-[34px] lg:min-h-[48px] px-1.5 sm:px-3 text-[11px] sm:text-xs lg:text-sm"
                      />
                      <CopyActionButton
                        valueToCopy="İŞYERİ HEKİMLİĞİ HİZMET BEDELİ"
                        label="Metni Kopyala"
                        shortLabel="Metin"
                        title="İşyeri Hekimliği Metnini Kopyala"
                        className="w-full lg:flex-1 min-h-[32px] sm:min-h-[34px] lg:min-h-[48px] px-1.5 sm:px-3 text-[11px] sm:text-xs lg:text-sm bg-purple-600/20 hover:bg-purple-600/35 text-purple-200 border-purple-500/50"
                      />
                    </div>
                  </div>

                  {/* SAĞLIK */}
                  <div
                    className={`rounded-xl sm:rounded-2xl p-2 sm:p-2.5 lg:p-4 flex flex-col justify-between gap-1 sm:gap-1.5 lg:gap-2.5 border transition-all min-h-0 min-w-0 overflow-hidden ${
                      activeShares.hasHealth
                        ? 'bg-emerald-950/45 border-emerald-400/70 ring-1 sm:ring-2 ring-emerald-500/30 shadow-lg shadow-emerald-950/50'
                        : 'bg-slate-950/90 border-slate-700/80'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 shrink-0">
                      <span className="inline-flex items-center gap-1 sm:gap-1.5 text-[11px] sm:text-sm font-extrabold tracking-wider text-emerald-400 uppercase truncate">
                        <span className="w-2 h-2 sm:w-2.5 sm:h-2.5 rounded-full bg-emerald-500 shrink-0" />
                        <span>Sağlık</span>
                      </span>
                      {activeShares.hasHealth && (
                        <span className="hidden md:inline-flex text-[10px] sm:text-[11px] font-bold px-1.5 sm:px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-400/40 whitespace-nowrap">
                          TETKİK VAR
                        </span>
                      )}
                    </div>
                    <div
                      className={`font-mono tabular-nums text-[clamp(0.82rem,2.3vw,2.25rem)] font-black tracking-tight text-center my-auto whitespace-nowrap select-text ${
                        activeShares.hasHealth ? 'text-emerald-300' : 'text-slate-400'
                      }`}
                    >
                      {formatCurrency(activeShares.healthVal)}
                    </div>
                    <div className="flex flex-col lg:flex-row gap-1.5 sm:gap-2 shrink-0">
                      <CopyActionButton
                        text={activeShares.healthVal}
                        label="Tutarı Kopyala"
                        shortLabel="Tutar"
                        title="Sağlık Tutarını (Sayı) Kopyala"
                        className="w-full lg:flex-1 min-h-[32px] sm:min-h-[34px] lg:min-h-[48px] px-1.5 sm:px-3 text-[11px] sm:text-xs lg:text-sm"
                      />
                      <CopyActionButton
                        valueToCopy="SAĞLIK HİZMETİ"
                        label="Metni Kopyala"
                        shortLabel="Metin"
                        title="Sağlık Hizmeti Metnini Kopyala"
                        className="w-full lg:flex-1 min-h-[32px] sm:min-h-[34px] lg:min-h-[48px] px-1.5 sm:px-3 text-[11px] sm:text-xs lg:text-sm bg-emerald-600/20 hover:bg-emerald-600/35 text-emerald-200 border-emerald-500/50"
                      />
                    </div>
                  </div>
                </div>

                {/* 3. TOPLAM & AKILLI KOPYALAMA ŞERİDİ */}
                <div
                  data-testid="total-strip"
                  className="shrink-0 bg-slate-950/90 border border-slate-700/80 rounded-xl sm:rounded-2xl px-2.5 py-2 sm:px-4 sm:py-3 flex flex-wrap items-center justify-between gap-2"
                >
                  <div className="flex items-baseline gap-2 sm:gap-3">
                    <span className="text-[11px] sm:text-sm font-bold uppercase tracking-wider text-slate-400 whitespace-nowrap">
                      Toplam
                    </span>
                    <span className="font-mono tabular-nums text-[clamp(1.05rem,2.6vw,2.1rem)] font-black text-white tracking-tight whitespace-nowrap select-text">
                      {formatCurrency(activeInvoice.debt)}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 sm:gap-2 flex-1 sm:flex-initial justify-end">
                    <CopyActionButton
                      text={activeInvoice.debt}
                      label="Tutarı Kopyala"
                      shortLabel="Tutar"
                      title="Toplam Tutarı (Sayı) Kopyala"
                      className="flex-1 sm:flex-initial min-h-[36px] sm:min-h-[44px] px-2.5 sm:px-3.5 text-[11px] sm:text-xs lg:text-sm"
                    />
                    <CopyActionButton
                      valueToCopy={numberToTurkishText(activeInvoice.debt)}
                      label="Yazıyla Kopyala"
                      shortLabel="Yazıyla"
                      title="Yazıyla Tutarı Kopyala"
                      className="flex-1 sm:flex-initial min-h-[36px] sm:min-h-[44px] px-2.5 sm:px-3.5 text-[11px] sm:text-xs lg:text-sm"
                    />
                    <TerminalSmartCopyButton
                      inv={activeInvoice}
                      globalSettings={globalSettings}
                      className="flex-1 sm:flex-initial min-h-[36px] sm:min-h-[44px] px-2.5 sm:px-3.5 text-[11px] sm:text-xs lg:text-sm"
                    />
                  </div>
                </div>
              </div>

              {/* 4. SABİT ALT NAVİGASYON VE ONAY ÇUBUĞU */}
              <div className="shrink-0 bg-slate-900/95 border-t border-slate-800 px-2 sm:px-4 lg:px-5 py-2 sm:py-3 space-y-1.5">
                {actionError && (
                  <div className="p-2 rounded-lg bg-rose-500/15 border border-rose-500/40 text-rose-300 text-xs font-bold text-center">
                    {actionError}
                  </div>
                )}
                <div className="grid grid-cols-12 gap-1.5 sm:gap-3">
                  <button
                    type="button"
                    disabled={currentIndex === 0}
                    onClick={() => setCurrentIndex(prev => Math.max(0, prev - 1))}
                    className="col-span-3 min-h-[46px] sm:min-h-[54px] lg:min-h-[60px] rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed border border-slate-600 text-slate-100 font-bold text-xs sm:text-sm lg:text-base flex items-center justify-center gap-1 sm:gap-1.5 transition-all active:scale-[0.98]"
                  >
                    <ArrowLeft className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" />
                    <span>Önceki</span>
                  </button>

                  <button
                    type="button"
                    disabled={approving}
                    onClick={() => handleApprove(activeInvoice.id)}
                    className="col-span-6 min-h-[46px] sm:min-h-[54px] lg:min-h-[60px] rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 border border-emerald-400/60 text-white font-extrabold text-xs sm:text-base lg:text-lg flex items-center justify-center gap-1.5 sm:gap-2 shadow-lg shadow-emerald-900/40 transition-all active:scale-[0.98]"
                  >
                    <CheckCircle className="w-4 h-4 sm:w-5 sm:h-5 lg:w-6 lg:h-6 shrink-0" />
                    <span>{approving ? 'ONAYLANIYOR...' : 'KESTİM (ONAYLA)'}</span>
                  </button>

                  <button
                    type="button"
                    disabled={currentIndex >= filteredPending.length - 1}
                    onClick={() => setCurrentIndex(prev => Math.min(filteredPending.length - 1, prev + 1))}
                    className="col-span-3 min-h-[46px] sm:min-h-[54px] lg:min-h-[60px] rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed border border-slate-600 text-slate-100 font-bold text-xs sm:text-sm lg:text-base flex items-center justify-center gap-1 sm:gap-1.5 transition-all active:scale-[0.98]"
                  >
                    <span>Sonraki</span>
                    <ArrowRight className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" />
                  </button>
                </div>
              </div>
            </section>
          ) : (
            <div className="flex-1 w-full bg-slate-900 border border-slate-800 rounded-2xl flex flex-col items-center justify-center gap-3 p-6 text-center">
              <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400">
                <CheckCircle className="w-12 h-12" />
              </div>
              <h2 className="text-xl sm:text-2xl font-extrabold text-white">
                {searchQuery || filterType !== 'ALL'
                  ? 'Filtreye uygun bekleyen fatura bulunamadı.'
                  : 'Harika! Tüm faturaları kestiniz.'}
              </h2>
              {(searchQuery || filterType !== 'ALL') && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setFilterType('ALL');
                    setCurrentIndex(0);
                  }}
                  className="min-h-[46px] px-5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold text-sm"
                >
                  Filtreleri Temizle
                </button>
              )}
            </div>
          )}
        </main>
      )}

      {/* ======================================================== */}
      {/* --- TAB 2: KESTİKLERİM / ONAYLANANLAR (HISTORY) --- */}
      {/* ======================================================== */}
      {activeTab === 'HISTORY' && (
        <main className="flex-1 min-h-0 p-2 sm:p-4 overflow-hidden flex flex-col">
          <div className="flex-1 bg-slate-900 border border-slate-800 rounded-2xl overflow-auto shadow-xl">
            <table className="w-full table-fixed text-left border-collapse text-xs sm:text-sm">
              <thead className="sticky top-0 bg-slate-950 z-10 border-b border-slate-800">
                <tr className="text-[11px] uppercase tracking-wider text-slate-400 font-bold">
                  <th className="py-3 px-3">Firma Bilgisi & VKN</th>
                  <th className="py-3 px-2 text-right w-28 sm:w-36">Kesilen Tutar</th>
                  <th className="py-3 px-2 text-center w-20 hidden sm:table-cell">Tip</th>
                  <th className="py-3 px-3 text-right w-28">İşlem</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {filteredApproved.map(inv => (
                  <tr key={inv.id} className="hover:bg-slate-800/40 transition-colors">
                    <td className="py-3 px-3">
                      <div className="flex flex-col gap-0.5 min-w-0">
                        <span className="font-bold text-slate-100 truncate select-text">{inv.firmName}</span>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                          {inv.taxNumber ? (
                            <span className="font-mono text-amber-300/90">VKN: {inv.taxNumber}</span>
                          ) : (
                            <span className="text-amber-400/80">VKN Girilmemiş</span>
                          )}
                          {inv.description && (
                            <span className="text-slate-500 italic truncate max-w-[220px]">({inv.description})</span>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="py-3 px-2 text-right font-mono font-bold text-emerald-400">
                      {formatCurrency(inv.debt)}
                    </td>
                    <td className="py-3 px-2 text-center hidden sm:table-cell">
                      <InvoiceTypeBadge type={inv.invoiceType} />
                    </td>
                    <td className="py-3 px-3 text-right">
                      <button
                        type="button"
                        onClick={() => handleUnapprove(inv.id)}
                        className="inline-flex items-center justify-center gap-1 min-h-[38px] px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-bold transition-colors"
                        title="Yanlışlıkla onayladıysanız bekleyenlere geri alın"
                      >
                        <RotateCcw className="w-3.5 h-3.5 text-amber-400" />
                        <span>Geri Al</span>
                      </button>
                    </td>
                  </tr>
                ))}

                {filteredApproved.length === 0 && (
                  <tr>
                    <td colSpan={4} className="p-10 text-center text-slate-500 text-sm">
                      Henüz bu oturumda onaylanan / kesilen fatura yok.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </main>
      )}
    </div>
  );
};

export default CuttingPortal;
