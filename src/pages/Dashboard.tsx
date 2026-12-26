/* Copyright (c) 2026 Mehmet Emin Sezgin (szgn_emin) <m.e.sezgin04@gmail.com>. Lisans: PolyForm Noncommercial 1.0.0 — Kaynak kod açıktır; yazılı izin olmadan satılamaz, ticari amaçla kullanılamaz veya ücretli bir sisteme dahil edilemez. */
import React, { useEffect, useState, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { db } from '../services/db';
import { TransactionType } from '../types';
import { RefreshCw, Download, Banknote, CreditCard, Wallet, Scale, FileText, TrendingDown, AlertTriangle } from 'lucide-react';
import { ComposedChart, Bar, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from 'recharts';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';

type PeriodKey = 'month' | 'year' | 'all';

interface TetkikBucket {
  cash: number;
  pos: number;
  total: number;
  cashCount: number;
  posCount: number;
}

interface TetkikIncomeSummary {
  connected: boolean;
  thisMonth: TetkikBucket;
  thisYear: TetkikBucket;
  allTime: TetkikBucket;
  monthly: Record<string, TetkikBucket>;
}

const emptyBucket = (): TetkikBucket => ({ cash: 0, pos: 0, total: 0, cashCount: 0, posCount: 0 });

const Dashboard = () => {
  const navigate = useNavigate();
  const [period, setPeriod] = useState<PeriodKey>('month');
  const [refreshing, setRefreshing] = useState(false);

  const [tetkikIncome, setTetkikIncome] = useState<TetkikIncomeSummary>({
    connected: false,
    thisMonth: emptyBucket(),
    thisYear: emptyBucket(),
    allTime: emptyBucket(),
    monthly: {}
  });
  const tetkikIncomeRef = useRef<TetkikIncomeSummary>(tetkikIncome);

  const [metrics, setMetrics] = useState({
    month: { billed: 0, cariCollected: 0, expenses: 0 },
    year: { billed: 0, cariCollected: 0, expenses: 0 },
    all: { billed: 0, cariCollected: 0, expenses: 0 },
    openBalance: 0,
    debtorFirmCount: 0,
    openExpenseBalance: 0,
    unpaidExpenseCount: 0,
    overdueExpenseCount: 0,
    upcomingExpenseCount: 0
  });

  const [chartData, setChartData] = useState<any[]>([]);

  const fetchTetkikIncome = useCallback(async (): Promise<TetkikIncomeSummary | null> => {
    try {
      const token = localStorage.getItem('auth_token');
      const res = await fetch('/api/tetkik/income-summary', {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      if (!res.ok) return null;
      const data = await res.json();
      if (data && data.success) {
        const parsed: TetkikIncomeSummary = {
          connected: Boolean(data.connected),
          thisMonth: data.thisMonth || emptyBucket(),
          thisYear: data.thisYear || emptyBucket(),
          allTime: data.allTime || emptyBucket(),
          monthly: data.monthly || {}
        };
        tetkikIncomeRef.current = parsed;
        setTetkikIncome(parsed);
        return parsed;
      }
    } catch (_) {
      // Tetkik sunucusu kapalıysa sessizce 0 olarak devam et
    }
    return null;
  }, []);

  const loadData = useCallback((tetkikOverride?: TetkikIncomeSummary | null) => {
    const activeTetkik = tetkikOverride ?? tetkikIncomeRef.current;
    const firms = db.getFirms();
    const transactions = db.getTransactions();
    const allExpenses = db.getExpenses();
    const expenses = allExpenses.filter(e => e.entryType !== 'PAYMENT');
    const now = new Date();
    const currentMonth = now.getMonth() + 1;
    const currentYear = now.getFullYear();

    // Gider Cari Açık Borç & Vade Uyarısı (Sıfır çift sayım)
    const todayStr = now.toISOString().split('T')[0];
    const plus7Date = new Date(now);
    plus7Date.setDate(plus7Date.getDate() + 7);
    const plus7Str = plus7Date.toISOString().split('T')[0];

    const linkedPaidByInvoice = new Map<string, number>();
    let totalInvoicedExp = 0;
    let totalPaidExp = 0;
    allExpenses.forEach(e => {
      const amt = Number(e.amount) || 0;
      if (e.entryType === 'PAYMENT') {
        totalPaidExp += amt;
        if (e.linkedInvoiceId) {
          linkedPaidByInvoice.set(e.linkedInvoiceId, (linkedPaidByInvoice.get(e.linkedInvoiceId) || 0) + amt);
        }
      } else {
        totalInvoicedExp += amt;
        if (e.legacyPaid) totalPaidExp += amt;
      }
    });

    let unpaidExpenseCount = 0;
    let overdueExpenseCount = 0;
    let upcomingExpenseCount = 0;
    expenses.forEach(inv => {
      if (inv.legacyPaid) return;
      const amt = Number(inv.amount) || 0;
      const paid = linkedPaidByInvoice.get(inv.id) || 0;
      if (amt - paid > 0.01) {
        unpaidExpenseCount++;
        if (inv.dueDate) {
          if (inv.dueDate < todayStr) overdueExpenseCount++;
          else if (inv.dueDate <= plus7Str) upcomingExpenseCount++;
        }
      }
    });
    const openExpenseBalance = Math.max(0, totalInvoicedExp - totalPaidExp);

    // Sadece onaylanmış ve (çek ise) tahsil edilmiş işlemler nakit/bakiye hesabına dahil edilir
    const approved = transactions.filter(t => {
      if ((t.status || 'APPROVED') !== 'APPROVED') return false;
      if (t.type === TransactionType.CHEQUE && t.chequeStatus !== 'COLLECTED') return false;
      return true;
    });

    const sumPeriod = (list: typeof approved, expList: typeof expenses) => {
      const billed = list.reduce((sum, t) => sum + (Number(t.debt) || 0), 0);
      const cariCollected = list.reduce((sum, t) => sum + (Number(t.credit) || 0), 0);
      const exp = expList.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
      return { billed, cariCollected, expenses: exp };
    };

    const monthStats = sumPeriod(
      approved.filter(t => t.month === currentMonth && t.year === currentYear),
      expenses.filter(e => e.month === currentMonth && e.year === currentYear)
    );
    const yearStats = sumPeriod(
      approved.filter(t => t.year === currentYear),
      expenses.filter(e => e.year === currentYear)
    );
    const allStats = sumPeriod(approved, expenses);

    // Piyasadaki Gerçek Alacak: Sadece borç bakiyesi > 0 olan kayıtlı firmaların toplamı
    // (Avans/fazla ödemeli firmalar ve silinmiş yetim kayıtlar borçlu firmaların alacağını düşürmez)
    const firmMap = new Map(firms.map(f => [f.id, f]));
    const pooledBalances: Record<string, number> = {};
    approved.forEach(t => {
      const firm = firmMap.get(t.firmId);
      if (!firm) return;
      const rootId = (firm.parentFirmId && firmMap.has(firm.parentFirmId)) ? firm.parentFirmId : firm.id;
      pooledBalances[rootId] = (pooledBalances[rootId] || 0) + (Number(t.debt) || 0) - (Number(t.credit) || 0);
    });
    let realOpenBalance = 0;
    let debtorFirmCount = 0;
    Object.values(pooledBalances).forEach(bal => {
      if (bal > 0.01) {
        realOpenBalance += bal;
        debtorFirmCount++;
      }
    });

    setMetrics({
      month: monthStats,
      year: yearStats,
      all: allStats,
      openBalance: realOpenBalance,
      debtorFirmCount,
      openExpenseBalance,
      unpaidExpenseCount,
      overdueExpenseCount,
      upcomingExpenseCount
    });

    const last6Months = Array.from({ length: 6 }, (_, i) => {
      const d = new Date();
      d.setDate(1);
      d.setMonth(d.getMonth() - i);
      const y = d.getFullYear();
      const m = d.getMonth() + 1;
      return {
        month: m,
        year: y,
        ymKey: `${y}-${String(m).padStart(2, '0')}`,
        name: d.toLocaleString('tr-TR', { month: 'short' })
      };
    }).reverse();

    const data = last6Months.map(m => {
      const monthTrans = approved.filter(t => t.month === m.month && t.year === m.year);
      const monthExp = expenses.filter(e => e.month === m.month && e.year === m.year);
      const tBucket = activeTetkik.monthly[m.ymKey] || emptyBucket();

      const cariTahsilat = monthTrans.reduce((sum, t) => sum + (Number(t.credit) || 0), 0);
      const sevkGeliri = tBucket.total || 0;
      const toplamGelir = cariTahsilat + sevkGeliri;
      const gider = monthExp.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);

      return {
        name: m.name,
        Gelir: toplamGelir,
        Gider: gider,
        NetKar: toplamGelir - gider
      };
    });
    setChartData(data);
  }, []);

  useEffect(() => {
    let mounted = true;
    loadData();
    fetchTetkikIncome().then(res => {
      if (mounted && res) loadData(res);
    });
    const unsubscribe = db.subscribe(() => {
      loadData();
    });
    return () => {
      mounted = false;
      unsubscribe();
    };
  }, [fetchTetkikIncome, loadData]);

  const handleManualRefresh = async () => {
    setRefreshing(true);
    await db.initData(true);
    const tData = await fetchTetkikIncome();
    loadData(tData);
    setTimeout(() => setRefreshing(false), 400);
  };

  const formatCurrency = (val: number) =>
    new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY', maximumFractionDigits: 0 }).format(val || 0);

  // Seçili dönem değerleri
  const currentBase = metrics[period];
  const currentTetkik =
    period === 'month' ? tetkikIncome.thisMonth : period === 'year' ? tetkikIncome.thisYear : tetkikIncome.allTime;

  const totalIncome = currentBase.cariCollected + currentTetkik.total;
  const netProfit = totalIncome - currentBase.expenses;

  const periodLabel =
    period === 'month'
      ? new Date().toLocaleString('tr-TR', { month: 'long', year: 'numeric' })
      : period === 'year'
      ? `${new Date().getFullYear()} Yılı`
      : 'Tüm Zamanlar';

  const generateBoardReport = () => {
    const doc = new jsPDF();
    doc.setProperties({
      author: 'Mehmet Emin Sezgin',
      creator: 'OSGB ProFinans — © 2026 Mehmet Emin Sezgin (PolyForm Noncommercial 1.0.0)',
      subject: 'OSGB Finans ve Fatura Çıktısı'
    });
    const pageWidth = doc.internal.pageSize.width;
    let yPos = 20;

    const cFormat = (val: number) =>
      new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY', maximumFractionDigits: 0 })
        .format(val || 0)
        .replace('₺', 'TL');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(18);
    doc.setTextColor(30, 58, 138);
    doc.text('FINANSAL OZET RAPORU', pageWidth / 2, yPos, { align: 'center' });

    yPos += 8;
    doc.setFontSize(10);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(100, 100, 100);
    doc.text(`Rapor Tarihi: ${new Date().toLocaleDateString('tr-TR')}`, pageWidth / 2, yPos, { align: 'center' });
    yPos += 14;

    const buildRow = (label: string, m: { billed: number; cariCollected: number; expenses: number }, t: TetkikBucket) => {
      const inc = m.cariCollected + t.total;
      return [
        label,
        cFormat(m.billed),
        cFormat(m.cariCollected),
        cFormat(t.cash),
        cFormat(t.pos),
        cFormat(inc),
        cFormat(m.expenses),
        cFormat(inc - m.expenses)
      ];
    };

    autoTable(doc, {
      startY: yPos,
      theme: 'grid',
      headStyles: { fillColor: [30, 58, 138], textColor: 255, fontStyle: 'bold', fontSize: 8 },
      bodyStyles: { fontSize: 8 },
      head: [['Donem', 'Kesilen Fatura', 'Cari Tahsilat', 'Sevk Nakit', 'Sevk POS', 'Toplam Gelir', 'Gider', 'Net Kar']],
      body: [
        buildRow('Bu Ay', metrics.month, tetkikIncome.thisMonth),
        buildRow('Bu Yil', metrics.year, tetkikIncome.thisYear),
        buildRow('Tum Zamanlar', metrics.all, tetkikIncome.allTime)
      ]
    });

    yPos = (doc as any).lastAutoTable.finalY + 12;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(0, 0, 0);
    doc.text(`Piyasadaki Toplam Acik Alacak: ${cFormat(metrics.openBalance)}`, 14, yPos);
    yPos += 7;
    doc.text(`Odenecek Gider Bakiyesi: ${cFormat(metrics.openExpenseBalance)} (${metrics.unpaidExpenseCount} acik fatura)`, 14, yPos);

    doc.save(`Finansal_Ozet_${new Date().toISOString().split('T')[0]}.pdf`);
  };

  return (
    <div className="space-y-6 pb-16">
      {/* ÜST BAŞLIK & DÖNEM SEÇİCİ */}
      <header className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 border-b border-slate-800 pb-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-100">Finansal Özet</h2>
          <p className="text-xs text-slate-400 mt-1">{periodLabel} • Cari ve Sevk (Nakit/POS) toplamları</p>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
          <div className="flex bg-slate-900 border border-slate-700 rounded-lg p-1">
            {([
              { key: 'month', label: 'Bu Ay' },
              { key: 'year', label: 'Bu Yıl' },
              { key: 'all', label: 'Tümü' }
            ] as { key: PeriodKey; label: string }[]).map(tab => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setPeriod(tab.key)}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                  period === tab.key
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={generateBoardReport}
            className="flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 px-3 py-2 rounded-lg border border-slate-700 text-xs font-medium transition-colors"
          >
            <Download className="w-4 h-4" />
            <span>PDF</span>
          </button>

          <button
            type="button"
            onClick={handleManualRefresh}
            disabled={refreshing}
            className="flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 px-3 py-2 rounded-lg border border-slate-700 text-xs font-medium transition-colors"
            title="Verileri yenile"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Yenile</span>
          </button>
        </div>
      </header>

      {/* 4 ANA SADE KART */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* TOPLAM GELİR */}
        <div className="bg-slate-800/80 border border-slate-700 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-400 mb-2">
            <span>TOPLAM GELİR</span>
            <Wallet className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="text-2xl font-bold text-emerald-400">{formatCurrency(totalIncome)}</div>
          <div className="mt-2 pt-2 border-t border-slate-700/60 text-[11px] text-slate-400 flex flex-wrap gap-x-2 gap-y-0.5">
            <span>Cari: <b className="text-slate-200">{formatCurrency(currentBase.cariCollected)}</b></span>
            <span>•</span>
            <span>Sevk: <b className="text-emerald-300">{formatCurrency(currentTetkik.total)}</b></span>
          </div>
        </div>

        {/* KESİLEN FATURA */}
        <div className="bg-slate-800/80 border border-slate-700 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-400 mb-2">
            <span>KESİLEN FATURA</span>
            <FileText className="w-4 h-4 text-blue-400" />
          </div>
          <div className="text-2xl font-bold text-blue-400">{formatCurrency(currentBase.billed)}</div>
          <div className="mt-2 pt-2 border-t border-slate-700/60 text-[11px] text-slate-400">
            {periodLabel} fatura toplamı
          </div>
        </div>

        {/* TOPLAM GİDER */}
        <div className="bg-slate-800/80 border border-slate-700 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-400 mb-2">
            <span>TOPLAM GİDER</span>
            <TrendingDown className="w-4 h-4 text-rose-400" />
          </div>
          <div className="text-2xl font-bold text-rose-400">{formatCurrency(currentBase.expenses)}</div>
          <div className="mt-2 pt-2 border-t border-slate-700/60 text-[11px] text-slate-400">
            {periodLabel} şirket giderleri
          </div>
        </div>

        {/* NET KÂR */}
        <div className="bg-slate-800/80 border border-slate-700 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-400 mb-2">
            <span>NET KÂR</span>
            <Banknote className={`w-4 h-4 ${netProfit >= 0 ? 'text-emerald-400' : 'text-rose-400'}`} />
          </div>
          <div className={`text-2xl font-bold ${netProfit >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
            {formatCurrency(netProfit)}
          </div>
          <div className="mt-2 pt-2 border-t border-slate-700/60 text-[11px] text-slate-400">
            Toplam Gelir − Toplam Gider
          </div>
        </div>
      </div>

      {/* SEVK NAKİT / POS KIRILIMI, PİYASA ALACAĞI & ÖDENECEK GİDER */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="md:col-span-2 lg:col-span-2 bg-slate-800/80 border border-slate-700 rounded-xl p-5">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-bold text-slate-200">Sevk Gelirleri (Nakit & POS) — {periodLabel}</h3>
            {!tetkikIncome.connected && (
              <span className="text-[11px] text-amber-400">Sevk sistemi bağlı değil</span>
            )}
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div className="bg-slate-900/70 border border-slate-700/70 rounded-lg p-3">
              <div className="flex items-center gap-1.5 text-xs text-slate-400 mb-1">
                <Banknote className="w-3.5 h-3.5 text-emerald-400" />
                <span>Sevk Nakit</span>
              </div>
              <div className="text-lg font-bold text-slate-100">{formatCurrency(currentTetkik.cash)}</div>
              <div className="text-[11px] text-slate-500">{currentTetkik.cashCount} işlem</div>
            </div>

            <div className="bg-slate-900/70 border border-slate-700/70 rounded-lg p-3">
              <div className="flex items-center gap-1.5 text-xs text-slate-400 mb-1">
                <CreditCard className="w-3.5 h-3.5 text-sky-400" />
                <span>Sevk POS</span>
              </div>
              <div className="text-lg font-bold text-slate-100">{formatCurrency(currentTetkik.pos)}</div>
              <div className="text-[11px] text-slate-500">{currentTetkik.posCount} işlem</div>
            </div>

            <div className="bg-slate-900/70 border border-slate-700/70 rounded-lg p-3">
              <div className="text-xs text-slate-400 mb-1">Sevk Toplam</div>
              <div className="text-lg font-bold text-emerald-400">{formatCurrency(currentTetkik.total)}</div>
              <div className="text-[11px] text-slate-500">{currentTetkik.cashCount + currentTetkik.posCount} işlem</div>
            </div>
          </div>
        </div>

        <div className="bg-slate-800/80 border border-slate-700 rounded-xl p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between text-xs font-semibold text-slate-400 mb-2">
              <span>PİYASADAKİ ALACAK</span>
              <Scale className="w-4 h-4 text-amber-400" />
            </div>
            <div className="text-2xl font-bold text-amber-400">{formatCurrency(metrics.openBalance)}</div>
          </div>
          <div className="mt-3 pt-2 border-t border-slate-700/60 text-[11px] text-slate-400 flex justify-between">
            <span>{metrics.debtorFirmCount} borçlu firma</span>
            <span>Tahsil: {formatCurrency(metrics.all.cariCollected)}</span>
          </div>
        </div>

        <button
          type="button"
          onClick={() => navigate('/expenses')}
          className="text-left bg-slate-800/80 hover:bg-slate-800 border border-slate-700 hover:border-rose-500/50 rounded-xl p-5 flex flex-col justify-between transition-colors cursor-pointer"
        >
          <div>
            <div className="flex items-center justify-between text-xs font-semibold text-slate-400 mb-2">
              <span>ÖDENECEK GİDER</span>
              <AlertTriangle className={`w-4 h-4 ${metrics.overdueExpenseCount > 0 ? 'text-rose-400' : metrics.upcomingExpenseCount > 0 ? 'text-amber-400' : 'text-emerald-400'}`} />
            </div>
            <div className={`text-2xl font-bold ${metrics.openExpenseBalance > 0.01 ? 'text-rose-400' : 'text-emerald-400'}`}>
              {formatCurrency(metrics.openExpenseBalance)}
            </div>
          </div>
          <div className="mt-3 pt-2 border-t border-slate-700/60 text-[11px] text-slate-400 flex items-center justify-between gap-2">
            <span>{metrics.unpaidExpenseCount} açık fatura</span>
            {metrics.overdueExpenseCount > 0 ? (
              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 border border-rose-500/30 whitespace-nowrap">
                {metrics.overdueExpenseCount} vadesi geçti
              </span>
            ) : metrics.upcomingExpenseCount > 0 ? (
              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30 whitespace-nowrap">
                {metrics.upcomingExpenseCount} vade yakın
              </span>
            ) : (
              <span className="text-emerald-400 font-semibold">Güncel</span>
            )}
          </div>
        </button>
      </div>

      {/* SON 6 AY GRAFİĞİ */}
      <div className="bg-slate-800/80 border border-slate-700 rounded-xl p-5">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-sm font-bold text-slate-200">Son 6 Ay Gelir & Gider</h3>
          <span className="text-[11px] text-slate-400">Gelir = Cari Tahsilat + Sevk Nakit/POS</span>
        </div>
        <div className="w-full h-64">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={chartData} margin={{ top: 5, right: 10, left: -15, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#334155" vertical={false} />
              <XAxis dataKey="name" stroke="#94a3b8" tick={{ fontSize: 12 }} />
              <YAxis stroke="#94a3b8" tick={{ fontSize: 12 }} tickFormatter={(val) => `${Math.round(val / 1000)}k`} />
              <Tooltip
                cursor={{ fill: '#1e293b' }}
                contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', color: '#f8fafc', borderRadius: '8px', fontSize: '12px' }}
                formatter={(value: number) => formatCurrency(value)}
              />
              <Legend wrapperStyle={{ paddingTop: '12px', fontSize: '12px' }} />
              <Bar dataKey="Gelir" name="Toplam Gelir" fill="#10b981" radius={[4, 4, 0, 0]} maxBarSize={36} />
              <Bar dataKey="Gider" name="Gider" fill="#f43f5e" radius={[4, 4, 0, 0]} maxBarSize={36} />
              <Line type="monotone" dataKey="NetKar" name="Net Kâr" stroke="#3b82f6" strokeWidth={2.5} dot={{ r: 3 }} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
};

export default Dashboard;
