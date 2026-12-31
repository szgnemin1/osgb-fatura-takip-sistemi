/* Copyright (c) 2026 Mehmet Emin Sezgin (szgn_emin) <m.e.sezgin04@gmail.com>. Lisans: PolyForm Noncommercial 1.0.0 — Kaynak kod açıktır; yazılı izin olmadan satılamaz, ticari amaçla kullanılamaz veya ücretli bir sisteme dahil edilemez. */

import { Firm, Transaction, TransactionType, PreparationItem, InvoiceType, GlobalSettings, PricingTier, ExpenseCategory, Expense, AppUser, TelegramConfig, TelegramAllowedUser, ReconciliationItem, WhatsAppStatus, SmtpConfig, ReconciliationStats, ReconciliationStage, QuarterScheduleInfo, AutopilotStatus, WhatsAppInboxMessage, WhatsAppInboxThread } from '../types';

const generateId = () => {
  return Date.now().toString(36) + Math.random().toString(36).substring(2);
};

const STORAGE_KEYS = {
  FIRMS: 'osgb_firms',
  TRANSACTIONS: 'osgb_transactions',
  PREPARATION: 'osgb_preparation',
  GLOBAL_SETTINGS: 'osgb_global_settings',
  LOGS: 'osgb_logs',
  CLOUD_CONFIG: 'osgb_cloud_config',
  EXPENSE_CATEGORIES: 'osgb_expense_categories',
  EXPENSES: 'osgb_expenses',
  EXTERNAL_HEALTH: 'osgb_external_health'
};


// Sunucudan veri okuma
const isElectron = false; // Disabled Electron Support for Web Version

// --- VERİ ÇAKIŞMA KİLİDİ ---
type Listener = () => void;
let listeners: Listener[] = [];

const notifyListeners = () => { listeners.forEach(l => l()); };


// Ortak Fetch sarmalayıcı (Token yönetimi için)
export const fetchWithAuth = async (url: string, options: RequestInit = {}) => {
    const token = localStorage.getItem('auth_token');
    const headers = {
        ...options.headers,
        'Authorization': `Bearer ${token}`
    };

    const controller = !options.signal ? new AbortController() : null;
    const timeoutId = controller ? setTimeout(() => controller.abort(), 15000) : null;

    let response: Response;
    try {
        response = await fetch(url, {
            ...options,
            headers,
            signal: options.signal || controller?.signal
        });
    } catch (err: any) {
        if (err && err.name === 'AbortError') {
            throw new Error('Sunucu yanıt vermedi (zaman aşımı). Lütfen bağlantınızı kontrol edip tekrar deneyin.');
        }
        throw err;
    } finally {
        if (timeoutId) clearTimeout(timeoutId);
    }

    if (response.status === 401 || response.status === 403) {
        window.dispatchEvent(new Event('auth_error'));
        throw new Error(response.status.toString());
    }
    return response;
};

let activePersistPromise: Promise<boolean> | null = null;
let pendingPersistQueued = false;
let pendingLocalWriteCount = 0;
let deferredInitRequested = false;

const beginLocalWrite = () => {
    pendingLocalWriteCount++;
};

const endLocalWrite = () => {
    pendingLocalWriteCount = Math.max(0, pendingLocalWriteCount - 1);
    if (pendingLocalWriteCount === 0 && !saveTimeout && !activePersistPromise && deferredInitRequested) {
        deferredInitRequested = false;
        db.initData(true);
    }
};

const persistData = async (): Promise<boolean> => {
    if (activePersistPromise) {
        pendingPersistQueued = true;
        return activePersistPromise;
    }

    activePersistPromise = (async () => {
        try {
            const fullData: any = {};
            Object.values(STORAGE_KEYS).forEach(k => {
                const item = localStorage.getItem(k);
                if (item) fullData[k] = item;
            });

            const resp = await fetchWithAuth('/api/save', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(fullData)
            });
            if (!resp.ok) {
                const errText = await resp.text().catch(() => '');
                console.error("Sunucuya kayıt reddedildi:", resp.status, errText);
                return false;
            }
            return true;
        } catch (e) {
            console.error("Sunucuya kayıt hatası:", e);
            return false;
        } finally {
            activePersistPromise = null;
            if (pendingPersistQueued) {
                pendingPersistQueued = false;
                persistData();
            } else if (pendingLocalWriteCount === 0 && !saveTimeout && deferredInitRequested) {
                deferredInitRequested = false;
                db.initData(true);
            }
        }
    })();

    return activePersistPromise;
};

let saveTimeout: any = null;
const debounceSaveToDisk = () => {
        if (saveTimeout) clearTimeout(saveTimeout);
    saveTimeout = setTimeout(() => { persistData(); }, 300);
};

const getStorage = <T>(key: string, defaultValue: T): T => {
  try {
    const stored = localStorage.getItem(key);
    return stored ? JSON.parse(stored) : defaultValue;
  } catch (e) { return defaultValue; }
};

const setStorage = <T>(key: string, value: T) => {
   
  localStorage.setItem(key, JSON.stringify(value));
  debounceSaveToDisk();
  notifyListeners(); 
};

export const db = {
  subscribe: (listener: Listener) => {
      listeners.push(listener);
      return () => { listeners = listeners.filter(l => l !== listener); };
  },

  // VERİTABANI BAŞLATMA (Sadece Web / Sunucu Uyumlu)
  initData: async (forceSync = false): Promise<boolean> => {
    if (!forceSync && (pendingLocalWriteCount > 0 || saveTimeout || activePersistPromise)) {
        deferredInitRequested = true;
        return false;
    }
    try {
        let parsedData: any = null;

        // BROWSER: Sunucudan Çek
        const response = await fetchWithAuth('/api/data');
        if (response.ok) {
            parsedData = await response.json();
        }

        // LocalStorage'ı sunucu gerçeğiyle güncelle (zombi PENDING diriltmesi engellenir)
        if (parsedData && Object.keys(parsedData).length > 0) {
            Object.keys(parsedData).forEach(key => {
                if (!parsedData[key]) return;
                localStorage.setItem(key, parsedData[key]);
            });
            notifyListeners();
            return true;
        }
    } catch (e) { 
        console.error("DB Başlatma Hatası", e);
        throw e;
    }
    return false;
  },

  forceSync: () => { persistData(); notifyListeners(); },
  saveDataImmediate: async () => {
    if (saveTimeout) clearTimeout(saveTimeout);
    return await persistData();
  },

  getFirms: (): Firm[] => (getStorage<Firm[]>(STORAGE_KEYS.FIRMS, []) || []).sort((a, b) => String(a?.name || '').localeCompare(String(b?.name || ''), 'tr')),
  saveFirms: (firms: Firm[]) => setStorage(STORAGE_KEYS.FIRMS, firms),
  
  syncFirmToAllSystems: (firm: Firm) => {
    if (isElectron || !firm?.name) return;
    fetchWithAuth('/api/firms/sync-all-systems', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: firm.id,
        name: firm.name,
        shortName: firm.shortName || '',
        dangerClass: firm.dangerClass || 'Tehlikeli',
        assignedDoctor: firm.assignedDoctor || '',
        assignedSpecialist: firm.assignedSpecialist || '',
        defaultPaymentMethod: firm.defaultPaymentMethod || 'INVOICE',
        isPassive: Boolean(firm.isPassive)
      })
    }).catch(() => {});
  },

  addFirm: async (firm: Omit<Firm, 'id'>): Promise<Firm> => {
    const newFirm: Firm = { ...firm, id: generateId() };
    beginLocalWrite();
    try {
      const resp = await fetchWithAuth('/api/firms/upsert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ firm: newFirm })
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data?.success) {
        throw new Error(data?.error || 'Firma sunucuya kaydedilemedi.');
      }
      const savedFirm: Firm = data.firm || newFirm;
      const firms = getStorage<Firm[]>(STORAGE_KEYS.FIRMS, []);
      localStorage.setItem(STORAGE_KEYS.FIRMS, JSON.stringify([...firms.filter(f => f.id !== savedFirm.id), savedFirm]));
      notifyListeners();
      db.syncFirmToAllSystems(savedFirm);
      return savedFirm;
    } finally {
      endLocalWrite();
    }
  },

  updateFirm: async (firm: Firm): Promise<Firm> => {
    beginLocalWrite();
    try {
      const resp = await fetchWithAuth('/api/firms/upsert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ firm })
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data?.success) {
        throw new Error(data?.error || 'Firma güncellemesi sunucuya kaydedilemedi.');
      }
      const savedFirm: Firm = data.firm || firm;
      const firms = getStorage<Firm[]>(STORAGE_KEYS.FIRMS, []);
      const exists = firms.some(f => f.id === savedFirm.id);
      const nextFirms = exists
        ? firms.map(f => f.id === savedFirm.id ? savedFirm : f)
        : [...firms, savedFirm];
      localStorage.setItem(STORAGE_KEYS.FIRMS, JSON.stringify(nextFirms));
      notifyListeners();
      db.syncFirmToAllSystems(savedFirm);
      return savedFirm;
    } finally {
      endLocalWrite();
    }
  },

  bulkUpdateFirmQuotes: async (
    mode: 'save' | 'approve',
    items: Array<{
      firmId: string;
      proposedBasePersonLimit: number;
      proposedBaseFee: number;
      proposedExtraPersonFee: number;
    }>
  ): Promise<{ updatedCount: number; skippedCount: number; firms: Firm[] }> => {
    beginLocalWrite();
    try {
      const resp = await fetchWithAuth('/api/firms/bulk-quotes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode, items })
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data?.success) {
        throw new Error(data?.error || 'Toplu teklif güncellemesi sunucuya kaydedilemedi.');
      }
      const savedFirms: Firm[] = Array.isArray(data.firms) ? data.firms : [];
      if (savedFirms.length > 0) {
        const savedMap = new Map<string, Firm>();
        savedFirms.forEach(f => savedMap.set(f.id, f));
        const firms = getStorage<Firm[]>(STORAGE_KEYS.FIRMS, []);
        const existingIds = new Set<string>();
        const nextFirms = firms.map(f => {
          existingIds.add(f.id);
          return savedMap.get(f.id) || f;
        });
        savedFirms.forEach(f => {
          if (!existingIds.has(f.id)) nextFirms.push(f);
        });
        localStorage.setItem(STORAGE_KEYS.FIRMS, JSON.stringify(nextFirms));
        notifyListeners();
      }
      return {
        updatedCount: Number(data.updatedCount) || savedFirms.length,
        skippedCount: Number(data.skippedCount) || 0,
        firms: savedFirms
      };
    } finally {
      endLocalWrite();
    }
  },

  bulkToggleFirmsPassive: async (
    ids: string[],
    isPassive: boolean
  ): Promise<{ updatedCount: number; skippedCount: number; firms: Firm[] }> => {
    if (!ids || ids.length === 0) return { updatedCount: 0, skippedCount: 0, firms: [] };
    beginLocalWrite();
    try {
      const resp = await fetchWithAuth('/api/firms/bulk-passive', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids, isPassive })
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data?.success) {
        throw new Error(data?.error || 'Toplu firma durumu sunucuya kaydedilemedi.');
      }
      const savedFirms: Firm[] = Array.isArray(data.firms) ? data.firms : [];
      if (savedFirms.length > 0) {
        const savedMap = new Map<string, Firm>();
        savedFirms.forEach(f => savedMap.set(f.id, f));
        const firms = getStorage<Firm[]>(STORAGE_KEYS.FIRMS, []);
        const nextFirms = firms.map(f => savedMap.get(f.id) || f);
        localStorage.setItem(STORAGE_KEYS.FIRMS, JSON.stringify(nextFirms));
        notifyListeners();
      }
      return {
        updatedCount: Number(data.updatedCount) || savedFirms.length,
        skippedCount: Number(data.skippedCount) || 0,
        firms: savedFirms
      };
    } finally {
      endLocalWrite();
    }
  },

  deleteFirm: (id: string) => {
    const firms = getStorage<Firm[]>(STORAGE_KEYS.FIRMS, []);
    localStorage.setItem(STORAGE_KEYS.FIRMS, JSON.stringify(firms.filter(f => f.id !== id)));

    // Kaskad: Bu firmaya ait faturaları ve hazırlık kayıtlarını da temizle
    const transactions = getStorage<Transaction[]>(STORAGE_KEYS.TRANSACTIONS, []);
    const remainingTrans = transactions.filter(t => t.firmId !== id);
    if (remainingTrans.length !== transactions.length) {
      localStorage.setItem(STORAGE_KEYS.TRANSACTIONS, JSON.stringify(remainingTrans));
    }
    const preparation = getStorage<PreparationItem[]>(STORAGE_KEYS.PREPARATION, []);
    const remainingPrep = preparation.filter(p => p.firmId !== id);
    if (remainingPrep.length !== preparation.length) {
      localStorage.setItem(STORAGE_KEYS.PREPARATION, JSON.stringify(remainingPrep));
    }
    notifyListeners();

    if (!isElectron) {
      beginLocalWrite();
      fetchWithAuth('/api/firms/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id })
      })
        .then(async resp => {
          if (!resp.ok) {
            const errText = await resp.text().catch(() => '');
            console.error('Firma silme sunucu hatası:', resp.status, errText);
            await db.initData(true);
          }
        })
        .catch(async err => {
          console.error('Firma silme ağ hatası:', err);
          await db.initData(true);
        })
        .finally(() => endLocalWrite());
    }
  },

  deleteFirmsBulk: (ids: string[]) => {
    const firms = getStorage<Firm[]>(STORAGE_KEYS.FIRMS, []);
    localStorage.setItem(STORAGE_KEYS.FIRMS, JSON.stringify(firms.filter(f => !ids.includes(f.id))));

    // Kaskad: Bu firmalara ait faturaları ve hazırlık kayıtlarını da temizle
    const transactions = getStorage<Transaction[]>(STORAGE_KEYS.TRANSACTIONS, []);
    const remainingTrans = transactions.filter(t => !ids.includes(t.firmId));
    if (remainingTrans.length !== transactions.length) {
      localStorage.setItem(STORAGE_KEYS.TRANSACTIONS, JSON.stringify(remainingTrans));
    }
    const preparation = getStorage<PreparationItem[]>(STORAGE_KEYS.PREPARATION, []);
    const remainingPrep = preparation.filter(p => !ids.includes(p.firmId));
    if (remainingPrep.length !== preparation.length) {
      localStorage.setItem(STORAGE_KEYS.PREPARATION, JSON.stringify(remainingPrep));
    }
    notifyListeners();

    if (!isElectron) {
      beginLocalWrite();
      fetchWithAuth('/api/firms/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids })
      })
        .then(async resp => {
          if (!resp.ok) {
            const errText = await resp.text().catch(() => '');
            console.error('Toplu firma silme sunucu hatası:', resp.status, errText);
            await db.initData(true);
          }
        })
        .catch(async err => {
          console.error('Toplu firma silme ağ hatası:', err);
          await db.initData(true);
        })
        .finally(() => endLocalWrite());
    }
  },

  getTransactions: (): Transaction[] => getStorage<Transaction[]>(STORAGE_KEYS.TRANSACTIONS, []).map(t => ({...t, status: t.status || 'APPROVED'})),

  addTransaction: async (transaction: Omit<Transaction, 'id'>) => {
    const newTransaction: Transaction = { ...transaction, id: generateId() };
    beginLocalWrite();
    try {
      if (!isElectron) {
        const resp = await fetchWithAuth('/api/transactions/bulk', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ transactions: [newTransaction] })
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || !data?.success) {
          throw new Error(data?.error || 'Fatura sunucuya kaydedilemedi.');
        }
      }
      const transactions = getStorage<Transaction[]>(STORAGE_KEYS.TRANSACTIONS, []);
      localStorage.setItem(STORAGE_KEYS.TRANSACTIONS, JSON.stringify([...transactions, newTransaction]));
      notifyListeners();
      if (isElectron) {
        await persistData();
      }
      return newTransaction;
    } finally {
      endLocalWrite();
    }
  },

  addTransactionsBulk: async (newTransactionsList: Omit<Transaction, 'id'>[]) => {
    if (!newTransactionsList || newTransactionsList.length === 0) return [];
    const createdList: Transaction[] = newTransactionsList.map(t => ({
      ...t,
      id: generateId()
    }));

    beginLocalWrite();
    try {
      if (!isElectron) {
        const resp = await fetchWithAuth('/api/transactions/bulk', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ transactions: createdList })
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || !data?.success) {
          throw new Error(data?.error || 'Faturalar sunucuya kaydedilemedi.');
        }
      }
      const transactions = getStorage<Transaction[]>(STORAGE_KEYS.TRANSACTIONS, []);
      localStorage.setItem(STORAGE_KEYS.TRANSACTIONS, JSON.stringify([...transactions, ...createdList]));
      notifyListeners();
      if (isElectron) {
        await persistData();
      }
      return createdList;
    } finally {
      endLocalWrite();
    }
  },

  updateTransaction: (transaction: Transaction) => {
    const transactions = getStorage<Transaction[]>(STORAGE_KEYS.TRANSACTIONS, []);
    const index = transactions.findIndex(t => t.id === transaction.id);
    if (index !== -1) {
        transactions[index] = transaction;
        setStorage(STORAGE_KEYS.TRANSACTIONS, transactions);
    }
  },

  updateTransactionStatus: async (id: string, status: 'APPROVED' | 'PENDING') => {
    const transactions = getStorage<Transaction[]>(STORAGE_KEYS.TRANSACTIONS, []);
    const target = transactions.find(t => t.id === id);
    if (!target) throw new Error('Güncellenecek fatura bulunamadı.');
    const nextTx: Transaction = { ...target, status };

    beginLocalWrite();
    try {
      if (!isElectron) {
        const endpoint = status === 'APPROVED' ? '/api/transactions/approve' : '/api/transactions/bulk';
        const body = status === 'APPROVED'
          ? { id, transaction: nextTx }
          : { transactions: [nextTx] };
        const resp = await fetchWithAuth(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || !data?.success) {
          throw new Error(data?.error || 'Fatura durumu sunucuda güncellenemedi.');
        }
      }
      const current = getStorage<Transaction[]>(STORAGE_KEYS.TRANSACTIONS, []);
      const updated = current.map(t => t.id === id ? { ...t, status } : t);
      localStorage.setItem(STORAGE_KEYS.TRANSACTIONS, JSON.stringify(updated));
      notifyListeners();
      if (isElectron) {
        await persistData();
      }
    } finally {
      endLocalWrite();
    }
  },

  updateTransactionsStatusBulk: async (ids: string[], status: 'APPROVED' | 'PENDING') => {
    if (!ids || ids.length === 0) return;
    const idSet = new Set(ids);
    const transactions = getStorage<Transaction[]>(STORAGE_KEYS.TRANSACTIONS, []);

    beginLocalWrite();
    try {
      if (!isElectron) {
        const endpoint = status === 'APPROVED' ? '/api/transactions/approve' : '/api/transactions/bulk';
        const body = status === 'APPROVED'
          ? { ids }
          : { transactions: transactions.filter(t => idSet.has(t.id)).map(t => ({ ...t, status })) };
        const resp = await fetchWithAuth(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || !data?.success) {
          throw new Error(data?.error || 'Toplu fatura durumu sunucuda güncellenemedi.');
        }
      }
      const current = getStorage<Transaction[]>(STORAGE_KEYS.TRANSACTIONS, []);
      const updated = current.map(t => idSet.has(t.id) ? { ...t, status } : t);
      localStorage.setItem(STORAGE_KEYS.TRANSACTIONS, JSON.stringify(updated));
      notifyListeners();
      if (isElectron) {
        await persistData();
      }
    } finally {
      endLocalWrite();
    }
  },

  deleteTransaction: async (id: string): Promise<void> => {
    beginLocalWrite();
    try {
      const resp = await fetchWithAuth('/api/transactions/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id })
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data?.success) {
        throw new Error(data?.error || 'Fatura sunucudan silinemedi.');
      }
      const transactions = getStorage<Transaction[]>(STORAGE_KEYS.TRANSACTIONS, []);
      localStorage.setItem(STORAGE_KEYS.TRANSACTIONS, JSON.stringify(transactions.filter(t => t.id !== id)));
      const unbilledIds: string[] = Array.isArray(data.unbilledHealthIds) ? data.unbilledHealthIds : [];
      if (unbilledIds.length > 0) {
        const services = getStorage<any[]>(STORAGE_KEYS.EXTERNAL_HEALTH, []);
        const updatedServices = services.map(s => unbilledIds.includes(s.id) ? { ...s, isBilled: false } : s);
        localStorage.setItem(STORAGE_KEYS.EXTERNAL_HEALTH, JSON.stringify(updatedServices));
      }
      notifyListeners();
    } finally {
      endLocalWrite();
    }
  },

  deleteTransactionsBulk: async (ids: string[]): Promise<void> => {
    if (!ids || ids.length === 0) return;
    beginLocalWrite();
    try {
      const resp = await fetchWithAuth('/api/transactions/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids })
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data?.success) {
        throw new Error(data?.error || 'Faturalar sunucudan silinemedi.');
      }
      const idSet = new Set(ids);
      const transactions = getStorage<Transaction[]>(STORAGE_KEYS.TRANSACTIONS, []);
      localStorage.setItem(STORAGE_KEYS.TRANSACTIONS, JSON.stringify(transactions.filter(t => !idSet.has(t.id))));
      const unbilledIds: string[] = Array.isArray(data.unbilledHealthIds) ? data.unbilledHealthIds : [];
      if (unbilledIds.length > 0) {
        const services = getStorage<any[]>(STORAGE_KEYS.EXTERNAL_HEALTH, []);
        const updatedServices = services.map(s => unbilledIds.includes(s.id) ? { ...s, isBilled: false } : s);
        localStorage.setItem(STORAGE_KEYS.EXTERNAL_HEALTH, JSON.stringify(updatedServices));
      }
      notifyListeners();
    } finally {
      endLocalWrite();
    }
  },

  // --- GİDER YÖNETİMİ (GİDER CARİ & GELEN FATURA) ---
  getExpenseCategories: (): ExpenseCategory[] => getStorage<ExpenseCategory[]>(STORAGE_KEYS.EXPENSE_CATEGORIES, []),
  
  addExpenseCategory: (name: string, extra?: Partial<Omit<ExpenseCategory, 'id' | 'name'>>) => {
    const cats = getStorage<ExpenseCategory[]>(STORAGE_KEYS.EXPENSE_CATEGORIES, []);
    const newCat: ExpenseCategory = { id: generateId(), name, ...(extra || {}) };
    localStorage.setItem(STORAGE_KEYS.EXPENSE_CATEGORIES, JSON.stringify([...cats, newCat]));
    notifyListeners();
    if (!isElectron) {
      beginLocalWrite();
      fetchWithAuth('/api/expense-categories/upsert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ item: newCat })
      })
        .then(async resp => {
          if (!resp.ok) {
            console.error('Gider kategorisi ekleme hatası:', resp.status, await resp.text().catch(() => ''));
            await db.initData(true);
          }
        })
        .catch(async err => {
          console.error('Gider kategorisi ağ hatası:', err);
          await db.initData(true);
        })
        .finally(() => endLocalWrite());
    }
    return newCat;
  },

  updateExpenseCategory: (updated: ExpenseCategory) => {
    const cats = getStorage<ExpenseCategory[]>(STORAGE_KEYS.EXPENSE_CATEGORIES, []);
    const next = cats.map(c => c.id === updated.id ? { ...c, ...updated } : c);
    localStorage.setItem(STORAGE_KEYS.EXPENSE_CATEGORIES, JSON.stringify(next));
    notifyListeners();
    if (!isElectron) {
      beginLocalWrite();
      fetchWithAuth('/api/expense-categories/upsert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ item: updated })
      })
        .then(async resp => {
          if (!resp.ok) {
            console.error('Gider kategorisi güncelleme hatası:', resp.status, await resp.text().catch(() => ''));
            await db.initData(true);
          }
        })
        .catch(async err => {
          console.error('Gider kategorisi güncelleme ağ hatası:', err);
          await db.initData(true);
        })
        .finally(() => endLocalWrite());
    }
    return updated;
  },

  deleteExpenseCategory: (id: string) => {
    const cats = getStorage<ExpenseCategory[]>(STORAGE_KEYS.EXPENSE_CATEGORIES, []);
    localStorage.setItem(STORAGE_KEYS.EXPENSE_CATEGORIES, JSON.stringify(cats.filter(c => c.id !== id)));

    // Bu kategoriye ait giderleri de temizle
    const expenses = getStorage<Expense[]>(STORAGE_KEYS.EXPENSES, []);
    const remainingExpenses = expenses.filter(e => e.categoryId !== id);
    if (remainingExpenses.length !== expenses.length) {
      localStorage.setItem(STORAGE_KEYS.EXPENSES, JSON.stringify(remainingExpenses));
    }
    notifyListeners();

    if (!isElectron) {
      beginLocalWrite();
      fetchWithAuth('/api/expense-categories/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id })
      })
        .then(async resp => {
          if (!resp.ok) {
            console.error('Gider kategorisi silme hatası:', resp.status, await resp.text().catch(() => ''));
            await db.initData(true);
          }
        })
        .catch(async err => {
          console.error('Gider kategorisi silme ağ hatası:', err);
          await db.initData(true);
        })
        .finally(() => endLocalWrite());
    }
  },

  recalculateExpenseInvoiceStatuses: (expenses: Expense[]): Expense[] => {
    const paymentsByInvoice = new Map<string, Expense[]>();
    for (const item of expenses) {
      if (item.entryType === 'PAYMENT' && item.linkedInvoiceId) {
        const list = paymentsByInvoice.get(item.linkedInvoiceId) || [];
        list.push(item);
        paymentsByInvoice.set(item.linkedInvoiceId, list);
      }
    }
    return expenses.map(item => {
      if (item.entryType === 'PAYMENT') return item;
      if (item.legacyPaid) {
        return {
          ...item,
          entryType: 'INVOICE' as const,
          invoiceDate: item.invoiceDate || item.date,
          paymentDate: item.paymentDate || item.date,
          status: 'PAID' as const,
        };
      }
      const linked = paymentsByInvoice.get(item.id) || [];
      if (linked.length === 0) {
        return {
          ...item,
          entryType: 'INVOICE' as const,
          invoiceDate: item.invoiceDate || item.date,
          paymentDate: '',
          status: 'UNPAID' as const,
        };
      }
      const paidSum = linked.reduce((s, p) => s + (Number(p.amount) || 0), 0);
      const latestDate = linked
        .map(p => p.paymentDate || p.date)
        .filter(Boolean)
        .sort()
        .pop() || '';
      const status = paidSum >= (Number(item.amount) || 0) - 0.01 ? 'PAID' : 'PARTIAL';
      return {
        ...item,
        entryType: 'INVOICE' as const,
        invoiceDate: item.invoiceDate || item.date,
        paymentDate: latestDate,
        status: status as 'PAID' | 'PARTIAL',
      };
    });
  },

  getExpenses: (): Expense[] => getStorage<Expense[]>(STORAGE_KEYS.EXPENSES, []),

  addExpense: (expense: Omit<Expense, 'id'>) => {
    const expenses = getStorage<Expense[]>(STORAGE_KEYS.EXPENSES, []);
    const prevMap = new Map(expenses.map(e => [e.id, e]));
    const newExpense: Expense = {
      ...expense,
      id: generateId(),
      entryType: expense.entryType || 'INVOICE',
    };
    const next = db.recalculateExpenseInvoiceStatuses([...expenses, newExpense]);
    localStorage.setItem(STORAGE_KEYS.EXPENSES, JSON.stringify(next));
    notifyListeners();
    if (!isElectron) {
      const changedItems = next.filter(item => {
        const prev = prevMap.get(item.id);
        return !prev || prev.status !== item.status || prev.paymentDate !== item.paymentDate;
      });
      if (changedItems.length > 0) {
        beginLocalWrite();
        fetchWithAuth('/api/expenses/upsert', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ items: changedItems })
        })
          .then(async resp => {
            if (!resp.ok) {
              console.error('Gider ekleme hatası:', resp.status, await resp.text().catch(() => ''));
              await db.initData(true);
            }
          })
          .catch(async err => {
            console.error('Gider ekleme ağ hatası:', err);
            await db.initData(true);
          })
          .finally(() => endLocalWrite());
      }
    }
    return next.find(e => e.id === newExpense.id) || newExpense;
  },

  updateExpense: (updated: Expense) => {
    const expenses = getStorage<Expense[]>(STORAGE_KEYS.EXPENSES, []);
    const prevMap = new Map(expenses.map(e => [e.id, e]));
    const mapped = expenses.map(e => e.id === updated.id ? { ...e, ...updated } : e);
    const next = db.recalculateExpenseInvoiceStatuses(mapped);
    localStorage.setItem(STORAGE_KEYS.EXPENSES, JSON.stringify(next));
    notifyListeners();
    if (!isElectron) {
      const changedItems = next.filter(item => {
        if (item.id === updated.id) return true;
        const prev = prevMap.get(item.id);
        return !prev || prev.status !== item.status || prev.paymentDate !== item.paymentDate;
      });
      if (changedItems.length > 0) {
        beginLocalWrite();
        fetchWithAuth('/api/expenses/upsert', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ items: changedItems })
        })
          .then(async resp => {
            if (!resp.ok) {
              console.error('Gider güncelleme hatası:', resp.status, await resp.text().catch(() => ''));
              await db.initData(true);
            }
          })
          .catch(async err => {
            console.error('Gider güncelleme ağ hatası:', err);
            await db.initData(true);
          })
          .finally(() => endLocalWrite());
      }
    }
    return next.find(e => e.id === updated.id) || updated;
  },

  deleteExpense: (id: string) => {
    const expenses = getStorage<Expense[]>(STORAGE_KEYS.EXPENSES, []);
    const prevMap = new Map(expenses.map(e => [e.id, e]));
    const remaining = db.recalculateExpenseInvoiceStatuses(expenses.filter(e => e.id !== id));
    localStorage.setItem(STORAGE_KEYS.EXPENSES, JSON.stringify(remaining));
    notifyListeners();
    if (!isElectron) {
      beginLocalWrite();
      const changedInvoices = remaining.filter(item => {
        const prev = prevMap.get(item.id);
        return prev && (prev.status !== item.status || prev.paymentDate !== item.paymentDate);
      });
      (async () => {
        try {
          const delResp = await fetchWithAuth('/api/expenses/delete', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id })
          });
          if (!delResp.ok) {
            console.error('Gider silme hatası:', delResp.status, await delResp.text().catch(() => ''));
            await db.initData(true);
            return;
          }
          if (changedInvoices.length > 0) {
            const upResp = await fetchWithAuth('/api/expenses/upsert', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ items: changedInvoices })
            });
            if (!upResp.ok) {
              console.error('Gider durum senkron hatası:', upResp.status, await upResp.text().catch(() => ''));
              await db.initData(true);
            }
          }
        } catch (err) {
          console.error('Gider silme ağ hatası:', err);
          await db.initData(true);
        } finally {
          endLocalWrite();
        }
      })();
    }
  },

  getPreparationItems: (): PreparationItem[] => getStorage<PreparationItem[]>(STORAGE_KEYS.PREPARATION, []),
  
  savePreparationItems: (items: PreparationItem[]) => { setStorage(STORAGE_KEYS.PREPARATION, items); },

  upsertPreparationItems: async (itemsToUpsert: PreparationItem[]): Promise<boolean> => {
    if (!itemsToUpsert || itemsToUpsert.length === 0) return true;
    beginLocalWrite();
    try {
      const resp = await fetchWithAuth('/api/preparation/upsert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: itemsToUpsert })
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data?.success) {
        throw new Error(data?.error || 'Hazırlık verisi sunucuya kaydedilemedi.');
      }
      const current = getStorage<PreparationItem[]>(STORAGE_KEYS.PREPARATION, []);
      const map = new Map<string, PreparationItem>();
      current.forEach(it => { if (it?.firmId) map.set(it.firmId, it); });
      itemsToUpsert.forEach(it => { if (it?.firmId) map.set(it.firmId, it); });
      localStorage.setItem(STORAGE_KEYS.PREPARATION, JSON.stringify(Array.from(map.values())));
      notifyListeners();
      return true;
    } finally {
      endLocalWrite();
    }
  },

  getExternalHealthServices: () => getStorage<any[]>(STORAGE_KEYS.EXTERNAL_HEALTH, []),

  markExternalHealthServicesAsBilled: (ids: string[]) => {
      const services = getStorage<any[]>(STORAGE_KEYS.EXTERNAL_HEALTH, []);
      const updated = services.map(s => ids.includes(s.id) ? { ...s, isBilled: true } : s);
      localStorage.setItem(STORAGE_KEYS.EXTERNAL_HEALTH, JSON.stringify(updated));
      notifyListeners();
      if (!isElectron) {
        beginLocalWrite();
        fetchWithAuth('/api/external-health/bill', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ids, isBilled: true })
        })
          .then(async resp => {
            if (!resp.ok) {
              console.error('Sağlık faturalandı işaretleme hatası:', resp.status, await resp.text().catch(() => ''));
              await db.initData(true);
            }
          })
          .catch(async err => {
            console.error('Sağlık faturalandı ağ hatası:', err);
            await db.initData(true);
          })
          .finally(() => endLocalWrite());
      }
  },

  markExternalHealthServicesAsUnbilled: (ids: string[]) => {
      const services = getStorage<any[]>(STORAGE_KEYS.EXTERNAL_HEALTH, []);
      const updated = services.map(s => ids.includes(s.id) ? { ...s, isBilled: false } : s);
      localStorage.setItem(STORAGE_KEYS.EXTERNAL_HEALTH, JSON.stringify(updated));
      notifyListeners();
      if (!isElectron) {
        beginLocalWrite();
        fetchWithAuth('/api/external-health/bill', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ids, isBilled: false })
        })
          .then(async resp => {
            if (!resp.ok) {
              console.error('Sağlık fatura geri alma hatası:', resp.status, await resp.text().catch(() => ''));
              await db.initData(true);
            }
          })
          .catch(async err => {
            console.error('Sağlık fatura geri alma ağ hatası:', err);
            await db.initData(true);
          })
          .finally(() => endLocalWrite());
      }
  },

  getStats: () => {
    const transactions = getStorage<Transaction[]>(STORAGE_KEYS.TRANSACTIONS, []).filter(t => (t.status || 'APPROVED') === 'APPROVED');
    const billed = transactions.filter(t => t.type === TransactionType.INVOICE).reduce((sum, t) => sum + t.debt, 0);
    const collected = transactions.filter(t => t.type === TransactionType.PAYMENT).reduce((sum, t) => sum + t.credit, 0);
    const expenses = getStorage<Expense[]>(STORAGE_KEYS.EXPENSES, []).filter(e => e.entryType !== 'PAYMENT').reduce((sum, e) => sum + e.amount, 0);
    return { 
        totalBilled: billed, 
        totalCollected: collected, 
        balance: billed - collected,
        totalExpenses: expenses,
        netProfit: collected - expenses
    };
  },

  getGlobalSettings: (): GlobalSettings => getStorage<GlobalSettings>(STORAGE_KEYS.GLOBAL_SETTINGS, {
      expertPercentage: 60, 
      doctorPercentage: 40, 
      vatRateExpert: 20, 
      vatRateDoctor: 10, 
      vatRateHealth: 10, 
      reportEmail: '', 
      bankInfo: '',
      simpleDebtMode: false // Varsayılan kapalı
  }),

  saveGlobalSettings: (settings: GlobalSettings) => { setStorage(STORAGE_KEYS.GLOBAL_SETTINGS, settings); },

  // --- İGNORLANAN (BİR DAHA SORULMAYACAK) SGK NUMARALARI ---
  getIgnoredSgkNumbers: (): string[] => {
      const settings = db.getGlobalSettings();
      return Array.isArray(settings.ignoredSgkNumbers) ? settings.ignoredSgkNumbers : [];
  },

  addIgnoredSgkNumber: (sgk: string) => {
      const clean = String(sgk || '').replace(/\D/g, '');
      if (!clean) return;
      const settings = db.getGlobalSettings();
      const current = Array.isArray(settings.ignoredSgkNumbers) ? [...settings.ignoredSgkNumbers] : [];
      if (!current.includes(clean)) {
          current.push(clean);
          settings.ignoredSgkNumbers = current;
          db.saveGlobalSettings(settings);
      }
  },

  // --- DİNAMİK FİRMA GRUPLARI YÖNETİMİ ---
  getFirmGroups: (): string[] => {
      const settings = db.getGlobalSettings();
      if (settings.firmGroups && Array.isArray(settings.firmGroups) && settings.firmGroups.length > 0) {
          return settings.firmGroups;
      }
      return ['Grup 1', 'Grup 2'];
  },

  saveFirmGroups: (groups: string[]) => {
      const settings = db.getGlobalSettings();
      settings.firmGroups = groups;
      db.saveGlobalSettings(settings);
  },

  addFirmGroup: (groupName: string): string[] => {
      const trimmed = groupName.trim();
      if (!trimmed) return db.getFirmGroups();
      const current = db.getFirmGroups();
      if (!current.includes(trimmed)) {
          const updated = [...current, trimmed];
          db.saveFirmGroups(updated);
          return updated;
      }
      return current;
  },

  deleteFirmGroup: (groupName: string): string[] => {
      let current = db.getFirmGroups();
      current = current.filter(g => g !== groupName);
      if (current.length === 0) current = ['Grup 1'];
      db.saveFirmGroups(current);

      const firms = db.getFirms();
      let changed = false;
      const updatedFirms = firms.map(f => {
          if (f.group === groupName) {
              changed = true;
              return { ...f, group: undefined };
          }
          return f;
      });
      if (changed) db.saveFirms(updatedFirms);
      return current;
  },

  renameFirmGroup: (oldName: string, newName: string): string[] => {
      const trimmed = newName.trim();
      if (!trimmed || oldName === trimmed) return db.getFirmGroups();
      const current = db.getFirmGroups();
      const updated = current.map(g => g === oldName ? trimmed : g);
      db.saveFirmGroups(updated);

      const firms = db.getFirms();
      let changed = false;
      const updatedFirms = firms.map(f => {
          if (f.group === oldName) {
              changed = true;
              return { ...f, group: trimmed };
          }
          return f;
      });
      if (changed) db.saveFirms(updatedFirms);
      return updated;
  },

  assignFirmsToGroup: (firmIds: string[], groupName: string) => {
      const firms = db.getFirms();
      const targetGroup = groupName ? groupName.trim() : undefined;
      const updatedFirms = firms.map(f => {
          if (firmIds.includes(f.id)) {
              return { ...f, group: targetGroup || undefined };
          }
          return f;
      });
      db.saveFirms(updatedFirms);
  },

  getFullBackup: () => ({
      firms: getStorage(STORAGE_KEYS.FIRMS, []),
      transactions: getStorage(STORAGE_KEYS.TRANSACTIONS, []),
      preparation: getStorage(STORAGE_KEYS.PREPARATION, []),
      globalSettings: getStorage(STORAGE_KEYS.GLOBAL_SETTINGS, {}),
      expenseCategories: getStorage(STORAGE_KEYS.EXPENSE_CATEGORIES, []),
      expenses: getStorage(STORAGE_KEYS.EXPENSES, []),
      backupDate: new Date().toISOString(),
      version: '2.2.0'
  }),

  restoreBackup: (data: any) => {
    try {
      if (data.firms) setStorage(STORAGE_KEYS.FIRMS, data.firms);
      if (data.transactions) setStorage(STORAGE_KEYS.TRANSACTIONS, data.transactions);
      if (data.preparation) setStorage(STORAGE_KEYS.PREPARATION, data.preparation);
      if (data.globalSettings) setStorage(STORAGE_KEYS.GLOBAL_SETTINGS, data.globalSettings);
      if (data.expenseCategories) setStorage(STORAGE_KEYS.EXPENSE_CATEGORIES, data.expenseCategories);
      if (data.expenses) setStorage(STORAGE_KEYS.EXPENSES, data.expenses);
      persistData(); 
      return true;
    } catch (e) { return false; }
  },

  getDbPath: () => 'db/database.sqlite',
  
  getLocalIpAddress: () => {
      return 'localhost';
  },

  bulkImportFirms: (data: any[]) => {
    const currentFirms = getStorage<Firm[]>(STORAGE_KEYS.FIRMS, []);
    const currentTrans = getStorage<Transaction[]>(STORAGE_KEYS.TRANSACTIONS, []);
    let newFirmsCount = 0;
    let newTransCount = 0;

    data.forEach(row => {
      const name = row['Firma Adı'] || row['name'];
      if (!name) return;
      if (currentFirms.some(f => f.name.toLowerCase() === name.toLowerCase())) return;
      const newId = generateId();
      const newFirm: Firm = {
        id: newId,
        name: name,
        basePersonLimit: Number(row['Taban Kişi']) || 10,
        baseFee: Number(row['Taban Ücret']) || 1000,
        extraPersonFee: Number(row['Ekstra Kişi Ücreti']) || 50,
        expertPercentage: Number(row['Uzman %']) || 60,
        doctorPercentage: Number(row['Doktor %']) || 40,
        defaultInvoiceType: row['Fatura Tipi'] === 'E-Arşiv' ? InvoiceType.E_ARSIV : InvoiceType.E_FATURA,
        pricingModel: row['Fiyatlandırma Modeli'] || 'STANDART',
        tolerancePercentage: Number(row['Tolerans (%)']) || 0,
        isKdvExcluded: row['Fiyatlar KDV Hariç mi?'] === 'Evet'
      };
      currentFirms.push(newFirm);
      newFirmsCount++;
      const openingBalance = Number(row['Başlangıç Borcu']) || 0;
      if (openingBalance > 0) {
        currentTrans.push({
          id: generateId(), firmId: newId, date: new Date().toISOString(), type: TransactionType.INVOICE, description: 'Açılış Devir Bakiyesi', debt: openingBalance, credit: 0, month: new Date().getMonth() + 1, year: new Date().getFullYear(), status: 'APPROVED', invoiceType: newFirm.defaultInvoiceType
        });
        newTransCount++;
      }
    });
    setStorage(STORAGE_KEYS.FIRMS, currentFirms);
    setStorage(STORAGE_KEYS.TRANSACTIONS, currentTrans);
    return { newFirmsCount, newTransCount };
  },

  bulkUpdatePricing: (generalData: any[], tierData: any[]) => {
      const currentFirms = getStorage<Firm[]>(STORAGE_KEYS.FIRMS, []);
      let updatedCount = 0;

      generalData.forEach(row => {
          const id = row['ID (DOKUNMAYIN)'];
          if (!id) return;
          const firmIndex = currentFirms.findIndex(f => f.id === id);
          if (firmIndex !== -1) {
              currentFirms[firmIndex].baseFee = Number(row['Taban Ücret']) || 0;
              currentFirms[firmIndex].basePersonLimit = Number(row['Taban Kişi Limiti']) || 0;
              currentFirms[firmIndex].extraPersonFee = Number(row['Ekstra Kişi Ücreti']) || 0;
              currentFirms[firmIndex].yearlyFee = Number(row['Yıllık İşlem Ücreti']) || 0;
              currentFirms[firmIndex].pricingModel = row['Model (STANDART/KADEMELI)'] || currentFirms[firmIndex].pricingModel;
              currentFirms[firmIndex].tolerancePercentage = Number(row['Tolerans (%)']) || 0;
              currentFirms[firmIndex].tiers = [];
              updatedCount++;
          }
      });

      if (tierData && tierData.length > 0) {
          tierData.forEach(row => {
              const id = row['Firma ID (DOKUNMAYIN)'];
              if (!id) return;
              const firm = currentFirms.find(f => f.id === id);
              if (firm) {
                  const newTier: PricingTier = { min: Number(row['Min Kişi']) || 0, max: Number(row['Max Kişi']) || 0, price: Number(row['Fiyat']) || 0 };
                  if (!firm.tiers) firm.tiers = [];
                  firm.tiers.push(newTier);
              }
          });
      }
      setStorage(STORAGE_KEYS.FIRMS, currentFirms);
      return updatedCount;
  },
  
  factoryReset: () => {
      localStorage.clear();
      // Browser modunda sunucuya da temizlik isteği atılabilir ama şimdilik manuel sync yeterli
      notifyListeners();
  },

  clearAllTransactions: () => { setStorage(STORAGE_KEYS.TRANSACTIONS, []); },

  getCloudUrl: () => {
    return getStorage<string>(STORAGE_KEYS.CLOUD_CONFIG, '');
  },

  saveCloudUrl: (url: string) => {
    setStorage(STORAGE_KEYS.CLOUD_CONFIG, url);
  },

  // --- KULLANICI YÖNETİMİ METOTLARI ---
  getCurrentUser: (): { username: string; role: 'admin' | 'user' } => {
    return {
      username: localStorage.getItem('auth_username') || 'admin',
      role: (localStorage.getItem('auth_role') as 'admin' | 'user') || 'admin'
    };
  },

  getMe: async (): Promise<AppUser> => {
    const res = await fetchWithAuth('/api/me');
    return await res.json();
  },

  changeMyCredentials: async (creds: { currentPassword: string; newUsername?: string; newPassword?: string }) => {
    const res = await fetchWithAuth('/api/users/change-credentials', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(creds)
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Bilgiler güncellenemedi.');
    if (data.token) localStorage.setItem('auth_token', data.token);
    if (data.username) localStorage.setItem('auth_username', data.username);
    if (data.role) localStorage.setItem('auth_role', data.role);
    window.dispatchEvent(new CustomEvent('auth_user_updated', { detail: { username: data.username, role: data.role } }));
    return data;
  },

  getUsers: async (): Promise<AppUser[]> => {
    const res = await fetchWithAuth('/api/users');
    return await res.json();
  },

  createUser: async (userData: { username: string; password: string; role: 'admin' | 'user'; phone: string; twoFactorEnabled?: boolean }): Promise<any> => {
    const res = await fetchWithAuth('/api/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(userData)
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Kullanıcı eklenemedi.');
    return data;
  },

  updateUser: async (id: number | string, userData: { username?: string; password?: string; role?: 'admin' | 'user'; phone?: string; twoFactorEnabled?: boolean }): Promise<any> => {
    const res = await fetchWithAuth(`/api/users/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(userData)
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Kullanıcı güncellenemedi.');
    return data;
  },

  resendLoginWaOtp: async (tempToken: string): Promise<{ success: boolean; maskedPhone?: string; message?: string }> => {
    const res = await fetch('/api/login/resend-wa-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tempToken })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Onay kodu tekrar gönderilemedi.');
    return data;
  },

  requestActionOtp: async (actionType: 'FACTORY_RESET' | 'CLEAR_TRANSACTIONS' | 'DELETE_DATA', reasonDetail: string): Promise<{ success: boolean; actionId: string; maskedPhone: string; message: string }> => {
    const res = await fetchWithAuth('/api/security/request-action-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ actionType, reasonDetail })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Yetkili onay kodu gönderilemedi.');
    return data;
  },

  verifyActionOtp: async (actionId: string, code: string, actionType: 'FACTORY_RESET' | 'CLEAR_TRANSACTIONS' | 'DELETE_DATA'): Promise<{ success: boolean; otpProofToken: string }> => {
    const res = await fetchWithAuth('/api/security/verify-action-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ actionId, code, actionType })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Onay kodu doğrulanamadı.');
    return data;
  },

  factoryResetWithOtp: async (otpProofToken: string): Promise<{ success: boolean; message?: string }> => {
    const res = await fetchWithAuth('/api/system/factory-reset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ otpProofToken })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Fabrika ayarlarına dönülemedi.');
    localStorage.removeItem(STORAGE_KEYS.FIRMS);
    localStorage.removeItem(STORAGE_KEYS.TRANSACTIONS);
    localStorage.removeItem(STORAGE_KEYS.PREPARATION);
    localStorage.removeItem(STORAGE_KEYS.EXPENSES);
    localStorage.removeItem(STORAGE_KEYS.EXTERNAL_HEALTH);
    notifyListeners();
    return data;
  },

  clearTransactionsWithOtp: async (otpProofToken: string): Promise<{ success: boolean; message?: string }> => {
    const res = await fetchWithAuth('/api/system/clear-transactions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ otpProofToken })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Cari hareketler temizlenemedi.');
    setStorage(STORAGE_KEYS.TRANSACTIONS, []);
    return data;
  },

  deleteUser: async (id: number | string): Promise<any> => {
    const res = await fetchWithAuth(`/api/users/${id}`, {
      method: 'DELETE'
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Kullanıcı silinemedi.');
    return data;
  },

  // --- 2FA (GOOGLE AUTHENTICATOR) METOTLARI ---
  setup2FA: async (): Promise<{ secret: string; otpauthUrl: string; username: string }> => {
    const res = await fetchWithAuth('/api/2fa/setup', { method: 'POST' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '2FA kurulumu başlatılamadı.');
    return data;
  },

  verifyAndEnable2FA: async (secret: string, code: string): Promise<any> => {
    const res = await fetchWithAuth('/api/2fa/verify-and-enable', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ secret, code })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '2FA doğrulanamadı.');
    return data;
  },

  disable2FA: async (currentPassword: string): Promise<any> => {
    const res = await fetchWithAuth('/api/2fa/disable', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentPassword })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '2FA devre dışı bırakılamadı.');
    return data;
  },

  resetUser2FA: async (userId: number | string): Promise<any> => {
    const res = await fetchWithAuth(`/api/users/${userId}/reset-2fa`, {
      method: 'POST'
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '2FA sıfırlanamadı.');
    return data;
  },

  loginWith2FA: async (tempToken: string, code: string): Promise<{ token: string; username: string; role: string }> => {
    const res = await fetch('/api/login/2fa', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tempToken, code })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Doğrulama başarısız.');
    return data;
  },

  // --- TELEGRAM BOT YÖNETİM METOTLARI ---
  getTelegramConfig: async (): Promise<TelegramConfig> => {
    const res = await fetchWithAuth('/api/telegram/config');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Telegram ayarları alınamadı.');
    return data;
  },

  saveTelegramConfig: async (config: { token?: string; isActive: boolean }): Promise<{ success: boolean; isActive: boolean; botUsername: string; message: string }> => {
    const res = await fetchWithAuth('/api/telegram/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(config)
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Telegram ayarları kaydedilemedi.');
    return data;
  },

  testTelegramBot: async (token?: string): Promise<{ success: boolean; bot?: { id: number; username: string; first_name: string } }> => {
    const res = await fetchWithAuth('/api/telegram/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Bot testi başarısız.');
    return data;
  },

  addTelegramUser: async (telegramId: string, name: string): Promise<{ success: boolean; user: TelegramAllowedUser }> => {
    const res = await fetchWithAuth('/api/telegram/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ telegramId, name })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Yetkili eklenemedi.');
    return data;
  },

  deleteTelegramUser: async (id: number | string): Promise<{ success: boolean; message: string }> => {
    const res = await fetchWithAuth(`/api/telegram/users/${id}`, {
      method: 'DELETE'
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Yetkili silinemedi.');
    return data;
  },

  // --- CARİ MUTABAKAT & WHATSAPP METOTLARI ---
  getWhatsAppStatus: async (): Promise<WhatsAppStatus> => {
    const res = await fetchWithAuth('/api/whatsapp/status');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'WhatsApp durumu alınamadı.');
    return data;
  },

  restartWhatsApp: async (): Promise<{ success: boolean }> => {
    const res = await fetchWithAuth('/api/whatsapp/restart', { method: 'POST' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'WhatsApp yeniden başlatılamadı.');
    return data;
  },

  disconnectWhatsApp: async (): Promise<{ success: boolean }> => {
    const res = await fetchWithAuth('/api/whatsapp/disconnect', { method: 'POST' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'WhatsApp bağlantısı kesilemedi.');
    return data;
  },

  // WhatsApp Inbox (Müşteri Gelen Yanıtları) Metotları
  getWhatsAppInbox: async (params?: { search?: string; filter?: string }): Promise<{ threads: WhatsAppInboxThread[] }> => {
    let url = '/api/whatsapp/inbox';
    const q = new URLSearchParams();
    if (params?.search) q.append('search', params.search);
    if (params?.filter) q.append('filter', params.filter);
    const qs = q.toString();
    if (qs) url += `?${qs}`;
    const res = await fetchWithAuth(url);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'WhatsApp gelen kutusu alınamadı.');
    return data;
  },

  getWhatsAppThread: async (phone: string): Promise<{ messages: WhatsAppInboxMessage[] }> => {
    const res = await fetchWithAuth(`/api/whatsapp/thread/${encodeURIComponent(phone)}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Mesaj geçmişi alınamadı.');
    return data;
  },

  sendWhatsAppMessage: async (payload: { phone: string; message: string; firmId?: string; firmName?: string }): Promise<{ success: boolean; message: WhatsAppInboxMessage }> => {
    const res = await fetchWithAuth('/api/whatsapp/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Mesaj gönderilemedi.');
    return data;
  },

  markWhatsAppThreadRead: async (phone: string): Promise<{ success: boolean }> => {
    const res = await fetchWithAuth('/api/whatsapp/mark-read', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Okundu işaretlenemedi.');
    return data;
  },

  getWhatsAppUnreadCount: async (): Promise<{ unreadCount: number }> => {
    try {
      const res = await fetchWithAuth('/api/whatsapp/unread-count');
      const data = await res.json();
      if (!res.ok) return { unreadCount: 0 };
      return data;
    } catch (_) {
      return { unreadCount: 0 };
    }
  },

  getReconciliations: async (period: string): Promise<{ items: ReconciliationItem[]; stats: ReconciliationStats; pendingItems?: ReconciliationItem[]; approvedItems?: ReconciliationItem[]; disputedItems?: ReconciliationItem[] }> => {
    const res = await fetchWithAuth(`/api/reconciliation/data?period=${encodeURIComponent(period)}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Mutabakat verileri alınamadı.');
    return data;
  },

  prepareReconciliations: async (period: string): Promise<{ success: boolean; count: number }> => {
    const res = await fetchWithAuth('/api/reconciliation/prepare', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ period })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Mutabakat listesi hazırlanamadı.');
    return data;
  },

  sendReconciliationBatch: async (period: string, firmIds?: string[], stage: ReconciliationStage = 'INITIAL', force = false): Promise<{ success?: boolean; total?: number; message?: string; isTooEarly?: boolean; warning?: string; recommendedDate?: string; canForce?: boolean }> => {
    const res = await fetchWithAuth('/api/reconciliation/send-batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ period, firmIds, stage, force })
    });
    const data = await res.json();
    if (!res.ok) {
      if (data.isTooEarly) return data;
      throw new Error(data.error || 'Toplu gönderim başlatılamadı.');
    }
    return data;
  },

  sendReconciliationSingle: async (reconciliationId: string, stage: ReconciliationStage = 'INITIAL', force = false): Promise<{ success?: boolean; message?: string; isTooEarly?: boolean; warning?: string; recommendedDate?: string; canForce?: boolean }> => {
    const res = await fetchWithAuth('/api/reconciliation/send-single', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reconciliationId, stage, force })
    });
    const data = await res.json();
    if (!res.ok) {
      if (data.isTooEarly) return data;
      throw new Error(data.error || 'Mesaj gönderilemedi.');
    }
    return data;
  },

  remindPendingReconciliations: async (reconciliationIds?: string[], minDays?: number, stage: ReconciliationStage = 'REMINDER_1'): Promise<{ success: boolean; totalEligible: number; message: string }> => {
    const res = await fetchWithAuth('/api/reconciliation/remind-pending', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reconciliationIds, minDays, stage })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Hatırlatma gönderilemedi.');
    return data;
  },

  getReconciliationSchedules: async (year?: number): Promise<{ year: number; schedules: QuarterScheduleInfo[] }> => {
    const url = year ? `/api/reconciliation/schedules?year=${year}` : '/api/reconciliation/schedules';
    const res = await fetchWithAuth(url);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Takvim alınamadı.');
    return data;
  },

  getTemplatePreview: async (stage: ReconciliationStage, period?: string): Promise<{ stage: string; period: string; emailSubject: string; whatsappCaption: string }> => {
    const params = new URLSearchParams();
    params.append('stage', stage);
    if (period) params.append('period', period);
    const res = await fetchWithAuth(`/api/reconciliation/template-preview?${params.toString()}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Şablon önizleme alınamadı.');
    return data;
  },

  downloadReconciliationZip: async (period?: string, status: string = 'APPROVED') => {
    const params = new URLSearchParams();
    if (period) params.append('period', period);
    if (status) params.append('status', status);
    const res = await fetchWithAuth(`/api/reconciliation/export-zip?${params.toString()}`);
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: 'ZIP arşivi indirilemedi.' }));
      throw new Error(err.error || 'ZIP arşivi indirilemedi.');
    }
    const blob = await res.blob();
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Onayli_Mutabakatlar_${period || 'Tumu'}_${new Date().toISOString().slice(0, 10)}.zip`;
    document.body.appendChild(a);
    a.click();
    window.URL.revokeObjectURL(url);
    document.body.removeChild(a);
  },

  updateFirmPhone: async (firmId: string, phone: string): Promise<{ success: boolean }> => {
    const res = await fetchWithAuth('/api/reconciliation/update-phone', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ firmId, phone })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Telefon numarası güncellenemedi.');
    return data;
  },

  updateReconciliationContact: async (firmId: string, phone: string, email: string): Promise<{ success: boolean; message?: string }> => {
    const res = await fetchWithAuth('/api/reconciliation/update-contact', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ firmId, phone, email })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'İletişim bilgileri güncellenemedi.');
    return data;
  },

  bulkUpdateReconciliationContacts: async (updates: { firmId: string; phone: string; email: string }[]): Promise<{ success: boolean; updatedCount: number; message?: string }> => {
    const res = await fetchWithAuth('/api/reconciliation/bulk-update-contacts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ updates })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Toplu iletişim bilgileri güncellenemedi.');
    return data;
  },

  sendQuote: async (payload: {
    firmId: string;
    firmName: string;
    phone?: string;
    email?: string;
    channel: 'whatsapp' | 'email' | 'both';
    subject?: string;
    message?: string;
    pdfBase64: string;
    fileName: string;
    saveContactToFirm?: boolean;
  }): Promise<{ success: boolean; sentChannels: string[]; errors?: string[]; message?: string }> => {
    const res = await fetchWithAuth('/api/quotes/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Teklif gönderilemedi.');
    return data;
  },

  syncFirmPassiveToTetkik: async (firmId: string, firmName: string, isPassive: boolean): Promise<void> => {
    try {
      await fetchWithAuth('/api/firms/sync-passive', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ firmId, firmName, isPassive })
      });
    } catch (_) {}
  },

  getSmtpConfig: async (): Promise<SmtpConfig> => {
    const res = await fetchWithAuth('/api/smtp/config');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'SMTP ayarları alınamadı.');
    return data;
  },

  saveSmtpConfig: async (config: SmtpConfig): Promise<{ success: boolean; message: string }> => {
    const res = await fetchWithAuth('/api/smtp/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(config)
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'SMTP ayarları kaydedilemedi.');
    return data;
  },

  sendTestEmail: async (toEmail: string): Promise<{ success: boolean; message: string }> => {
    const res = await fetchWithAuth('/api/smtp/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ toEmail })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Test e-postası gönderilemedi.');
    return data;
  },

  resetReconciliationStatus: async (id: string): Promise<{ success: boolean }> => {
    const res = await fetchWithAuth(`/api/reconciliation/reset/${id}`, {
      method: 'POST'
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Durum sıfırlanamadı.');
    return data;
  },

  resolveDispute: async (payload: {
    id: string;
    resolutionType: 'OURS_CORRECT' | 'CLIENT_CORRECT' | 'CUSTOM' | 'RESEND';
    resolutionNote?: string;
    createAdjustmentTransaction?: boolean;
    newBalance?: number | null;
  }): Promise<{ success: boolean; message: string }> => {
    const res = await fetchWithAuth('/api/reconciliation/resolve-dispute', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'İtiraz çözümlenemedi.');
    return data;
  },

  getReconciliationSettings: async (): Promise<{ managerPhone: string }> => {
    const res = await fetchWithAuth('/api/reconciliation/settings');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Ayarlar alınamadı.');
    return data;
  },

  saveReconciliationSettings: async (managerPhone: string): Promise<{ success: boolean; managerPhone: string }> => {
    const res = await fetchWithAuth('/api/reconciliation/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ managerPhone })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Ayarlar kaydedilemedi.');
    try {
      const currentSettings = getStorage<any>(STORAGE_KEYS.GLOBAL_SETTINGS, {});
      currentSettings.managerPhone = data.managerPhone ?? managerPhone;
      currentSettings.reconciliationManagerPhone = data.managerPhone ?? managerPhone;
      localStorage.setItem(STORAGE_KEYS.GLOBAL_SETTINGS, JSON.stringify(currentSettings));
      notifyListeners();
    } catch (_) {}
    return data;
  },

  testManagerNotification: async (managerPhone?: string): Promise<{ success: boolean; message: string }> => {
    const res = await fetchWithAuth('/api/reconciliation/test-manager-notification', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ managerPhone })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Test bildirimi gönderilemedi.');
    return data;
  },

  getAutopilotStatus: async (): Promise<AutopilotStatus> => {
    const res = await fetchWithAuth('/api/reconciliation/autopilot-status');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Otopilot durumu alınamadı.');
    return data;
  },

  runAutopilotCheckNow: async (force: boolean = false): Promise<{ success: boolean; skipped?: boolean; autopilotActive?: boolean; message?: string; results?: any }> => {
    const res = await fetchWithAuth('/api/reconciliation/autopilot-run-check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ force })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Otopilot kontrolü çalıştırılamadı.');
    return data;
  },

  toggleAutopilot: async (enabled: boolean): Promise<{ success: boolean; autopilotActive: boolean; message?: string }> => {
    const res = await fetchWithAuth('/api/reconciliation/autopilot-toggle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Otomatik gönderim durumu değiştirilemedi.');
    return data;
  },

  saveReconciliationSchedules: async (
    schedules: Record<'Q1' | 'Q2' | 'Q3' | 'Q4', { initial: string; reminder1: string; reminder2: string; reminder3: string }> | null,
    reset = false,
    year?: number
  ): Promise<{ success: boolean; year: number; schedules: QuarterScheduleInfo[]; customSchedules: Record<'Q1' | 'Q2' | 'Q3' | 'Q4', { initial: string; reminder1: string; reminder2: string; reminder3: string }> | null; message?: string }> => {
    const res = await fetchWithAuth('/api/reconciliation/schedules', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ schedules, reset, year })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Takvim tarihleri kaydedilemedi.');
    return data;
  },

  getLatestBulkJob: async (kind: 'QUOTE' | 'RECONCILIATION'): Promise<{ job: any | null }> => {
    const res = await fetchWithAuth(`/api/bulk-jobs/latest?kind=${encodeURIComponent(kind)}`);
    const data = await res.json().catch(() => ({ job: null }));
    if (!res.ok) throw new Error(data.error || 'Kuyruk durumu alınamadı.');
    return data;
  },

  pauseBulkJob: async (jobId: string): Promise<{ success: boolean; job: any }> => {
    const res = await fetchWithAuth(`/api/bulk-jobs/${encodeURIComponent(jobId)}/pause`, { method: 'POST' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Gönderim durdurulamadı.');
    return data;
  },

  resumeBulkJob: async (jobId: string, retryFailed = true): Promise<{ success: boolean; job: any }> => {
    const res = await fetchWithAuth(`/api/bulk-jobs/${encodeURIComponent(jobId)}/resume`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ retryFailed })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Gönderim devam ettirilemedi.');
    return data;
  },

  clearBulkJob: async (jobId: string): Promise<{ success: boolean }> => {
    const res = await fetchWithAuth(`/api/bulk-jobs/${encodeURIComponent(jobId)}/clear`, { method: 'POST' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Kuyruk temizlenemedi.');
    return data;
  },

  createQuoteBulkQueue: async (title: string, totalCount: number): Promise<{ success: boolean; jobId: string }> => {
    const res = await fetchWithAuth('/api/quotes/bulk-queue/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, totalCount })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Teklif kuyruğu oluşturulamadı.');
    return data;
  },

  appendQuoteBulkQueue: async (jobId: string, items: any[]): Promise<{ success: boolean; added: number; job: any }> => {
    const res = await fetchWithAuth(`/api/quotes/bulk-queue/${encodeURIComponent(jobId)}/append`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Teklifler kuyruğa eklenemedi.');
    return data;
  },

  startQuoteBulkQueue: async (jobId: string): Promise<{ success: boolean; job: any; message?: string }> => {
    const res = await fetchWithAuth(`/api/quotes/bulk-queue/${encodeURIComponent(jobId)}/start`, { method: 'POST' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Arka plan teklif gönderimi başlatılamadı.');
    return data;
  },

  startDirectQuoteBulkQueue: async (payload: {
    title: string;
    quoteYear: number;
    introText: string;
    footerText: string;
    items: Array<{
      firmId: string;
      firmName: string;
      phone: string;
      email: string;
      channel: 'whatsapp' | 'email';
      subject: string;
      message: string;
      fileName: string;
      quote: {
        currentBasePersonLimit: number;
        newBasePersonLimit: number;
        currentBaseFee: number;
        newBaseFee: number;
        currentExtraPersonFee: number;
        newExtraPersonFee: number;
      };
    }>;
  }): Promise<{ success: boolean; jobId: string; job: any; message?: string }> => {
    const res = await fetchWithAuth('/api/quotes/bulk-queue/start-direct', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Toplu teklif kuyruğu başlatılamadı.');
    return data;
  },

  getWaAntiBanSettings: async (): Promise<{
    config: {
      enabled: boolean;
      minDelaySec: number;
      maxDelaySec: number;
      batchSize: number;
      batchPauseMin: number;
      dailyLimit: number;
      workingHoursOnly: boolean;
      workStartHour: number;
      workEndHour: number;
      preferEmailFirst: boolean;
      varyText: boolean;
    };
    todayWaSentCount: number;
    remainingToday: number;
    withinWorkingHours: boolean;
  }> => {
    const res = await fetchWithAuth('/api/whatsapp/antiban-settings');
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Anti-Ban ayarları alınamadı.');
    return data;
  },

  saveWaAntiBanSettings: async (config: any): Promise<{
    success: boolean;
    config: any;
    todayWaSentCount: number;
    remainingToday: number;
    withinWorkingHours: boolean;
    message?: string;
  }> => {
    const res = await fetchWithAuth('/api/whatsapp/antiban-settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ config })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Anti-Ban ayarları kaydedilemedi.');
    return data;
  },

  getWaLoginOtpSetting: async (): Promise<{ enabled: boolean }> => {
    const res = await fetchWithAuth('/api/auth/wa-otp-setting');
    const data = await res.json().catch(() => ({ enabled: true }));
    if (!res.ok) throw new Error(data.error || 'WhatsApp giriş ayarı alınamadı.');
    return data;
  },

  setWaLoginOtpSetting: async (enabled: boolean): Promise<{ success: boolean; enabled: boolean; message?: string }> => {
    const res = await fetchWithAuth('/api/auth/wa-otp-setting', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'WhatsApp giriş ayarı kaydedilemedi.');
    return data;
  }
};
