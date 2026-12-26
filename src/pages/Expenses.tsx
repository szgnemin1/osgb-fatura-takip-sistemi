/* Copyright (c) 2026 Mehmet Emin Sezgin (szgn_emin) <m.e.sezgin04@gmail.com>. Lisans: PolyForm Noncommercial 1.0.0 — Kaynak kod açıktır; yazılı izin olmadan satılamaz, ticari amaçla kullanılamaz veya ücretli bir sisteme dahil edilemez. */
import React, { useEffect, useMemo, useState } from 'react';
import { db } from '../services/db';
import { ExpenseCategory, Expense, Transaction, ExpensePaymentStatus, TransactionType } from '../types';
import {
  Wallet, Plus, Trash2, PieChart as PieIcon, CalendarDays, TrendingUp,
  ChevronLeft, ChevronRight, X, Scale, BarChart3, Search, Edit2,
  FileText, Banknote, Building2, CheckCircle2, Clock, AlertCircle,
  Phone, CreditCard, Hash, Filter
} from 'lucide-react';
import {
  PieChart, Pie, Cell, Tooltip, ResponsiveContainer,
  XAxis, YAxis, CartesianGrid, Legend, AreaChart, Area
} from 'recharts';

const COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', '#6366f1', '#14b8a6', '#06b6d4', '#f97316'];
const PAYMENT_METHODS = ['Havale / EFT', 'Nakit', 'Kredi Kartı', 'Otomatik Ödeme', 'Çek'];

const todayISO = () => new Date().toISOString().split('T')[0];

const isPaymentEntry = (e: Expense) => e.entryType === 'PAYMENT';
const isInvoiceEntry = (e: Expense) => e.entryType !== 'PAYMENT';

const formatCurrency = (val: number) =>
  new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY', maximumFractionDigits: 2 }).format(val || 0);

const formatCurrencyShort = (val: number) =>
  new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY', maximumFractionDigits: 0 }).format(val || 0);

const formatDateTR = (iso?: string) => {
  if (!iso) return '';
  const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[3]}.${m[2]}.${m[1]}`;
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('tr-TR');
};

const parseYearMonth = (iso: string): { year: number; month: number } | null => {
  const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) {
    const year = Number(m[1]);
    const month = Number(m[2]);
    if (year >= 2000 && year <= 2040 && month >= 1 && month <= 12) {
      return { year, month };
    }
    return null;
  }
  const d = new Date(iso);
  if (isNaN(d.getTime()) || d.getFullYear() < 2000 || d.getFullYear() > 2040) return null;
  return { year: d.getFullYear(), month: d.getMonth() + 1 };
};

interface DerivedInvoiceInfo {
  paidAmount: number;
  remainingAmount: number;
  status: ExpensePaymentStatus;
  effectivePaymentDate: string;
}

interface LedgerRow {
  expense: Expense;
  sortDate: string;
  invoiceDate: string;
  paymentDate: string;
  isPayment: boolean;
  debt: number;
  paid: number;
  runningBalance: number;
  derivedStatus?: ExpensePaymentStatus;
  paidForInvoice?: number;
  remainingForInvoice?: number;
  linkedInvoiceNo?: string;
  linkedInvoiceDesc?: string;
  categoryName: string;
}

const Expenses = () => {
  const [categories, setCategories] = useState<ExpenseCategory[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);

  const [activeTab, setActiveTab] = useState<'CARI' | 'MATRIX' | 'REPORT'>('CARI');
  const [selectedYear, setSelectedYear] = useState(new Date().getFullYear());

  // Cari Takip State
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('ALL');
  const [cariSearch, setCariSearch] = useState('');
  const [cariFilter, setCariFilter] = useState<'ALL' | 'DEBTOR'>('ALL');
  const [newCatName, setNewCatName] = useState('');

  // Ekstre filtreleri
  const [ledgerTypeFilter, setLedgerTypeFilter] = useState<'ALL' | 'INVOICE' | 'PAYMENT' | 'UNPAID'>('ALL');
  const [ledgerYearFilter, setLedgerYearFilter] = useState<string>('ALL');
  const [ledgerSearch, setLedgerSearch] = useState('');
  const [visibleLimit, setVisibleLimit] = useState<number>(60);

  useEffect(() => {
    setVisibleLimit(60);
  }, [selectedCategoryId, ledgerTypeFilter, ledgerYearFilter, ledgerSearch]);

  // Modals
  const [showInvoiceModal, setShowInvoiceModal] = useState(false);
  const [editingInvoice, setEditingInvoice] = useState<Expense | null>(null);
  const [invoiceForm, setInvoiceForm] = useState({
    categoryId: '',
    invoiceDate: todayISO(),
    dueDate: '',
    invoiceNo: '',
    amount: '',
    description: '',
    paidNow: false,
    paymentDate: todayISO(),
    paymentMethod: 'Havale / EFT',
  });

  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [editingPayment, setEditingPayment] = useState<Expense | null>(null);
  const [paymentForm, setPaymentForm] = useState({
    categoryId: '',
    paymentDate: todayISO(),
    amount: '',
    paymentMethod: 'Havale / EFT',
    linkedInvoiceId: '',
    description: '',
  });

  const [showEditCariModal, setShowEditCariModal] = useState(false);
  const [cariEditForm, setCariEditForm] = useState<ExpenseCategory>({
    id: '',
    name: '',
    taxNumber: '',
    phone: '',
    iban: '',
    notes: '',
  });

  const loadData = () => {
    setCategories(db.getExpenseCategories());
    setExpenses(db.getExpenses());
    setTransactions(db.getTransactions());
  };

  useEffect(() => {
    loadData();
    const unsubscribe = db.subscribe(() => loadData());
    return () => unsubscribe();
  }, []);

  // --- HESAPLAMA MOTORU (SIFIR ÇİFT SAYIM) ---
  const accounting = useMemo(() => {
    const categoryMap = new Map<string, ExpenseCategory>();
    categories.forEach(c => categoryMap.set(c.id, c));

    const invoiceMap = new Map<string, Expense>();
    const paymentsByInvoice = new Map<string, Expense[]>();

    expenses.forEach(e => {
      if (isPaymentEntry(e)) {
        if (e.linkedInvoiceId) {
          const list = paymentsByInvoice.get(e.linkedInvoiceId) || [];
          list.push(e);
          paymentsByInvoice.set(e.linkedInvoiceId, list);
        }
      } else {
        invoiceMap.set(e.id, e);
      }
    });

    const invoiceInfoMap = new Map<string, DerivedInvoiceInfo>();
    const categoryStats = new Map<string, {
      totalInvoiced: number;
      totalPaid: number;
      balance: number;
      invoiceCount: number;
      paymentCount: number;
      unpaidCount: number;
    }>();

    categories.forEach(c => {
      categoryStats.set(c.id, {
        totalInvoiced: 0,
        totalPaid: 0,
        balance: 0,
        invoiceCount: 0,
        paymentCount: 0,
        unpaidCount: 0,
      });
    });

    const ensureStat = (catId: string) => {
      let st = categoryStats.get(catId);
      if (!st) {
        st = { totalInvoiced: 0, totalPaid: 0, balance: 0, invoiceCount: 0, paymentCount: 0, unpaidCount: 0 };
        categoryStats.set(catId, st);
      }
      return st;
    };

    let globalInvoiced = 0;
    let globalPaid = 0;
    let globalUnpaidInvoiceCount = 0;

    expenses.forEach(e => {
      const amt = Number(e.amount) || 0;
      const st = ensureStat(e.categoryId);

      if (isPaymentEntry(e)) {
        st.totalPaid += amt;
        st.paymentCount += 1;
        globalPaid += amt;
      } else {
        st.totalInvoiced += amt;
        st.invoiceCount += 1;
        globalInvoiced += amt;

        const linked = paymentsByInvoice.get(e.id) || [];
        const paidAmount = e.legacyPaid
          ? amt
          : linked.reduce((s, p) => s + (Number(p.amount) || 0), 0);
        const remainingAmount = Math.max(0, amt - paidAmount);
        const status: ExpensePaymentStatus =
          remainingAmount <= 0.01 ? 'PAID' : (paidAmount > 0.01 ? 'PARTIAL' : 'UNPAID');
        const effectivePaymentDate = e.legacyPaid
          ? (e.paymentDate || e.date)
          : (linked.map(p => p.paymentDate || p.date).filter(Boolean).sort().pop() || '');

        if (e.legacyPaid) {
          st.totalPaid += amt;
          globalPaid += amt;
        }
        if (status !== 'PAID') {
          st.unpaidCount += 1;
          globalUnpaidInvoiceCount += 1;
        }

        invoiceInfoMap.set(e.id, {
          paidAmount,
          remainingAmount,
          status,
          effectivePaymentDate,
        });
      }
    });

    let debtorCategoryCount = 0;
    categoryStats.forEach(st => {
      st.balance = st.totalInvoiced - st.totalPaid;
      if (st.balance > 0.01) debtorCategoryCount += 1;
    });

    return {
      categoryMap,
      invoiceMap,
      paymentsByInvoice,
      invoiceInfoMap,
      categoryStats,
      globalInvoiced,
      globalPaid,
      globalBalance: globalInvoiced - globalPaid,
      globalUnpaidInvoiceCount,
      debtorCategoryCount,
    };
  }, [categories, expenses]);

  // Matrix ve Analiz sadece fatura/tahakkuk satırlarını sayar (ödeme satırları çift sayılmaz)
  const invoiceExpenses = useMemo(() => expenses.filter(isInvoiceEntry), [expenses]);

  const availableYears = useMemo(() => {
    const yrs = new Set<number>();
    yrs.add(new Date().getFullYear());
    expenses.forEach(e => {
      if (e.year) yrs.add(Number(e.year));
    });
    return Array.from(yrs).sort((a, b) => b - a);
  }, [expenses]);

  // Sol panel filtrelenmiş Gider Carileri
  const filteredCategories = useMemo(() => {
    const q = cariSearch.trim().toLocaleLowerCase('tr-TR');
    return categories
      .filter(cat => {
        const st = accounting.categoryStats.get(cat.id);
        if (cariFilter === 'DEBTOR' && (!st || st.balance <= 0.01)) return false;
        if (!q) return true;
        return (
          cat.name.toLocaleLowerCase('tr-TR').includes(q) ||
          (cat.taxNumber || '').toLocaleLowerCase('tr-TR').includes(q)
        );
      })
      .sort((a, b) => {
        const balA = accounting.categoryStats.get(a.id)?.balance || 0;
        const balB = accounting.categoryStats.get(b.id)?.balance || 0;
        if (Math.abs(balB - balA) > 0.01) return balB - balA;
        return a.name.localeCompare(b.name, 'tr-TR');
      });
  }, [categories, cariSearch, cariFilter, accounting.categoryStats]);

  const selectedCategory = selectedCategoryId === 'ALL'
    ? null
    : accounting.categoryMap.get(selectedCategoryId) || null;

  const selectedStats = useMemo(() => {
    if (selectedCategoryId === 'ALL') {
      return {
        totalInvoiced: accounting.globalInvoiced,
        totalPaid: accounting.globalPaid,
        balance: accounting.globalBalance,
        invoiceCount: invoiceExpenses.length,
        paymentCount: expenses.length - invoiceExpenses.length,
        unpaidCount: accounting.globalUnpaidInvoiceCount,
      };
    }
    return accounting.categoryStats.get(selectedCategoryId) || {
      totalInvoiced: 0,
      totalPaid: 0,
      balance: 0,
      invoiceCount: 0,
      paymentCount: 0,
      unpaidCount: 0,
    };
  }, [selectedCategoryId, accounting, invoiceExpenses.length, expenses.length]);

    const allScopedRows = useMemo(() => {
    const scoped = selectedCategoryId === 'ALL'
      ? expenses
      : expenses.filter(e => e.categoryId === selectedCategoryId);

    const chronological = [...scoped].sort((a, b) => {
      const dateA = (isPaymentEntry(a) ? (a.paymentDate || a.date) : (a.invoiceDate || a.date)) || '';
      const dateB = (isPaymentEntry(b) ? (b.paymentDate || b.date) : (b.invoiceDate || b.date)) || '';
      if (dateA !== dateB) return dateA.localeCompare(dateB);
      // Aynı günde önce gelen fatura, sonra ödeme
      if (isPaymentEntry(a) !== isPaymentEntry(b)) return isPaymentEntry(a) ? 1 : -1;
      return a.id.localeCompare(b.id);
    });

    let runningBalance = 0;
    const rows: LedgerRow[] = chronological.map(exp => {
      const amt = Number(exp.amount) || 0;
      const payment = isPaymentEntry(exp);
      const catName = accounting.categoryMap.get(exp.categoryId)?.name || 'Bilinmeyen Cari';

      if (payment) {
        runningBalance -= amt;
        const linkedInv = exp.linkedInvoiceId ? accounting.invoiceMap.get(exp.linkedInvoiceId) : undefined;
        return {
          expense: exp,
          sortDate: exp.paymentDate || exp.date || '',
          invoiceDate: linkedInv ? (linkedInv.invoiceDate || linkedInv.date || '') : '',
          paymentDate: exp.paymentDate || exp.date || '',
          isPayment: true,
          debt: 0,
          paid: amt,
          runningBalance,
          linkedInvoiceNo: linkedInv?.invoiceNo,
          linkedInvoiceDesc: linkedInv?.description,
          categoryName: catName,
        };
      }

      const info = accounting.invoiceInfoMap.get(exp.id) || {
        paidAmount: 0,
        remainingAmount: amt,
        status: 'UNPAID' as ExpensePaymentStatus,
        effectivePaymentDate: '',
      };

      // Eski (tek satırda ödenmiş) kayıtlarda fatura gelmiş ve aynı gün ödenmiş sayılır -> net bakiye etkisi 0
      runningBalance += exp.legacyPaid ? 0 : amt;

      return {
        expense: exp,
        sortDate: exp.invoiceDate || exp.date || '',
        invoiceDate: exp.invoiceDate || exp.date || '',
        paymentDate: info.effectivePaymentDate,
        isPayment: false,
        debt: amt,
        paid: exp.legacyPaid ? amt : 0,
        runningBalance,
        derivedStatus: info.status,
        paidForInvoice: info.paidAmount,
        remainingForInvoice: info.remainingAmount,
        categoryName: catName,
      };
    });

    return rows.reverse();
  }, [expenses, selectedCategoryId, accounting]);

  const baseFilteredRows = useMemo(() => {
    const q = ledgerSearch.trim().toLocaleLowerCase('tr-TR');
    return allScopedRows.filter(r => {
      if (ledgerYearFilter !== 'ALL' && String(r.expense.year) !== ledgerYearFilter) return false;
      if (!q) return true;
      return (
        r.categoryName.toLocaleLowerCase('tr-TR').includes(q) ||
        (r.expense.invoiceNo || '').toLocaleLowerCase('tr-TR').includes(q) ||
        (r.expense.description || '').toLocaleLowerCase('tr-TR').includes(q) ||
        (r.expense.paymentMethod || '').toLocaleLowerCase('tr-TR').includes(q) ||
        (r.linkedInvoiceNo || '').toLocaleLowerCase('tr-TR').includes(q)
      );
    });
  }, [allScopedRows, ledgerYearFilter, ledgerSearch]);

  const ledgerCounts = useMemo(() => {
    let invoice = 0;
    let payment = 0;
    let unpaid = 0;
    for (const r of baseFilteredRows) {
      if (r.isPayment) {
        payment++;
      } else {
        invoice++;
        if (r.derivedStatus !== 'PAID') unpaid++;
      }
    }
    return { all: baseFilteredRows.length, invoice, payment, unpaid };
  }, [baseFilteredRows]);

  const ledgerRows = useMemo(() => {
    if (ledgerTypeFilter === 'ALL') return baseFilteredRows;
    return baseFilteredRows.filter(r => {
      if (ledgerTypeFilter === 'INVOICE') return !r.isPayment;
      if (ledgerTypeFilter === 'PAYMENT') return r.isPayment;
      if (ledgerTypeFilter === 'UNPAID') return !r.isPayment && r.derivedStatus !== 'PAID';
      return true;
    });
  }, [baseFilteredRows, ledgerTypeFilter]);

  const displayedLedgerRows = useMemo(
    () => ledgerRows.slice(0, visibleLimit),
    [ledgerRows, visibleLimit]
  );

  const filteredTotals = useMemo(() => {
    let totalDebt = 0;
    let totalPaid = 0;
    for (const r of ledgerRows) {
      totalDebt += r.debt;
      totalPaid += r.paid;
    }
    return { totalDebt, totalPaid, netDiff: totalDebt - totalPaid };
  }, [ledgerRows]);

  // Ödeme modalında seçili carinin ödenmemiş / kısmi faturaları
  const unpaidInvoicesForPaymentModal = useMemo(() => {
    if (!paymentForm.categoryId) return [];
    return expenses
      .filter(e => isInvoiceEntry(e) && e.categoryId === paymentForm.categoryId)
      .filter(inv => {
        const info = accounting.invoiceInfoMap.get(inv.id);
        if (!info) return false;
        if (editingPayment?.linkedInvoiceId === inv.id) return true;
        return info.status !== 'PAID';
      })
      .sort((a, b) => (a.invoiceDate || a.date).localeCompare(b.invoiceDate || b.date));
  }, [expenses, paymentForm.categoryId, accounting.invoiceInfoMap, editingPayment]);

  // --- CARİ İŞLEMLERİ ---
  const handleAddCategory = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newCatName.trim();
    if (!trimmed) {
      alert('Lütfen bir gider carisi / tedarikçi adı giriniz.');
      return;
    }
    const created = db.addExpenseCategory(trimmed);
    setNewCatName('');
    setSelectedCategoryId(created.id);
  };

  const openEditCariModal = (cat: ExpenseCategory) => {
    setCariEditForm({
      id: cat.id,
      name: cat.name,
      taxNumber: cat.taxNumber || '',
      phone: cat.phone || '',
      iban: cat.iban || '',
      notes: cat.notes || '',
    });
    setShowEditCariModal(true);
  };

  const handleSaveCari = (e: React.FormEvent) => {
    e.preventDefault();
    if (!cariEditForm.name.trim()) {
      alert('Cari adı boş bırakılamaz.');
      return;
    }
    db.updateExpenseCategory({
      ...cariEditForm,
      name: cariEditForm.name.trim(),
      taxNumber: cariEditForm.taxNumber?.trim() || undefined,
      phone: cariEditForm.phone?.trim() || undefined,
      iban: cariEditForm.iban?.trim() || undefined,
      notes: cariEditForm.notes?.trim() || undefined,
    });
    setShowEditCariModal(false);
  };

  const handleDeleteCategory = (id: string) => {
    const name = accounting.categoryMap.get(id)?.name || 'Bu cari';
    if (window.confirm(`"${name}" gider carisini ve ilişkili tüm fatura/ödeme geçmişini silmek istediğinize emin misiniz?`)) {
      db.deleteExpenseCategory(id);
      if (selectedCategoryId === id) setSelectedCategoryId('ALL');
    }
  };

  // --- FATURA MODALI İŞLEMLERİ ---
  const openNewInvoiceModal = (defaultCatId?: string) => {
    setEditingInvoice(null);
    setInvoiceForm({
      categoryId: defaultCatId || (selectedCategoryId !== 'ALL' ? selectedCategoryId : ''),
      invoiceDate: todayISO(),
      dueDate: '',
      invoiceNo: '',
      amount: '',
      description: '',
      paidNow: false,
      paymentDate: todayISO(),
      paymentMethod: 'Havale / EFT',
    });
    setShowInvoiceModal(true);
  };

  const openEditInvoiceModal = (inv: Expense) => {
    const info = accounting.invoiceInfoMap.get(inv.id);
    setEditingInvoice(inv);
    setInvoiceForm({
      categoryId: inv.categoryId,
      invoiceDate: inv.invoiceDate || inv.date || todayISO(),
      dueDate: inv.dueDate || '',
      invoiceNo: inv.invoiceNo || '',
      amount: String(inv.amount),
      description: inv.description || '',
      paidNow: Boolean(inv.legacyPaid || info?.status === 'PAID'),
      paymentDate: info?.effectivePaymentDate || inv.paymentDate || inv.date || todayISO(),
      paymentMethod: inv.paymentMethod || 'Havale / EFT',
    });
    setShowInvoiceModal(true);
  };

  const handleSaveInvoice = (e: React.FormEvent) => {
    e.preventDefault();
    if (!invoiceForm.categoryId) {
      alert('Lütfen bir gider carisi seçiniz.');
      return;
    }
    const numAmt = Number(invoiceForm.amount);
    if (!Number.isFinite(numAmt) || numAmt <= 0 || numAmt > 100000000) {
      alert("Lütfen 0'dan büyük geçerli bir fatura tutarı giriniz.");
      return;
    }
    const ym = parseYearMonth(invoiceForm.invoiceDate);
    if (!ym) {
      alert('Lütfen 2000–2040 arasında geçerli bir fatura geliş tarihi giriniz.');
      return;
    }
    if (invoiceForm.paidNow && !parseYearMonth(invoiceForm.paymentDate)) {
      alert('Lütfen 2000–2040 arasında geçerli bir ödeme tarihi giriniz.');
      return;
    }

    if (editingInvoice) {
      const wasLegacyPaid = Boolean(editingInvoice.legacyPaid);
      const prevInfo = accounting.invoiceInfoMap.get(editingInvoice.id);
      const hasLinkedPayments = (accounting.paymentsByInvoice.get(editingInvoice.id) || []).length > 0;

      // Eğer eski (tek satır ödenmiş) kayıtsa ve kullanıcı "Ödemesi yapıldı" işaretini kaldırdıysa borcu yeniden aç
      if (wasLegacyPaid && !invoiceForm.paidNow) {
        db.updateExpense({
          ...editingInvoice,
          categoryId: invoiceForm.categoryId,
          date: invoiceForm.invoiceDate,
          invoiceDate: invoiceForm.invoiceDate,
          dueDate: invoiceForm.dueDate || undefined,
          invoiceNo: invoiceForm.invoiceNo.trim() || undefined,
          amount: numAmt,
          description: invoiceForm.description.trim(),
          month: ym.month,
          year: ym.year,
          entryType: 'INVOICE',
          legacyPaid: false,
          paymentDate: '',
          status: 'UNPAID',
        });
      } else if (wasLegacyPaid && invoiceForm.paidNow) {
        db.updateExpense({
          ...editingInvoice,
          categoryId: invoiceForm.categoryId,
          date: invoiceForm.invoiceDate,
          invoiceDate: invoiceForm.invoiceDate,
          dueDate: invoiceForm.dueDate || undefined,
          invoiceNo: invoiceForm.invoiceNo.trim() || undefined,
          amount: numAmt,
          description: invoiceForm.description.trim(),
          month: ym.month,
          year: ym.year,
          entryType: 'INVOICE',
          legacyPaid: true,
          paymentDate: invoiceForm.paymentDate || invoiceForm.invoiceDate,
          paymentMethod: invoiceForm.paymentMethod || undefined,
          status: 'PAID',
        });
      } else {
        db.updateExpense({
          ...editingInvoice,
          categoryId: invoiceForm.categoryId,
          date: invoiceForm.invoiceDate,
          invoiceDate: invoiceForm.invoiceDate,
          dueDate: invoiceForm.dueDate || undefined,
          invoiceNo: invoiceForm.invoiceNo.trim() || undefined,
          amount: numAmt,
          description: invoiceForm.description.trim(),
          month: ym.month,
          year: ym.year,
          entryType: 'INVOICE',
          legacyPaid: false,
        });
        // Normal faturada kullanıcı ödeme kutusunu sonradan işaretlediyse kalan tutar kadar ödeme kaydı aç
        if (invoiceForm.paidNow && (!hasLinkedPayments || (prevInfo && prevInfo.remainingAmount > 0.01))) {
          const payAmt = hasLinkedPayments
            ? Math.max(0, numAmt - (prevInfo?.paidAmount || 0))
            : numAmt;
          if (payAmt > 0.01) {
            const payYM = parseYearMonth(invoiceForm.paymentDate)!;
            db.addExpense({
              categoryId: invoiceForm.categoryId,
              entryType: 'PAYMENT',
              linkedInvoiceId: editingInvoice.id,
              date: invoiceForm.paymentDate,
              paymentDate: invoiceForm.paymentDate,
              invoiceDate: invoiceForm.invoiceDate,
              amount: payAmt,
              paymentMethod: invoiceForm.paymentMethod,
              description: invoiceForm.invoiceNo.trim()
                ? `${invoiceForm.invoiceNo.trim()} faturası ödemesi`
                : (invoiceForm.description.trim() ? `${invoiceForm.description.trim()} ödemesi` : 'Fatura ödemesi'),
              month: payYM.month,
              year: payYM.year,
              status: 'PAID',
            });
          }
        }
      }
    } else {
      const created = db.addExpense({
        categoryId: invoiceForm.categoryId,
        entryType: 'INVOICE',
        date: invoiceForm.invoiceDate,
        invoiceDate: invoiceForm.invoiceDate,
        dueDate: invoiceForm.dueDate || undefined,
        invoiceNo: invoiceForm.invoiceNo.trim() || undefined,
        amount: numAmt,
        description: invoiceForm.description.trim(),
        month: ym.month,
        year: ym.year,
        status: 'UNPAID',
        legacyPaid: false,
      });

      if (invoiceForm.paidNow) {
        const payYM = parseYearMonth(invoiceForm.paymentDate)!;
        db.addExpense({
          categoryId: invoiceForm.categoryId,
          entryType: 'PAYMENT',
          linkedInvoiceId: created.id,
          date: invoiceForm.paymentDate,
          paymentDate: invoiceForm.paymentDate,
          invoiceDate: invoiceForm.invoiceDate,
          amount: numAmt,
          paymentMethod: invoiceForm.paymentMethod,
          description: invoiceForm.invoiceNo.trim()
            ? `${invoiceForm.invoiceNo.trim()} faturası ödemesi`
            : (invoiceForm.description.trim() ? `${invoiceForm.description.trim()} ödemesi` : 'Fatura ödemesi'),
          month: payYM.month,
          year: payYM.year,
          status: 'PAID',
        });
      }
    }

    setShowInvoiceModal(false);
    setEditingInvoice(null);
  };

  // --- ÖDEME MODALI İŞLEMLERİ ---
  const openNewPaymentModal = (opts?: { categoryId?: string; linkedInvoiceId?: string; amount?: number; description?: string }) => {
    setEditingPayment(null);
    setPaymentForm({
      categoryId: opts?.categoryId || (selectedCategoryId !== 'ALL' ? selectedCategoryId : ''),
      paymentDate: todayISO(),
      amount: opts?.amount !== undefined ? String(Number(opts.amount.toFixed(2))) : '',
      paymentMethod: 'Havale / EFT',
      linkedInvoiceId: opts?.linkedInvoiceId || '',
      description: opts?.description || '',
    });
    setShowPaymentModal(true);
  };

  const openEditPaymentModal = (pay: Expense) => {
    setEditingPayment(pay);
    setPaymentForm({
      categoryId: pay.categoryId,
      paymentDate: pay.paymentDate || pay.date || todayISO(),
      amount: String(pay.amount),
      paymentMethod: pay.paymentMethod || 'Havale / EFT',
      linkedInvoiceId: pay.linkedInvoiceId || '',
      description: pay.description || '',
    });
    setShowPaymentModal(true);
  };

  const handleSavePayment = (e: React.FormEvent) => {
    e.preventDefault();
    if (!paymentForm.categoryId) {
      alert('Lütfen bir gider carisi seçiniz.');
      return;
    }
    const numAmt = Number(paymentForm.amount);
    if (!Number.isFinite(numAmt) || numAmt <= 0 || numAmt > 100000000) {
      alert("Lütfen 0'dan büyük geçerli bir ödeme tutarı giriniz.");
      return;
    }
    const ym = parseYearMonth(paymentForm.paymentDate);
    if (!ym) {
      alert('Lütfen 2000–2040 arasında geçerli bir ödeme tarihi giriniz.');
      return;
    }

    const linkedInv = paymentForm.linkedInvoiceId
      ? accounting.invoiceMap.get(paymentForm.linkedInvoiceId)
      : undefined;

    if (editingPayment) {
      db.updateExpense({
        ...editingPayment,
        categoryId: paymentForm.categoryId,
        entryType: 'PAYMENT',
        date: paymentForm.paymentDate,
        paymentDate: paymentForm.paymentDate,
        invoiceDate: linkedInv ? (linkedInv.invoiceDate || linkedInv.date) : editingPayment.invoiceDate,
        amount: numAmt,
        paymentMethod: paymentForm.paymentMethod,
        linkedInvoiceId: paymentForm.linkedInvoiceId || undefined,
        description: paymentForm.description.trim() || 'Cari ödeme',
        month: ym.month,
        year: ym.year,
        status: 'PAID',
      });
    } else {
      db.addExpense({
        categoryId: paymentForm.categoryId,
        entryType: 'PAYMENT',
        date: paymentForm.paymentDate,
        paymentDate: paymentForm.paymentDate,
        invoiceDate: linkedInv ? (linkedInv.invoiceDate || linkedInv.date) : undefined,
        amount: numAmt,
        paymentMethod: paymentForm.paymentMethod,
        linkedInvoiceId: paymentForm.linkedInvoiceId || undefined,
        description: paymentForm.description.trim() || (linkedInv?.invoiceNo ? `${linkedInv.invoiceNo} faturası ödemesi` : 'Cari ödeme'),
        month: ym.month,
        year: ym.year,
        status: 'PAID',
      });
    }

    setShowPaymentModal(false);
    setEditingPayment(null);
  };

  const handleDeleteExpense = (exp: Expense) => {
    const label = isPaymentEntry(exp) ? 'ödeme kaydını' : 'gelen fatura kaydını';
    const linked = !isPaymentEntry(exp) ? (accounting.paymentsByInvoice.get(exp.id) || []) : [];
    const extraNote = linked.length > 0
      ? `\n\nBu faturaya bağlı ${linked.length} ödeme kaydı var. Fatura silinirse bu ödemeler serbest cari ödeme olarak kalacaktır.`
      : '';
    if (window.confirm(`Bu ${label} (${formatCurrency(exp.amount)}) silmek istediğinize emin misiniz?${extraNote}`)) {
      db.deleteExpense(exp.id);
    }
  };

  // --- MATRİS VE ANALİZ VERİLERİ (useMemo ile önbellekli, sadece gelen fatura / tahakkuk) ---
  const currentMonth = new Date().getMonth() + 1;
  const todayStr = todayISO();

  const matrixRows = useMemo(() => {
    const filtered = invoiceExpenses.filter(e => e.year === selectedYear);
    const byCat = new Map<string, number[]>();
    const totals = new Map<string, number>();
    for (const e of filtered) {
      const mIdx = Math.max(0, Math.min(11, (Number(e.month) || 1) - 1));
      const amt = Number(e.amount) || 0;
      let arr = byCat.get(e.categoryId);
      if (!arr) {
        arr = Array(12).fill(0);
        byCat.set(e.categoryId, arr);
      }
      arr[mIdx] += amt;
      totals.set(e.categoryId, (totals.get(e.categoryId) || 0) + amt);
    }
    return categories
      .map(cat => ({
        ...cat,
        months: byCat.get(cat.id) || Array(12).fill(0),
        total: totals.get(cat.id) || 0,
      }))
      .sort((a, b) => b.total - a.total);
  }, [invoiceExpenses, categories, selectedYear]);

  const pieData = useMemo(
    () => matrixRows.filter(d => d.total > 0).map(d => ({ name: d.name, value: d.total })),
    [matrixRows]
  );

  const totalExpenseYear = useMemo(
    () => matrixRows.reduce((sum, item) => sum + item.total, 0),
    [matrixRows]
  );

  const maxExpenseItem = matrixRows.length > 0 ? matrixRows[0] : null;

  const thisMonthExpense = useMemo(
    () =>
      invoiceExpenses
        .filter(e => e.year === selectedYear && e.month === currentMonth)
        .reduce((sum, e) => sum + (Number(e.amount) || 0), 0),
    [invoiceExpenses, selectedYear, currentMonth]
  );

  const currentIncomesYear = useMemo(
    () =>
      transactions.filter(
        t =>
          t.year === selectedYear &&
          (t.type === TransactionType.PAYMENT || String(t.type) === 'PAYMENT') &&
          (t.status === 'APPROVED' || !t.status)
      ),
    [transactions, selectedYear]
  );

  const totalIncomeYear = useMemo(
    () => currentIncomesYear.reduce((sum, t) => sum + (t.credit || 0), 0),
    [currentIncomesYear]
  );

  const netProfitYear = totalIncomeYear - totalExpenseYear;
  const expenseRatioYear = totalIncomeYear > 0 ? Math.round((totalExpenseYear / totalIncomeYear) * 100) : 0;

  const monthlyData = useMemo(() => {
    const expByMonth = Array(12).fill(0);
    for (const e of invoiceExpenses) {
      if (e.year === selectedYear) {
        const idx = Math.max(0, Math.min(11, (Number(e.month) || 1) - 1));
        expByMonth[idx] += Number(e.amount) || 0;
      }
    }
    const incByMonth = Array(12).fill(0);
    for (const t of currentIncomesYear) {
      const idx = Math.max(0, Math.min(11, (Number(t.month) || 1) - 1));
      incByMonth[idx] += t.credit || 0;
    }
    return Array.from({ length: 12 }, (_, i) => {
      const expense = expByMonth[i];
      const income = incByMonth[i];
      return {
        monthNum: i + 1,
        name: new Date(2000, i, 1).toLocaleString('tr-TR', { month: 'short' }),
        fullName: new Date(2000, i, 1).toLocaleString('tr-TR', { month: 'long' }),
        Gelir: income,
        Gider: expense,
        Net: income - expense,
        ratio: income > 0 ? Math.round((expense / income) * 100) : 0,
      };
    });
  }, [invoiceExpenses, currentIncomesYear, selectedYear]);

  return (
    <div className="flex flex-col h-[calc(100vh-1rem)] space-y-3 animate-in fade-in duration-500 overflow-hidden">

      {/* COMPACT HEADER */}
      <header className="flex flex-row justify-between items-center bg-slate-900/50 px-4 py-2 rounded-xl border border-slate-800 backdrop-blur-sm shrink-0">
        <div className="flex items-center gap-4">
          <h2 className="text-xl font-bold text-slate-100 flex items-center gap-2">
            <div className="p-1.5 bg-rose-500/20 rounded-lg text-rose-500"><Wallet className="w-5 h-5" /></div>
            Gider Cari Takibi
          </h2>

          {activeTab !== 'CARI' && (
            <div className="flex items-center gap-2 bg-slate-800 px-3 py-1 rounded-lg border border-slate-700">
              <button onClick={() => setSelectedYear(y => y - 1)} className="hover:text-white text-slate-400"><ChevronLeft className="w-4 h-4" /></button>
              <span className="text-sm font-bold text-white tabular-nums">{selectedYear}</span>
              <button onClick={() => setSelectedYear(y => y + 1)} className="hover:text-white text-slate-400"><ChevronRight className="w-4 h-4" /></button>
            </div>
          )}
        </div>

        <div className="flex items-center gap-2">
          {[
            { id: 'CARI', label: 'Cari Takip', icon: Building2 },
            { id: 'MATRIX', label: 'Tablo', icon: CalendarDays },
            { id: 'REPORT', label: 'Analiz', icon: PieIcon },
          ].map(tab => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as 'CARI' | 'MATRIX' | 'REPORT')}
              className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                activeTab === tab.id
                  ? 'bg-slate-800 text-white shadow-sm ring-1 ring-slate-700'
                  : 'text-slate-500 hover:text-slate-300'
              }`}
            >
              <tab.icon className="w-3.5 h-3.5" />
              <span className="hidden md:inline">{tab.label}</span>
            </button>
          ))}
        </div>
      </header>

      {/* --- CARİ TAKİP (GİDER CARİ & GELEN FATURA) --- */}
      {activeTab === 'CARI' && (
        <div className="flex flex-col gap-3 flex-1 min-h-0">
          {/* ÜST KOMPAKT KPI ŞERİDİ */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 shrink-0">
            <div className="bg-slate-800/90 px-3.5 py-2 rounded-xl border border-slate-700/80 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[10px] text-slate-400 uppercase font-bold tracking-wider truncate">Toplam Fatura</p>
                <p className="text-base font-black font-mono text-rose-400 tabular-nums leading-tight">{formatCurrencyShort(accounting.globalInvoiced)}</p>
              </div>
              <span className="text-[10px] font-bold text-slate-400 bg-slate-900/70 px-2 py-0.5 rounded-full border border-slate-700/70 shrink-0">
                {invoiceExpenses.length}
              </span>
            </div>

            <div className="bg-slate-800/90 px-3.5 py-2 rounded-xl border border-slate-700/80 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[10px] text-slate-400 uppercase font-bold tracking-wider truncate">Toplam Ödenen</p>
                <p className="text-base font-black font-mono text-emerald-400 tabular-nums leading-tight">{formatCurrencyShort(accounting.globalPaid)}</p>
              </div>
              <CheckCircle2 className="w-4 h-4 text-emerald-500/60 shrink-0" />
            </div>

            <div className="bg-slate-800/90 px-3.5 py-2 rounded-xl border border-slate-700/80 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[10px] text-slate-400 uppercase font-bold tracking-wider truncate">Açık Bakiye</p>
                <p className={`text-base font-black font-mono tabular-nums leading-tight ${accounting.globalBalance > 0.01 ? 'text-amber-400' : 'text-emerald-400'}`}>
                  {formatCurrencyShort(accounting.globalBalance)}
                </p>
              </div>
              <span className="text-[10px] font-bold text-slate-400 bg-slate-900/70 px-2 py-0.5 rounded-full border border-slate-700/70 shrink-0 whitespace-nowrap">
                {accounting.debtorCategoryCount} cari
              </span>
            </div>

            <div className="bg-slate-800/90 px-3.5 py-2 rounded-xl border border-slate-700/80 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[10px] text-slate-400 uppercase font-bold tracking-wider truncate">Bekleyen Fatura</p>
                <p className={`text-base font-black font-mono tabular-nums leading-tight ${accounting.globalUnpaidInvoiceCount > 0 ? 'text-rose-400' : 'text-slate-200'}`}>
                  {accounting.globalUnpaidInvoiceCount}
                </p>
              </div>
              <Clock className={`w-4 h-4 shrink-0 ${accounting.globalUnpaidInvoiceCount > 0 ? 'text-rose-400/70' : 'text-slate-500/50'}`} />
            </div>
          </div>

          {/* ANA 2 SÜTUNLU CARİ DÜZEN */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 flex-1 min-h-0">

            {/* SOL PANEL: GİDER CARİLERİ */}
            <div className="lg:col-span-4 xl:col-span-3 bg-slate-800 border border-slate-700 rounded-xl flex flex-col min-h-0 shadow-lg overflow-hidden">
              <div className="p-3 border-b border-slate-700 bg-slate-900/60 space-y-2 shrink-0">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold text-slate-200 uppercase tracking-wider flex items-center gap-1.5">
                    <Building2 className="w-3.5 h-3.5 text-purple-400" /> Gider Carileri ({categories.length})
                  </h3>
                  <div className="flex gap-1 bg-slate-900 p-0.5 rounded-lg border border-slate-700">
                    <button
                      onClick={() => setCariFilter('ALL')}
                      className={`px-2 py-0.5 rounded text-[10px] font-bold transition-colors ${cariFilter === 'ALL' ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-slate-200'}`}
                    >
                      Tümü
                    </button>
                    <button
                      onClick={() => setCariFilter('DEBTOR')}
                      className={`px-2 py-0.5 rounded text-[10px] font-bold transition-colors ${cariFilter === 'DEBTOR' ? 'bg-rose-600/80 text-white' : 'text-slate-400 hover:text-rose-300'}`}
                    >
                      Borçlu
                    </button>
                  </div>
                </div>

                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={cariSearch}
                    onChange={e => setCariSearch(e.target.value)}
                    placeholder="Cari veya VKN ara..."
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg pl-8 pr-3 py-1.5 text-xs text-white placeholder:text-slate-500 outline-none focus:border-blue-500"
                  />
                </div>

                <form onSubmit={handleAddCategory} className="flex gap-1.5">
                  <input
                    type="text"
                    value={newCatName}
                    onChange={e => setNewCatName(e.target.value)}
                    placeholder="Yeni cari / tedarikçi..."
                    className="flex-1 bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500 outline-none focus:border-purple-500"
                  />
                  <button
                    type="submit"
                    title="Yeni Gider Carisi Ekle"
                    className="bg-purple-600 hover:bg-purple-500 text-white px-2.5 rounded-lg text-xs font-bold flex items-center gap-1 shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" /> Ekle
                  </button>
                </form>
              </div>

              <div className="flex-1 overflow-y-auto custom-scrollbar divide-y divide-slate-700/40">
                {/* Tüm Cariler (Genel Ekstre) */}
                <button
                  onClick={() => setSelectedCategoryId('ALL')}
                  className={`w-full text-left px-3 py-2.5 flex items-center justify-between gap-2 transition-colors ${
                    selectedCategoryId === 'ALL'
                      ? 'bg-blue-600/20 border-l-4 border-blue-500'
                      : 'hover:bg-slate-700/40 border-l-4 border-transparent'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-white truncate">Tüm Cariler (Genel Ekstre)</div>
                    <div className="text-[10px] text-slate-400">{invoiceExpenses.length} fatura</div>
                  </div>
                  <span className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded-full shrink-0 ${
                    accounting.globalBalance > 0.01
                      ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                      : 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                  }`}>
                    {formatCurrencyShort(accounting.globalBalance)}
                  </span>
                </button>

                {filteredCategories.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500">Eşleşen gider carisi bulunamadı.</div>
                ) : (
                  filteredCategories.map(cat => {
                    const st = accounting.categoryStats.get(cat.id);
                    const bal = st?.balance || 0;
                    const isSelected = selectedCategoryId === cat.id;
                    return (
                      <button
                        key={cat.id}
                        onClick={() => setSelectedCategoryId(cat.id)}
                        className={`w-full text-left px-3 py-2.5 flex items-center justify-between gap-2 transition-colors ${
                          isSelected
                            ? 'bg-blue-600/20 border-l-4 border-blue-500'
                            : 'hover:bg-slate-700/40 border-l-4 border-transparent'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className={`text-xs font-semibold truncate ${isSelected ? 'text-white' : 'text-slate-200'}`}>
                            {cat.name}
                          </div>
                          <div className="text-[10px] text-slate-500 flex items-center gap-1.5">
                            <span>{st?.invoiceCount || 0} fatura</span>
                            {(st?.unpaidCount || 0) > 0 && (
                              <span className="text-amber-400 font-semibold">• {st?.unpaidCount} açık</span>
                            )}
                          </div>
                        </div>
                        <span className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded-full shrink-0 tabular-nums ${
                          bal > 0.01
                            ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                            : bal < -0.01
                              ? 'bg-blue-500/20 text-blue-300 border border-blue-500/30'
                              : 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/25'
                        }`}>
                          {formatCurrencyShort(bal)}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            {/* SAĞ PANEL: SEÇİLİ CARİ EKSTRESİ */}
            <div className="lg:col-span-8 xl:col-span-9 bg-slate-800 border border-slate-700 rounded-xl flex flex-col min-h-0 shadow-lg overflow-hidden">

              {/* Ekstre Başlık ve Aksiyonlar */}
              <div className="p-3.5 border-b border-slate-700 bg-slate-900/60 shrink-0 space-y-3">
                <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-base font-bold text-white truncate">
                        {selectedCategory ? selectedCategory.name : 'Tüm Gider Carileri — Genel Ekstre'}
                      </h3>
                      {selectedCategory && (
                        <>
                          <button
                            onClick={() => openEditCariModal(selectedCategory)}
                            title="Cari Bilgilerini Düzenle"
                            className="p-1 rounded-lg text-slate-400 hover:text-blue-400 hover:bg-slate-800 transition-colors"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => handleDeleteCategory(selectedCategory.id)}
                            title="Cariyi Sil"
                            className="p-1 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-slate-800 transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                    {selectedCategory && (selectedCategory.taxNumber || selectedCategory.phone || selectedCategory.iban) && (
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-400 mt-1">
                        {selectedCategory.taxNumber && <span className="flex items-center gap-1"><Hash className="w-3 h-3 text-slate-500" />VKN: {selectedCategory.taxNumber}</span>}
                        {selectedCategory.phone && <span className="flex items-center gap-1"><Phone className="w-3 h-3 text-slate-500" />{selectedCategory.phone}</span>}
                        {selectedCategory.iban && <span className="flex items-center gap-1 font-mono"><CreditCard className="w-3 h-3 text-slate-500" />{selectedCategory.iban}</span>}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0 flex-wrap">
                    <button
                      onClick={() => openNewInvoiceModal()}
                      className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold flex items-center gap-1.5 shadow-md active:scale-[0.98] transition-all"
                    >
                      <FileText className="w-4 h-4" /> Gelen Fatura İşle
                    </button>
                    <button
                      onClick={() => openNewPaymentModal()}
                      className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 shadow-md active:scale-[0.98] transition-all"
                    >
                      <Banknote className="w-4 h-4" /> Ödeme Yap
                    </button>
                  </div>
                </div>

                {/* Seçili Cari Mini Özet + Segmentli Filtreler */}
                <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-2 pt-2 border-t border-slate-700/60">
                  <div className="flex items-center gap-1 flex-wrap bg-slate-900/70 p-0.5 rounded-lg border border-slate-700/70 w-fit">
                    {[
                      { id: 'ALL' as const, label: 'Tümü', count: ledgerCounts.all, activeClass: 'bg-slate-700 text-white' },
                      { id: 'INVOICE' as const, label: 'Faturalar', count: ledgerCounts.invoice, activeClass: 'bg-rose-600/80 text-white' },
                      { id: 'PAYMENT' as const, label: 'Ödemeler', count: ledgerCounts.payment, activeClass: 'bg-emerald-600/80 text-white' },
                      { id: 'UNPAID' as const, label: 'Açık Faturalar', count: ledgerCounts.unpaid, activeClass: 'bg-amber-600/90 text-white' },
                    ].map(f => (
                      <button
                        key={f.id}
                        onClick={() => setLedgerTypeFilter(f.id)}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                          ledgerTypeFilter === f.id ? f.activeClass : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        <span>{f.label}</span>
                        <span className={`text-[10px] font-mono px-1.5 py-0.2 rounded-full ${
                          ledgerTypeFilter === f.id ? 'bg-black/25 text-white' : 'bg-slate-800 text-slate-400'
                        }`}>
                          {f.count}
                        </span>
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-2 flex-wrap">
                    <div className="hidden 2xl:flex items-center gap-2 text-[11px] bg-slate-900/60 px-2.5 py-1 rounded-lg border border-slate-700/60">
                      <span className="text-slate-400">Bakiye:</span>
                      <span className={`font-mono font-bold tabular-nums ${selectedStats.balance > 0.01 ? 'text-amber-400' : 'text-emerald-400'}`}>
                        {formatCurrency(selectedStats.balance)}
                      </span>
                    </div>
                    <select
                      value={ledgerYearFilter}
                      onChange={e => setLedgerYearFilter(e.target.value)}
                      className="bg-slate-900 border border-slate-700 rounded-lg px-2 py-1 text-[11px] text-slate-200 outline-none focus:border-blue-500"
                    >
                      <option value="ALL">Tüm Yıllar</option>
                      {availableYears.map(y => (
                        <option key={y} value={String(y)}>{y}</option>
                      ))}
                    </select>
                    <div className="relative">
                      <Search className="w-3 h-3 text-slate-500 absolute left-2 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={ledgerSearch}
                        onChange={e => setLedgerSearch(e.target.value)}
                        placeholder="Fatura no / açıklama..."
                        className="bg-slate-900 border border-slate-700 rounded-lg pl-6 pr-2 py-1 text-[11px] text-white placeholder:text-slate-500 w-40 outline-none focus:border-blue-500"
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* CARİ HAREKET TABLOSU */}
              <div className="flex-1 overflow-auto custom-scrollbar">
                <table className="w-full text-left border-collapse text-xs min-w-[820px]">
                  <thead className="bg-slate-900/95 text-[10px] uppercase tracking-wider text-slate-400 font-bold sticky top-0 z-10 border-b border-slate-700">
                    <tr>
                      <th className="py-2.5 px-3 whitespace-nowrap w-[108px]">Fatura Tarihi</th>
                      <th className="py-2.5 px-3 whitespace-nowrap w-[108px]">Ödeme Tarihi</th>
                      {selectedCategoryId === 'ALL' && <th className="py-2.5 px-3 w-[150px]">Cari</th>}
                      <th className="py-2.5 px-3">Açıklama / Belge</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap w-[112px]">Borç (Fatura)</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap w-[112px]">Ödeme</th>
                      <th className="py-2.5 px-3 text-center whitespace-nowrap w-[104px]">Durum</th>
                      {selectedCategoryId !== 'ALL' && <th className="py-2.5 px-3 text-right whitespace-nowrap w-[112px]">Bakiye</th>}
                      <th className="py-2.5 px-3 text-right whitespace-nowrap w-[104px]">İşlem</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-700/40">
                    {displayedLedgerRows.length === 0 ? (
                      <tr>
                        <td colSpan={selectedCategoryId === 'ALL' ? 8 : 8} className="py-16 text-center text-slate-500">
                          Seçili filtreye uygun fatura veya ödeme hareketi bulunamadı.
                        </td>
                      </tr>
                    ) : (
                      displayedLedgerRows.map((row, idx) => {
                        const exp = row.expense;
                        const status = row.derivedStatus;
                        const isOverdue = !row.isPayment && status !== 'PAID' && Boolean(exp.dueDate) && exp.dueDate! < todayStr;
                        const rowAccent = row.isPayment
                          ? 'border-l-2 border-l-emerald-500/70'
                          : status === 'PARTIAL'
                            ? 'border-l-2 border-l-amber-400'
                            : status === 'UNPAID'
                              ? 'border-l-2 border-l-rose-500/80'
                              : 'border-l-2 border-l-slate-700/60';

                        return (
                          <tr
                            key={exp.id}
                            className={`transition-colors hover:bg-slate-700/40 ${idx % 2 === 0 ? 'bg-slate-800/30' : 'bg-slate-800/10'} ${rowAccent}`}
                          >
                            {/* Fatura Tarihi */}
                            <td className="py-2 px-3 whitespace-nowrap align-middle">
                              <div className="font-mono text-[11px] text-slate-200">
                                {row.invoiceDate ? formatDateTR(row.invoiceDate) : <span className="text-slate-600">-</span>}
                              </div>
                              {!row.isPayment && exp.dueDate && status !== 'PAID' && (
                                <div className={`text-[9px] font-bold mt-0.5 whitespace-nowrap ${isOverdue ? 'text-rose-400' : 'text-amber-300/90'}`}>
                                  {isOverdue ? `Vadesi Geçti (${formatDateTR(exp.dueDate)})` : `Vade: ${formatDateTR(exp.dueDate)}`}
                                </div>
                              )}
                            </td>

                            {/* Ödeme Tarihi */}
                            <td className="py-2 px-3 font-mono text-[11px] whitespace-nowrap align-middle">
                              {row.isPayment ? (
                                <span className="text-emerald-400 font-semibold">{formatDateTR(row.paymentDate)}</span>
                              ) : row.paymentDate ? (
                                <span className={status === 'PAID' ? 'text-emerald-400' : 'text-amber-300'}>
                                  {formatDateTR(row.paymentDate)}
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 text-[10px] font-sans font-bold text-amber-300 bg-amber-500/15 border border-amber-500/30 px-1.5 py-0.5 rounded">
                                  <Clock className="w-2.5 h-2.5" /> Bekliyor
                                </span>
                              )}
                            </td>

                            {/* Cari Adı (Genel Ekstrede) */}
                            {selectedCategoryId === 'ALL' && (
                              <td className="py-2 px-3 font-semibold text-slate-200 whitespace-nowrap max-w-[150px] truncate align-middle" title={row.categoryName}>
                                <button
                                  onClick={() => setSelectedCategoryId(exp.categoryId)}
                                  className="hover:text-blue-400 transition-colors text-left truncate max-w-full"
                                >
                                  {row.categoryName}
                                </button>
                              </td>
                            )}

                            {/* Açıklama / Belge */}
                            <td className="py-2 px-3 align-middle">
                              <div className="text-[12px] text-slate-100 font-medium truncate max-w-[360px]" title={exp.description || ''}>
                                {exp.invoiceNo && (
                                  <span className="font-mono font-bold text-blue-300 mr-1.5">#{exp.invoiceNo}</span>
                                )}
                                {exp.description
                                  ? exp.description
                                  : row.isPayment
                                    ? (row.linkedInvoiceNo ? `Fatura #${row.linkedInvoiceNo} ödemesi` : 'Cari ödeme')
                                    : <span className="text-slate-500 italic">Açıklama girilmemiş</span>}
                              </div>
                              <div className="flex items-center gap-1.5 mt-0.5">
                                <span className={`text-[9px] font-bold px-1.5 py-0.2 rounded uppercase tracking-wide ${
                                  row.isPayment
                                    ? 'bg-emerald-500/15 text-emerald-300'
                                    : 'bg-rose-500/15 text-rose-300'
                                }`}>
                                  {row.isPayment ? 'Ödeme' : 'Gelen Fatura'}
                                </span>
                                {exp.paymentMethod && (
                                  <span className="text-[9px] text-slate-400 bg-slate-900/70 px-1.5 py-0.2 rounded border border-slate-700/60">
                                    {exp.paymentMethod}
                                  </span>
                                )}
                                {row.isPayment && row.linkedInvoiceNo && exp.description && !exp.description.includes(row.linkedInvoiceNo) && (
                                  <span className="text-[9px] text-slate-500">Bağlı: #{row.linkedInvoiceNo}</span>
                                )}
                              </div>
                            </td>

                            {/* Borç (Fatura) */}
                            <td className="py-2 px-3 text-right font-mono font-bold whitespace-nowrap tabular-nums align-middle">
                              {row.debt > 0 ? (
                                <span className="text-rose-400">{formatCurrency(row.debt)}</span>
                              ) : (
                                <span className="text-slate-600">-</span>
                              )}
                            </td>

                            {/* Ödeme */}
                            <td className="py-2 px-3 text-right font-mono font-bold whitespace-nowrap tabular-nums align-middle">
                              {row.paid > 0 ? (
                                <span className="text-emerald-400">{formatCurrency(row.paid)}</span>
                              ) : (
                                <span className="text-slate-600">-</span>
                              )}
                            </td>

                            {/* Durum */}
                            <td className="py-2 px-3 text-center whitespace-nowrap align-middle">
                              {!row.isPayment && status === 'PAID' && (
                                <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/25">
                                  <CheckCircle2 className="w-2.5 h-2.5" /> Ödendi
                                </span>
                              )}
                              {!row.isPayment && status === 'PARTIAL' && (
                                <div className="inline-flex flex-col items-center">
                                  <span
                                    title={`Kalan: ${formatCurrency(row.remainingForInvoice || 0)}`}
                                    className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30"
                                  >
                                    <AlertCircle className="w-2.5 h-2.5" /> Kısmi
                                  </span>
                                  <span className="text-[9px] text-amber-300/80 font-mono mt-0.5">
                                    Kalan {formatCurrencyShort(row.remainingForInvoice || 0)}
                                  </span>
                                </div>
                              )}
                              {!row.isPayment && status === 'UNPAID' && (
                                <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-300 border border-rose-500/30">
                                  <Clock className="w-2.5 h-2.5" /> Ödenmedi
                                </span>
                              )}
                              {row.isPayment && (
                                <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                                  Ödeme
                                </span>
                              )}
                            </td>

                            {/* Bakiye (Tekli cari ekstresinde) */}
                            {selectedCategoryId !== 'ALL' && (
                              <td className="py-2 px-3 text-right font-mono text-[11px] font-bold whitespace-nowrap tabular-nums align-middle">
                                <span className={row.runningBalance > 0.01 ? 'text-amber-300' : 'text-slate-300'}>
                                  {formatCurrency(row.runningBalance)}
                                </span>
                              </td>
                            )}

                            {/* İşlemler */}
                            <td className="py-2 px-3 text-right whitespace-nowrap align-middle">
                              <div className="inline-flex items-center gap-1">
                                {!row.isPayment && status !== 'PAID' && (
                                  <button
                                    onClick={() => openNewPaymentModal({
                                      categoryId: exp.categoryId,
                                      linkedInvoiceId: exp.id,
                                      amount: row.remainingForInvoice || exp.amount,
                                      description: exp.invoiceNo
                                        ? `${exp.invoiceNo} faturası ödemesi`
                                        : (exp.description ? `${exp.description} ödemesi` : 'Fatura ödemesi'),
                                    })}
                                    className="px-2 py-1 rounded-lg bg-emerald-600/20 hover:bg-emerald-600 text-emerald-300 hover:text-white border border-emerald-500/30 text-[10px] font-bold transition-colors"
                                    title="Bu faturaya ödeme kaydet"
                                  >
                                    Öde
                                  </button>
                                )}
                                <button
                                  onClick={() => row.isPayment ? openEditPaymentModal(exp) : openEditInvoiceModal(exp)}
                                  className="p-1.5 rounded-lg text-slate-400 hover:text-blue-400 hover:bg-slate-700/60 transition-colors"
                                  title="Düzenle"
                                >
                                  <Edit2 className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  onClick={() => handleDeleteExpense(exp)}
                                  className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-slate-700/60 transition-colors"
                                  title="Sil"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                  {ledgerRows.length > 0 && (
                    <tfoot className="bg-slate-900/95 sticky bottom-0 z-10 border-t-2 border-slate-700 text-[11px] font-mono">
                      <tr>
                        <td
                          colSpan={selectedCategoryId === 'ALL' ? 4 : 3}
                          className="py-2 px-3 font-sans font-bold text-slate-300"
                        >
                          Filtre Toplamı <span className="text-slate-500 font-normal">({ledgerRows.length} kayıt)</span>
                        </td>
                        <td className="py-2 px-3 text-right font-bold text-rose-400 tabular-nums whitespace-nowrap">
                          {formatCurrency(filteredTotals.totalDebt)}
                        </td>
                        <td className="py-2 px-3 text-right font-bold text-emerald-400 tabular-nums whitespace-nowrap">
                          {formatCurrency(filteredTotals.totalPaid)}
                        </td>
                        <td
                          colSpan={selectedCategoryId === 'ALL' ? 2 : 3}
                          className="py-2 px-3 text-right whitespace-nowrap"
                        >
                          <span className="font-sans text-[10px] text-slate-400 mr-1.5">Net Fark:</span>
                          <span className={`font-black tabular-nums ${filteredTotals.netDiff > 0.01 ? 'text-amber-400' : 'text-emerald-400'}`}>
                            {formatCurrency(filteredTotals.netDiff)}
                          </span>
                        </td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>

              {/* SAYFALAMA / DAHA FAZLA GÖSTER */}
              {ledgerRows.length > visibleLimit && (
                <div className="px-3.5 py-2 border-t border-slate-700/80 bg-slate-900/70 flex items-center justify-between gap-2 shrink-0 text-xs">
                  <span className="text-slate-400 text-[11px]">
                    <span className="font-mono font-bold text-slate-200">{displayedLedgerRows.length}</span> / <span className="font-mono font-bold text-slate-200">{ledgerRows.length}</span> kayıt gösteriliyor
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => setVisibleLimit(l => l + 60)}
                      className="px-3 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-600 text-[11px] font-bold transition-colors"
                    >
                      Daha Fazla Göster (+60)
                    </button>
                    <button
                      onClick={() => setVisibleLimit(ledgerRows.length)}
                      className="px-3 py-1 rounded-lg bg-blue-600/20 hover:bg-blue-600/40 text-blue-300 border border-blue-500/30 text-[11px] font-bold transition-colors"
                    >
                      Tümünü Göster
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* --- TABLO GÖRÜNÜMÜ (COMPACT MATRIX) --- */}
      {activeTab === 'MATRIX' && (
        <div className="flex-1 bg-slate-800 border border-slate-700 rounded-xl overflow-hidden flex flex-col shadow-xl relative min-h-0">
          <div className="flex-1 overflow-auto custom-scrollbar">
            <table className="w-full min-w-[1120px] text-left border-collapse">
              <thead className="bg-slate-900/95 text-[10px] uppercase text-slate-400 font-bold sticky top-0 z-20 shadow-md">
                <tr>
                  <th className="py-2.5 px-3 border-b border-r border-slate-800 min-w-[160px] font-bold text-slate-300 sticky left-0 bg-slate-900 z-30">Gider Carisi</th>
                  {['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'].map((m, mIdx) => {
                    const isCurrent = mIdx === currentMonth - 1 && selectedYear === new Date().getFullYear();
                    return (
                      <th
                        key={m}
                        className={`py-2 px-2 text-right min-w-[74px] border-b border-r border-slate-800 font-bold whitespace-nowrap transition-colors ${
                          isCurrent ? 'bg-blue-600/30 text-blue-300 font-extrabold' : ''
                        }`}
                        title={m}
                      >
                        {m}
                      </th>
                    );
                  })}
                  <th className="py-2.5 px-3 text-right border-b border-slate-800 min-w-[100px] whitespace-nowrap font-bold text-white">TOPLAM</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-700/50">
                <tr className="bg-slate-800/95 font-bold sticky top-[29px] z-20 shadow-sm text-xs">
                  <td className="py-2 px-3 text-blue-400 border-r border-slate-700 font-extrabold sticky left-0 bg-slate-800 z-20">TOPLAM</td>
                  {Array(12).fill(0).map((_, i) => {
                    const colTotal = matrixRows.reduce((sum, r) => sum + r.months[i], 0);
                    const isCurrent = i === currentMonth - 1 && selectedYear === new Date().getFullYear();
                    return (
                      <td
                        key={i}
                        className={`py-2 px-2 text-right text-blue-400 font-mono border-r border-slate-700 whitespace-nowrap text-[11px] tabular-nums tracking-tight ${
                          isCurrent ? 'bg-blue-600/20 font-bold' : ''
                        }`}
                        title={colTotal > 0 ? formatCurrencyShort(colTotal) : ''}
                      >
                        {colTotal > 0 ? formatCurrencyShort(colTotal) : '-'}
                      </td>
                    );
                  })}
                  <td className="py-2 px-3 text-right text-rose-400 font-mono font-black border-l border-slate-700 whitespace-nowrap text-[11px] tabular-nums" title={formatCurrencyShort(totalExpenseYear)}>
                    {formatCurrencyShort(totalExpenseYear)}
                  </td>
                </tr>

                {matrixRows.map((row, idx) => (
                  <tr key={row.id} className={`group text-xs ${idx % 2 === 0 ? 'bg-slate-800/40' : 'bg-slate-800/10'} hover:bg-slate-700/50 transition-colors`}>
                    <td className="py-2 px-3 font-medium text-slate-300 border-r border-slate-700/50 whitespace-nowrap group-hover:text-white sticky left-0 bg-slate-800 z-10" title={row.name}>
                      <button
                        onClick={() => { setSelectedCategoryId(row.id); setActiveTab('CARI'); }}
                        className="hover:text-blue-400 transition-colors text-left"
                      >
                        {row.name}
                      </button>
                    </td>
                    {row.months.map((amount, mIdx) => {
                      const isCurrent = mIdx === currentMonth - 1 && selectedYear === new Date().getFullYear();
                      return (
                        <td
                          key={mIdx}
                          className={`py-2 px-2 text-right font-mono border-r border-slate-700/30 whitespace-nowrap text-[11px] tabular-nums tracking-tight transition-colors ${
                            isCurrent ? 'bg-blue-500/5' : ''
                          } ${amount > 0 ? 'text-slate-200 group-hover:text-white font-medium' : 'text-slate-600'}`}
                          title={amount > 0 ? formatCurrencyShort(amount) : ''}
                        >
                          {amount > 0 ? formatCurrencyShort(amount) : <span className="text-slate-600 select-none">-</span>}
                        </td>
                      );
                    })}
                    <td className="py-2 px-3 font-bold text-right text-slate-200 border-l border-slate-700/50 font-mono whitespace-nowrap text-[11px] tabular-nums group-hover:text-white" title={formatCurrencyShort(row.total)}>
                      {formatCurrencyShort(row.total)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* --- RAPORLAR & ANALİZ (REPORT) --- */}
      {activeTab === 'REPORT' && (
        <div className="flex flex-col gap-5 flex-1 min-h-0 overflow-y-auto pr-2 custom-scrollbar pb-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-slate-800/90 p-4 rounded-xl border border-slate-700/80 shadow-md relative overflow-hidden group hover:border-slate-600 transition-colors">
              <p className="text-[11px] text-slate-400 uppercase font-bold tracking-wider mb-1">Yıllık Tahsilat (Gelir)</p>
              <p className="text-2xl font-black font-mono text-emerald-400">{formatCurrencyShort(totalIncomeYear)}</p>
              <p className="text-[11px] text-slate-500 mt-1">{selectedYear} Toplam Gelir</p>
              <TrendingUp className="absolute bottom-2 right-2 w-12 h-12 text-emerald-500/10 pointer-events-none" />
            </div>

            <div className="bg-slate-800/90 p-4 rounded-xl border border-slate-700/80 shadow-md relative overflow-hidden group hover:border-slate-600 transition-colors">
              <p className="text-[11px] text-slate-400 uppercase font-bold tracking-wider mb-1">Yıllık Toplam Gider</p>
              <p className="text-2xl font-black font-mono text-rose-400">{formatCurrencyShort(totalExpenseYear)}</p>
              <p className="text-[11px] text-slate-500 mt-1">{selectedYear} Gelen Fatura Toplamı</p>
              <Wallet className="absolute bottom-2 right-2 w-12 h-12 text-rose-500/10 pointer-events-none" />
            </div>

            <div className="bg-slate-800/90 p-4 rounded-xl border border-slate-700/80 shadow-md relative overflow-hidden group hover:border-slate-600 transition-colors">
              <div className="flex items-center justify-between mb-1">
                <p className="text-[11px] text-slate-400 uppercase font-bold tracking-wider">Net Bilanço</p>
                {totalIncomeYear > 0 && (
                  <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-700/60 text-slate-300 font-mono">
                    Gider %{expenseRatioYear}
                  </span>
                )}
              </div>
              <p className={`text-2xl font-black font-mono ${netProfitYear >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                {formatCurrencyShort(netProfitYear)}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">
                {netProfitYear >= 0 ? 'Net Kâr Durumu' : 'Net Bütçe Açığı'}
              </p>
              <Scale className="absolute bottom-2 right-2 w-12 h-12 text-slate-500/10 pointer-events-none" />
            </div>

            <div className="bg-slate-800/90 p-4 rounded-xl border border-slate-700/80 shadow-md relative overflow-hidden group hover:border-slate-600 transition-colors">
              <p className="text-[11px] text-slate-400 uppercase font-bold tracking-wider mb-1">Bu Ayki Gider</p>
              <p className="text-2xl font-black font-mono text-blue-400">{formatCurrencyShort(thisMonthExpense)}</p>
              <p className="text-[11px] text-slate-400 mt-1 truncate" title={maxExpenseItem ? `${maxExpenseItem.name}: ${formatCurrencyShort(maxExpenseItem.total)}` : ''}>
                En Yüksek: <span className="font-semibold text-slate-200">{maxExpenseItem ? maxExpenseItem.name : '-'}</span>
              </p>
              <CalendarDays className="absolute bottom-2 right-2 w-12 h-12 text-blue-500/10 pointer-events-none" />
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-slate-800 border border-slate-700 rounded-xl p-4 shadow-lg flex flex-col h-[360px]">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-bold text-slate-200 flex items-center gap-2">
                  <TrendingUp className="w-4 h-4 text-emerald-400" /> Gelir &amp; Gider Nakit Akışı ({selectedYear})
                </h3>
                <span className="text-xs text-slate-400 font-mono">Aylık Karşılaştırma</span>
              </div>
              <div className="flex-1 w-full min-h-0">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={monthlyData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                    <defs>
                      <linearGradient id="colorIncome" x1="0" y1="0" x2="0" y2="1"><stop offset="5%" stopColor="#10b981" stopOpacity={0.35} /><stop offset="95%" stopColor="#10b981" stopOpacity={0} /></linearGradient>
                      <linearGradient id="colorExpense" x1="0" y1="0" x2="0" y2="1"><stop offset="5%" stopColor="#ef4444" stopOpacity={0.35} /><stop offset="95%" stopColor="#ef4444" stopOpacity={0} /></linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.5} vertical={false} />
                    <XAxis dataKey="name" stroke="#94a3b8" fontSize={11} tickLine={false} axisLine={false} />
                    <YAxis stroke="#94a3b8" fontSize={11} tickLine={false} axisLine={false} tickFormatter={(val) => `${val / 1000}k`} />
                    <Tooltip contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', borderRadius: '8px', color: '#fff', fontSize: '12px' }} formatter={(val: number) => formatCurrencyShort(val)} />
                    <Legend verticalAlign="top" iconSize={10} wrapperStyle={{ fontSize: '11px', paddingBottom: '10px' }} />
                    <Area type="monotone" dataKey="Gelir" stroke="#10b981" strokeWidth={2} fill="url(#colorIncome)" />
                    <Area type="monotone" dataKey="Gider" stroke="#ef4444" strokeWidth={2} fill="url(#colorExpense)" />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="bg-slate-800 border border-slate-700 rounded-xl p-4 shadow-lg flex flex-col h-[360px]">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-bold text-slate-200 flex items-center gap-2">
                  <PieIcon className="w-4 h-4 text-purple-400" /> Gider Dağılımı ({selectedYear})
                </h3>
                {pieData.length > 0 && (
                  <span className="text-xs text-slate-400 font-mono">
                    {pieData.length} Cari • {formatCurrencyShort(totalExpenseYear)}
                  </span>
                )}
              </div>

              {pieData.length === 0 ? (
                <div className="flex-1 flex flex-col items-center justify-center text-slate-500 text-xs gap-2">
                  <PieIcon className="w-10 h-10 opacity-20" />
                  <span>Bu yıla ait gider verisi bulunamadı.</span>
                </div>
              ) : (
                <div className="flex-1 flex flex-col sm:flex-row items-center gap-4 min-h-0">
                  <div className="w-full sm:w-1/2 h-44 sm:h-full relative flex items-center justify-center">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie data={pieData} cx="50%" cy="50%" innerRadius={50} outerRadius={75} paddingAngle={3} dataKey="value">
                          {pieData.map((_, index) => (
                            <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} stroke="#1e293b" strokeWidth={1} />
                          ))}
                        </Pie>
                        <Tooltip
                          contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', color: '#fff', fontSize: '12px', borderRadius: '8px' }}
                          formatter={(val: number) => [formatCurrencyShort(val), 'Tutar']}
                        />
                      </PieChart>
                    </ResponsiveContainer>
                    <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                      <span className="text-[10px] text-slate-400 font-medium uppercase tracking-wider">Toplam</span>
                      <span className="text-xs font-bold text-white font-mono">{formatCurrencyShort(totalExpenseYear)}</span>
                    </div>
                  </div>

                  <div className="w-full sm:w-1/2 h-full overflow-y-auto custom-scrollbar space-y-2 pr-1">
                    {pieData.map((item, index) => {
                      const color = COLORS[index % COLORS.length];
                      const percent = totalExpenseYear > 0 ? ((item.value / totalExpenseYear) * 100).toFixed(1) : '0';
                      return (
                        <div key={item.name} className="bg-slate-900/60 p-2 rounded-lg border border-slate-700/50 hover:border-slate-600 transition-colors">
                          <div className="flex items-center justify-between text-xs mb-1">
                            <div className="flex items-center gap-1.5 truncate mr-2">
                              <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: color }} />
                              <span className="text-slate-200 font-medium truncate" title={item.name}>{item.name}</span>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <span className="font-mono font-bold text-white text-[11px]">{formatCurrencyShort(item.value)}</span>
                              <span className="text-[10px] text-purple-400 font-semibold bg-purple-950/60 px-1.5 py-0.5 rounded border border-purple-800/40 font-mono">
                                %{percent}
                              </span>
                            </div>
                          </div>
                          <div className="w-full bg-slate-800 h-1.5 rounded-full overflow-hidden">
                            <div className="h-full rounded-full transition-all duration-500" style={{ width: `${percent}%`, backgroundColor: color }} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="bg-slate-800 border border-slate-700 rounded-xl overflow-hidden shadow-lg">
            <div className="p-3.5 bg-slate-900/80 border-b border-slate-700 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2">
              <h4 className="text-xs font-bold text-slate-200 uppercase tracking-wider flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-blue-400" /> {selectedYear} Aylık Finansal Bilanço Özeti
              </h4>
              <span className="text-xs font-mono font-bold text-slate-300">
                Net Yıllık Fark: <span className={netProfitYear >= 0 ? 'text-emerald-400' : 'text-rose-400'}>{formatCurrencyShort(netProfitYear)}</span>
              </span>
            </div>
            <div className="overflow-x-auto custom-scrollbar">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-900/90 text-[10px] uppercase tracking-wider text-slate-400 font-bold border-b border-slate-700">
                    <th className="p-2.5">Ay</th>
                    <th className="p-2.5 text-right">Tahsil Edilen Gelir</th>
                    <th className="p-2.5 text-right">Gelen Gider Faturaları</th>
                    <th className="p-2.5 text-right">Net Fark (Kâr/Zarar)</th>
                    <th className="p-2.5 text-center">Gider / Gelir Oranı</th>
                    <th className="p-2.5 text-center">Mali Durum</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-700/50 font-mono">
                  {monthlyData.map((row, idx) => {
                    const hasActivity = row.Gelir > 0 || row.Gider > 0;
                    const isProfit = row.Net >= 0;
                    const isCurrent = row.monthNum === currentMonth && selectedYear === new Date().getFullYear();
                    return (
                      <tr key={row.monthNum} className={`hover:bg-slate-700/40 transition-colors ${idx % 2 === 0 ? 'bg-slate-800/30' : 'bg-slate-800/10'} ${isCurrent ? 'bg-blue-900/15' : ''}`}>
                        <td className="p-2.5 font-sans font-medium text-slate-200 flex items-center gap-1.5">
                          {isCurrent && <span className="w-1.5 h-1.5 rounded-full bg-blue-400 animate-pulse" />}
                          <span>{row.fullName}</span>
                        </td>
                        <td className="p-2.5 text-right font-bold text-emerald-400">
                          {row.Gelir > 0 ? formatCurrencyShort(row.Gelir) : <span className="text-slate-600">-</span>}
                        </td>
                        <td className="p-2.5 text-right font-bold text-rose-400">
                          {row.Gider > 0 ? formatCurrencyShort(row.Gider) : <span className="text-slate-600">-</span>}
                        </td>
                        <td className={`p-2.5 text-right font-bold ${row.Net > 0 ? 'text-emerald-400' : row.Net < 0 ? 'text-rose-400' : 'text-slate-400'}`}>
                          {row.Net !== 0 ? formatCurrencyShort(row.Net) : <span className="text-slate-600">-</span>}
                        </td>
                        <td className="p-2.5 text-center font-sans">
                          {row.Gelir > 0 ? (
                            <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                              row.ratio <= 50 ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20' :
                              row.ratio <= 85 ? 'bg-amber-500/10 text-amber-400 border border-amber-500/20' :
                              'bg-rose-500/10 text-rose-400 border border-rose-500/20'
                            }`}>
                              %{row.ratio}
                            </span>
                          ) : (
                            <span className="text-slate-600">-</span>
                          )}
                        </td>
                        <td className="p-2.5 text-center font-sans">
                          {!hasActivity ? (
                            <span className="text-slate-600 text-[10px]">-</span>
                          ) : isProfit ? (
                            <span className="text-[10px] font-semibold text-emerald-400 bg-emerald-950/40 px-2 py-0.5 rounded border border-emerald-800/40">Kârda</span>
                          ) : (
                            <span className="text-[10px] font-semibold text-rose-400 bg-rose-950/40 px-2 py-0.5 rounded border border-rose-800/40">Açık</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot className="bg-slate-900/90 font-bold border-t-2 border-slate-700 text-xs font-mono">
                  <tr>
                    <td className="p-2.5 font-sans font-bold text-white">YILLIK TOPLAM</td>
                    <td className="p-2.5 text-right text-emerald-400">{formatCurrencyShort(totalIncomeYear)}</td>
                    <td className="p-2.5 text-right text-rose-400">{formatCurrencyShort(totalExpenseYear)}</td>
                    <td className={`p-2.5 text-right font-black ${netProfitYear >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {formatCurrencyShort(netProfitYear)}
                    </td>
                    <td className="p-2.5 text-center font-sans">
                      {totalIncomeYear > 0 ? (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 border border-slate-700">
                          %{expenseRatioYear}
                        </span>
                      ) : '-'}
                    </td>
                    <td className="p-2.5 text-center font-sans">
                      <span className={`text-[10px] font-bold px-2.5 py-0.5 rounded ${
                        netProfitYear >= 0
                          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                          : 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                      }`}>
                        {netProfitYear >= 0 ? 'NET KÂR' : 'NET ZARAR'}
                      </span>
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* --- MODAL: GELEN FATURA İŞLE / DÜZENLE --- */}
      {showInvoiceModal && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-slate-800 border border-slate-700 rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-200">
            <div className="px-5 py-4 bg-slate-900 border-b border-slate-700 flex items-center justify-between">
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <FileText className="w-4 h-4 text-rose-400" />
                {editingInvoice ? 'Gelen Faturayı Düzenle' : 'Yeni Gelen Fatura İşle'}
              </h3>
              <button onClick={() => setShowInvoiceModal(false)} className="text-slate-400 hover:text-white"><X className="w-5 h-5" /></button>
            </div>
            <form onSubmit={handleSaveInvoice} className="p-5 space-y-4">
              <div>
                <label className="text-[11px] font-bold text-slate-400 uppercase block mb-1">Gider Carisi / Tedarikçi</label>
                <select
                  required
                  value={invoiceForm.categoryId}
                  onChange={e => setInvoiceForm(f => ({ ...f, categoryId: e.target.value }))}
                  className="w-full bg-slate-900 border border-slate-600 rounded-xl px-3 py-2.5 text-sm text-white outline-none focus:border-rose-500"
                >
                  <option value="">Seçiniz...</option>
                  {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] font-bold text-slate-400 uppercase block mb-1">Fatura Geliş Tarihi</label>
                  <input
                    type="date"
                    required
                    value={invoiceForm.invoiceDate}
                    onChange={e => setInvoiceForm(f => ({ ...f, invoiceDate: e.target.value }))}
                    className="w-full bg-slate-900 border border-slate-600 rounded-xl px-3 py-2.5 text-sm text-white outline-none focus:border-rose-500"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-400 uppercase block mb-1">Vade Tarihi (Ops.)</label>
                  <input
                    type="date"
                    value={invoiceForm.dueDate}
                    onChange={e => setInvoiceForm(f => ({ ...f, dueDate: e.target.value }))}
                    className="w-full bg-slate-900 border border-slate-600 rounded-xl px-3 py-2.5 text-sm text-white outline-none focus:border-rose-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] font-bold text-slate-400 uppercase block mb-1">Fatura No (Ops.)</label>
                  <input
                    type="text"
                    value={invoiceForm.invoiceNo}
                    onChange={e => setInvoiceForm(f => ({ ...f, invoiceNo: e.target.value }))}
                    placeholder="GIB2026..."
                    className="w-full bg-slate-900 border border-slate-600 rounded-xl px-3 py-2.5 text-sm text-white font-mono outline-none focus:border-rose-500"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-rose-400 uppercase block mb-1">Fatura Tutarı (₺)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    required
                    value={invoiceForm.amount}
                    onChange={e => setInvoiceForm(f => ({ ...f, amount: e.target.value }))}
                    placeholder="0.00"
                    className="w-full bg-slate-900 border border-slate-600 rounded-xl px-3 py-2.5 text-sm text-white font-mono font-bold outline-none focus:border-rose-500"
                  />
                </div>
              </div>

              <div>
                <label className="text-[11px] font-bold text-slate-400 uppercase block mb-1">Açıklama</label>
                <input
                  type="text"
                  value={invoiceForm.description}
                  onChange={e => setInvoiceForm(f => ({ ...f, description: e.target.value }))}
                  placeholder="Örn: Aralık ayı elektrik faturası..."
                  className="w-full bg-slate-900 border border-slate-600 rounded-xl px-3 py-2.5 text-sm text-white outline-none focus:border-rose-500"
                />
              </div>

              <div className="bg-slate-900/70 border border-slate-700 rounded-xl p-3 space-y-3">
                <label className="flex items-center gap-2.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={invoiceForm.paidNow}
                    onChange={e => setInvoiceForm(f => ({ ...f, paidNow: e.target.checked }))}
                    className="w-4 h-4 accent-emerald-500 rounded"
                  />
                  <span className="text-xs font-bold text-emerald-300">Ödemesi yapıldı</span>
                  <span className="text-[10px] text-slate-500">
                    {editingInvoice?.legacyPaid ? '(İşareti kaldırırsanız fatura ödenmedi olarak açılır)' : '(Ödeme tarihi otomatik işlenir)'}
                  </span>
                </label>

                {invoiceForm.paidNow && (
                  <div className="grid grid-cols-2 gap-3 pt-1">
                    <div>
                      <label className="text-[10px] font-bold text-emerald-400 uppercase block mb-1">Ödeme Tarihi</label>
                      <input
                        type="date"
                        required
                        value={invoiceForm.paymentDate}
                        onChange={e => setInvoiceForm(f => ({ ...f, paymentDate: e.target.value }))}
                        className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-2 text-xs text-white outline-none focus:border-emerald-500"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] font-bold text-emerald-400 uppercase block mb-1">Ödeme Yöntemi</label>
                      <select
                        value={invoiceForm.paymentMethod}
                        onChange={e => setInvoiceForm(f => ({ ...f, paymentMethod: e.target.value }))}
                        className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-2 text-xs text-white outline-none focus:border-emerald-500"
                      >
                        {PAYMENT_METHODS.map(m => <option key={m} value={m}>{m}</option>)}
                      </select>
                    </div>
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button type="button" onClick={() => setShowInvoiceModal(false)} className="px-4 py-2 rounded-xl bg-slate-700 hover:bg-slate-600 text-slate-200 text-xs font-bold">
                  İptal
                </button>
                <button type="submit" className="px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold shadow-lg">
                  {editingInvoice ? 'Güncelle' : 'Faturayı Kaydet'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* --- MODAL: ÖDEME YAP / DÜZENLE --- */}
      {showPaymentModal && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-slate-800 border border-slate-700 rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-200">
            <div className="px-5 py-4 bg-slate-900 border-b border-slate-700 flex items-center justify-between">
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <Banknote className="w-4 h-4 text-emerald-400" />
                {editingPayment ? 'Ödeme Kaydını Düzenle' : 'Gider Ödemesi Kaydet'}
              </h3>
              <button onClick={() => setShowPaymentModal(false)} className="text-slate-400 hover:text-white"><X className="w-5 h-5" /></button>
            </div>
            <form onSubmit={handleSavePayment} className="p-5 space-y-4">
              <div>
                <label className="text-[11px] font-bold text-slate-400 uppercase block mb-1">Gider Carisi / Tedarikçi</label>
                <select
                  required
                  value={paymentForm.categoryId}
                  onChange={e => setPaymentForm(f => ({ ...f, categoryId: e.target.value, linkedInvoiceId: '' }))}
                  className="w-full bg-slate-900 border border-slate-600 rounded-xl px-3 py-2.5 text-sm text-white outline-none focus:border-emerald-500"
                >
                  <option value="">Seçiniz...</option>
                  {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </div>

              <div>
                <label className="text-[11px] font-bold text-slate-400 uppercase block mb-1">Bağlı Fatura (Opsiyonel)</label>
                <select
                  value={paymentForm.linkedInvoiceId}
                  onChange={e => {
                    const invId = e.target.value;
                    const inv = accounting.invoiceMap.get(invId);
                    const info = inv ? accounting.invoiceInfoMap.get(inv.id) : undefined;
                    setPaymentForm(f => ({
                      ...f,
                      linkedInvoiceId: invId,
                      amount: inv && !editingPayment ? String(Number((info?.remainingAmount || inv.amount).toFixed(2))) : f.amount,
                      description: inv && !f.description
                        ? (inv.invoiceNo ? `${inv.invoiceNo} faturası ödemesi` : 'Fatura ödemesi')
                        : f.description,
                    }));
                  }}
                  className="w-full bg-slate-900 border border-slate-600 rounded-xl px-3 py-2.5 text-sm text-white outline-none focus:border-emerald-500"
                >
                  <option value="">Genel cari ödeme (faturaya bağlama)</option>
                  {unpaidInvoicesForPaymentModal.map(inv => {
                    const info = accounting.invoiceInfoMap.get(inv.id);
                    return (
                      <option key={inv.id} value={inv.id}>
                        {formatDateTR(inv.invoiceDate || inv.date)} • {inv.invoiceNo ? `#${inv.invoiceNo}` : (inv.description || 'Fatura')} • Kalan: {formatCurrencyShort(info?.remainingAmount || inv.amount)}
                      </option>
                    );
                  })}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] font-bold text-slate-400 uppercase block mb-1">Ödeme Tarihi</label>
                  <input
                    type="date"
                    required
                    value={paymentForm.paymentDate}
                    onChange={e => setPaymentForm(f => ({ ...f, paymentDate: e.target.value }))}
                    className="w-full bg-slate-900 border border-slate-600 rounded-xl px-3 py-2.5 text-sm text-white outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-emerald-400 uppercase block mb-1">Ödeme Tutarı (₺)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    required
                    value={paymentForm.amount}
                    onChange={e => setPaymentForm(f => ({ ...f, amount: e.target.value }))}
                    placeholder="0.00"
                    className="w-full bg-slate-900 border border-slate-600 rounded-xl px-3 py-2.5 text-sm text-white font-mono font-bold outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              <div>
                <label className="text-[11px] font-bold text-slate-400 uppercase block mb-1">Ödeme Yöntemi</label>
                <select
                  value={paymentForm.paymentMethod}
                  onChange={e => setPaymentForm(f => ({ ...f, paymentMethod: e.target.value }))}
                  className="w-full bg-slate-900 border border-slate-600 rounded-xl px-3 py-2.5 text-sm text-white outline-none focus:border-emerald-500"
                >
                  {PAYMENT_METHODS.map(m => <option key={m} value={m}>{m}</option>)}
                </select>
              </div>

              <div>
                <label className="text-[11px] font-bold text-slate-400 uppercase block mb-1">Açıklama</label>
                <input
                  type="text"
                  value={paymentForm.description}
                  onChange={e => setPaymentForm(f => ({ ...f, description: e.target.value }))}
                  placeholder="Örn: Ziraat EFT dekont no..."
                  className="w-full bg-slate-900 border border-slate-600 rounded-xl px-3 py-2.5 text-sm text-white outline-none focus:border-emerald-500"
                />
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button type="button" onClick={() => setShowPaymentModal(false)} className="px-4 py-2 rounded-xl bg-slate-700 hover:bg-slate-600 text-slate-200 text-xs font-bold">
                  İptal
                </button>
                <button type="submit" className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-lg">
                  {editingPayment ? 'Güncelle' : 'Ödemeyi Kaydet'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* --- MODAL: CARİ DÜZENLE --- */}
      {showEditCariModal && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-slate-800 border border-slate-700 rounded-2xl w-full max-w-md shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-200">
            <div className="px-5 py-4 bg-slate-900 border-b border-slate-700 flex items-center justify-between">
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <Building2 className="w-4 h-4 text-purple-400" /> Gider Carisi Bilgileri
              </h3>
              <button onClick={() => setShowEditCariModal(false)} className="text-slate-400 hover:text-white"><X className="w-5 h-5" /></button>
            </div>
            <form onSubmit={handleSaveCari} className="p-5 space-y-3.5">
              <div>
                <label className="text-[11px] font-bold text-slate-400 uppercase block mb-1">Cari / Tedarikçi Adı</label>
                <input
                  type="text"
                  required
                  value={cariEditForm.name}
                  onChange={e => setCariEditForm(f => ({ ...f, name: e.target.value }))}
                  className="w-full bg-slate-900 border border-slate-600 rounded-xl px-3 py-2 text-sm text-white outline-none focus:border-purple-500"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] font-bold text-slate-400 uppercase block mb-1">Vergi No (Ops.)</label>
                  <input
                    type="text"
                    value={cariEditForm.taxNumber || ''}
                    onChange={e => setCariEditForm(f => ({ ...f, taxNumber: e.target.value }))}
                    className="w-full bg-slate-900 border border-slate-600 rounded-xl px-3 py-2 text-sm text-white font-mono outline-none focus:border-purple-500"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-400 uppercase block mb-1">Telefon (Ops.)</label>
                  <input
                    type="text"
                    value={cariEditForm.phone || ''}
                    onChange={e => setCariEditForm(f => ({ ...f, phone: e.target.value }))}
                    className="w-full bg-slate-900 border border-slate-600 rounded-xl px-3 py-2 text-sm text-white outline-none focus:border-purple-500"
                  />
                </div>
              </div>
              <div>
                <label className="text-[11px] font-bold text-slate-400 uppercase block mb-1">IBAN (Ops.)</label>
                <input
                  type="text"
                  value={cariEditForm.iban || ''}
                  onChange={e => setCariEditForm(f => ({ ...f, iban: e.target.value }))}
                  placeholder="TR..."
                  className="w-full bg-slate-900 border border-slate-600 rounded-xl px-3 py-2 text-sm text-white font-mono outline-none focus:border-purple-500"
                />
              </div>
              <div>
                <label className="text-[11px] font-bold text-slate-400 uppercase block mb-1">Not (Ops.)</label>
                <textarea
                  rows={2}
                  value={cariEditForm.notes || ''}
                  onChange={e => setCariEditForm(f => ({ ...f, notes: e.target.value }))}
                  className="w-full bg-slate-900 border border-slate-600 rounded-xl px-3 py-2 text-sm text-white outline-none focus:border-purple-500 resize-none"
                />
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button type="button" onClick={() => setShowEditCariModal(false)} className="px-4 py-2 rounded-xl bg-slate-700 hover:bg-slate-600 text-slate-200 text-xs font-bold">
                  İptal
                </button>
                <button type="submit" className="px-5 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold shadow-lg">
                  Kaydet
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default Expenses;
