/* Copyright (c) 2026 Mehmet Emin Sezgin (szgn_emin) <m.e.sezgin04@gmail.com>. Lisans: PolyForm Noncommercial 1.0.0 — Kaynak kod açıktır; yazılı izin olmadan satılamaz, ticari amaçla kullanılamaz veya ücretli bir sisteme dahil edilemez. */

import React, { useEffect, useState } from 'react';
import { HashRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import Sidebar from './components/Sidebar';
import Dashboard from './pages/Dashboard';
import FirmRegistration from './pages/FirmRegistration';
import Preparation from './pages/Preparation';
import Invoices from './pages/Invoices';
import FirmDetails from './pages/FirmDetails';
import Settings from './pages/Settings';
import DebtTracking from './pages/DebtTracking';
import Reconciliation from './pages/Reconciliation';
import Expenses from './pages/Expenses'; // Yeni Sayfa
import Quotes from './pages/Quotes';
import CuttingPortal from './pages/CuttingPortal';
import WhatsAppInbox from './pages/WhatsAppInbox';
import { db } from './services/db';
import { Loader2, Menu, RefreshCw, AlertCircle, LifeBuoy } from 'lucide-react';
import io from 'socket.io-client';
import { SupportModal } from './components/SupportModal';

import Login from './pages/Login';

const App = () => {
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(!!localStorage.getItem('auth_token'));
  const [isInitializing, setIsInitializing] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isSupportOpen, setIsSupportOpen] = useState(false);

  const handleLogin = (token: string) => {
      if (token) localStorage.setItem('auth_token', token);
      setError(null);
      setIsInitializing(true);
      setIsAuthenticated(true);
  };

  const handleLogout = () => {
      localStorage.removeItem('auth_token');
      localStorage.removeItem('auth_username');
      localStorage.removeItem('auth_role');
      setError(null);
      setIsInitializing(false);
      setIsAuthenticated(false);
  };

  const initApp = async () => {
      if (!localStorage.getItem('auth_token')) {
          handleLogout();
          return;
      }
      const hasCachedData = Boolean(
          localStorage.getItem('osgb_firms') && localStorage.getItem('osgb_transactions')
      );
      setError(null);
      if (hasCachedData) {
          // Önbellek varsa sayfayı anında aç, sunucudan arka planda sessizce eşitle
          setIsInitializing(false);
          try {
              const [, me] = await Promise.all([
                  db.initData(true),
                  db.getMe().catch(() => null)
              ]);
              if (me && me.username) {
                  localStorage.setItem('auth_username', me.username);
                  if (me.role) localStorage.setItem('auth_role', me.role);
              }
          } catch (e: any) {
              console.error(e);
              if (e.message === '401' || e.message === '403') {
                  handleLogout();
              }
          }
          return;
      }

      setIsInitializing(true);
      try {
          const [, me] = await Promise.all([
              db.initData(true),
              db.getMe().catch(() => null)
          ]);
          if (me && me.username) {
              localStorage.setItem('auth_username', me.username);
              if (me.role) localStorage.setItem('auth_role', me.role);
          }
          setIsInitializing(false);
      } catch (e: any) {
          console.error(e);
          if (e.message === '401' || e.message === '403') {
              handleLogout();
          } else {
              setError(e.message || "Veritabanına bağlanılamadı.");
          }
          setIsInitializing(false);
      }
  };

  useEffect(() => {
    if (isAuthenticated) {
        initApp();

        // Socket.io for Real-Time Concurrency
        const socketUrl = process.env.NODE_ENV === 'development' ? 'http://localhost:5000' : undefined;
        const socket = io(socketUrl as any);

        // Toplu işlem sırasında ardışık db_updated olaylarını tek istekte birleştir
        let dbSyncTimer: ReturnType<typeof setTimeout> | null = null;
        const scheduleDbSync = () => {
            if (dbSyncTimer) clearTimeout(dbSyncTimer);
            dbSyncTimer = setTimeout(() => {
                db.initData();
            }, 2000);
        };

        socket.on('db_updated', scheduleDbSync);

        socket.on('transaction_approved', ({ id }) => {
           const transactionsStr = localStorage.getItem('osgb_transactions');
           if (transactionsStr) {
               const transactions = JSON.parse(transactionsStr);
               const updated = transactions.map((t: any) => t.id === id ? { ...t, status: 'APPROVED' } : t);
               localStorage.setItem('osgb_transactions', JSON.stringify(updated));
           }
           scheduleDbSync();
        });

        // Listen for global logout event from db.ts
        const handleAuthError = () => handleLogout();
        window.addEventListener('auth_error', handleAuthError);

        const handleOpenSupport = () => setIsSupportOpen(true);
        window.addEventListener('open_support', handleOpenSupport);

        return () => {
            if (dbSyncTimer) clearTimeout(dbSyncTimer);
            socket.disconnect();
            window.removeEventListener('auth_error', handleAuthError);
            window.removeEventListener('open_support', handleOpenSupport);
        };
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated]);

  // Fatura Kesim Terminali (#/kesim): Şifresiz / Operatör PIN ile doğrudan erişim
  const isKesimPath = window.location.hash.startsWith('#/kesim');
  if (isKesimPath) {
    return (
      <Router>
        <Routes>
          <Route path="/kesim" element={<CuttingPortal />} />
          <Route path="*" element={<Navigate to="/kesim" replace />} />
        </Routes>
      </Router>
    );
  }

  if (!isAuthenticated) {
      return <Login onLogin={handleLogin} />;
  }

  if (isInitializing) {
      return (
          <div className="h-screen w-screen bg-slate-950 flex flex-col items-center justify-center text-slate-300 gap-4 p-6 text-center">
              <Loader2 className="w-12 h-12 animate-spin text-blue-500" />
              <p className="animate-pulse">Veriler Yükleniyor...</p>
              <button
                type="button"
                onClick={handleLogout}
                className="mt-2 px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white border border-slate-700 text-xs font-semibold transition-colors"
              >
                Giriş Ekranına Dön
              </button>
          </div>
      );
  }

  if (error) {
      return (
          <div className="h-screen w-screen bg-slate-950 flex flex-col items-center justify-center text-slate-300 gap-6 p-6 text-center">
              <div className="bg-rose-500/10 p-4 rounded-full">
                  <AlertCircle className="w-12 h-12 text-rose-500" />
              </div>
              <div>
                  <h2 className="text-xl font-bold text-white">Bağlantı Hatası</h2>
                  <p className="text-slate-400 mt-2 max-w-md">{error}</p>
                  <p className="text-xs text-slate-600 mt-2">Bilgisayarınızın açık ve uygulamanın çalıştığından emin olun.</p>
              </div>
              <div className="flex items-center gap-3 flex-wrap justify-center">
                <button 
                  onClick={initApp}
                  className="bg-blue-600 hover:bg-blue-700 text-white px-6 py-3 rounded-lg flex items-center gap-2 transition-all"
                >
                    <RefreshCw className="w-4 h-4" />
                    Tekrar Dene
                </button>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 px-6 py-3 rounded-lg transition-all"
                >
                  Giriş Ekranına Dön
                </button>
              </div>
          </div>
      );
  }

  return (
    <Router>
      <div className="flex h-screen bg-slate-950 text-slate-200 font-sans relative overflow-hidden">
        
        {/* Sidebar */}
        <Sidebar isOpen={isSidebarOpen} onClose={() => setIsSidebarOpen(false)} />

        {/* Main Content */}
        <main className="flex-1 flex flex-col h-full relative w-full transition-all duration-300 min-w-0">
          
          {/* Mobil Header */}
          <div className="md:hidden bg-slate-900 border-b border-slate-800 p-4 flex items-center justify-between sticky top-0 z-30">
             <div className="flex items-center gap-3">
                <button onClick={() => setIsSidebarOpen(true)} className="text-slate-300 hover:text-white">
                  <Menu className="w-6 h-6" />
                </button>
                <span className="font-bold text-white tracking-wider flex items-center gap-2">
                   <span className="text-blue-500">OSGB</span> PRO
                </span>
             </div>
             <button 
               onClick={() => setIsSupportOpen(true)}
               className="flex items-center gap-1.5 text-xs text-slate-300 bg-slate-800 hover:bg-slate-700 px-2.5 py-1.5 rounded-lg border border-slate-700 transition-colors"
               title="Destek & İletişim"
             >
                <LifeBuoy className="w-4 h-4 text-blue-400" />
                <span>Destek</span>
             </button>
          </div>

          <div className="flex-1 overflow-auto p-4 md:p-8">
            <div className="max-w-7xl mx-auto h-full pb-20 md:pb-0">
              <Routes>
                <Route path="/" element={<Dashboard />} />
                <Route path="/firms" element={<FirmRegistration />} />
                <Route path="/tetkik-mapping" element={<Navigate to="/prepare" replace />} />
                <Route path="/prepare" element={<Preparation />} />
                <Route path="/invoices" element={<Invoices />} />
                <Route path="/expenses" element={<Expenses />} />
                <Route path="/details" element={<FirmDetails />} />
                <Route path="/settings" element={<Settings />} />
                <Route path="/debt-tracking" element={<DebtTracking />} />
                <Route path="/mutabakat" element={<Reconciliation />} />
                <Route path="/whatsapp-inbox" element={<WhatsAppInbox />} />
                <Route path="/support" element={<Navigate to="/" replace />} />
                <Route path="/quotes" element={<Quotes />} />
                <Route path="/kesim" element={<CuttingPortal />} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </div>
          </div>
        </main>

        {/* Destek & İletişim Popup Modalı */}
        <SupportModal isOpen={isSupportOpen} onClose={() => setIsSupportOpen(false)} />
      </div>
    </Router>
  );
};

export default App;
