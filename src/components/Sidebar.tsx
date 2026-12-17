/* Copyright (c) 2026 Mehmet Emin Sezgin (szgn_emin) <m.e.sezgin04@gmail.com>. Lisans: PolyForm Noncommercial 1.0.0 — Kaynak kod açıktır; yazılı izin olmadan satılamaz, ticari amaçla kullanılamaz veya ücretli bir sisteme dahil edilemez. */

import React, { useState, useEffect } from 'react';
import { NavLink } from 'react-router-dom';
import { LayoutDashboard, Building2, Calculator, Receipt, FileText, Settings, TrendingDown, LifeBuoy, X, Wallet, LogOut, FileSignature, FileCheck, MessageSquare } from 'lucide-react';
import { db } from '../services/db';

interface SidebarProps {
  isOpen: boolean;
  onClose: () => void;
}

const Sidebar: React.FC<SidebarProps> = ({ isOpen, onClose }) => {
  const [currentUser, setCurrentUser] = useState(() => db.getCurrentUser());
  const [unreadCount, setUnreadCount] = useState<number>(0);

  useEffect(() => {
    const handleUserUpdate = (e: any) => {
      if (e.detail) {
        setCurrentUser({ username: e.detail.username, role: e.detail.role });
      } else {
        setCurrentUser(db.getCurrentUser());
      }
    };
    window.addEventListener('auth_user_updated', handleUserUpdate);

    const checkUnread = () => {
      db.getWhatsAppUnreadCount().then(r => setUnreadCount(r.unreadCount)).catch(() => {});
    };
    checkUnread();
    const interval = setInterval(checkUnread, 8000);
    window.addEventListener('wa_unread_updated', checkUnread);

    return () => {
      window.removeEventListener('auth_user_updated', handleUserUpdate);
      window.removeEventListener('wa_unread_updated', checkUnread);
      clearInterval(interval);
    };
  }, []);
  const navClass = ({ isActive }: { isActive: boolean }) =>
    `flex items-center gap-3 px-3 py-2.5 rounded-lg transition-colors text-sm ${
      isActive 
        ? 'bg-blue-600 text-white shadow-lg shadow-blue-900/50' 
        : 'text-slate-400 hover:bg-slate-800 hover:text-slate-100'
    }`;

  // Overlay ve Sidebar Container sınıfları
  const sidebarContainerClass = `
    fixed inset-y-0 left-0 z-50 w-64 shrink-0 bg-slate-900 border-r border-slate-800 h-full flex flex-col transition-transform duration-300 ease-in-out
    md:translate-x-0 md:static md:h-screen md:shrink-0
    ${isOpen ? 'translate-x-0' : '-translate-x-full'}
  `;

  return (
    <>
      {/* Mobile Backdrop (Siyah Perde) */}
      {isOpen && (
        <div 
          className="fixed inset-0 bg-black/60 z-40 md:hidden backdrop-blur-sm"
          onClick={onClose}
        />
      )}

      <div className={sidebarContainerClass}>
        <div className="p-6 border-b border-slate-800 flex items-center justify-between">
          <h1 className="text-lg font-bold text-slate-100 tracking-wider flex items-center gap-2">
              <img src="logo.svg" alt="Logo" className="w-8 h-8" />
              <div><span className="text-blue-500">OSGB</span> PRO</div>
          </h1>
          {/* Mobil Kapatma Butonu */}
          <button onClick={onClose} className="md:hidden text-slate-400 hover:text-white">
            <X className="w-6 h-6" />
          </button>
        </div>
        <style>{`
          .custom-scrollbar::-webkit-scrollbar {
            width: 4px;
          }
          .custom-scrollbar::-webkit-scrollbar-track {
            background: transparent;
          }
          .custom-scrollbar::-webkit-scrollbar-thumb {
            background: #334155;
            border-radius: 4px;
          }
        `}</style>
        
        <nav className="flex-1 p-3 space-y-1 overflow-y-auto custom-scrollbar">
          <NavLink to="/" className={navClass} onClick={() => window.innerWidth < 768 && onClose()}>
            <LayoutDashboard className="w-5 h-5" />
            <span>Ana Sayfa</span>
          </NavLink>
          <NavLink to="/firms" className={navClass} onClick={() => window.innerWidth < 768 && onClose()}>
            <Building2 className="w-5 h-5" />
            <span>Firma Kayıt</span>
          </NavLink>
          <NavLink to="/prepare" className={navClass} onClick={() => window.innerWidth < 768 && onClose()}>
            <Calculator className="w-5 h-5" />
            <span>Fatura Hazırlık</span>
          </NavLink>
          <NavLink to="/invoices" className={navClass} onClick={() => window.innerWidth < 768 && onClose()}>
            <Receipt className="w-5 h-5" />
            <span>Kesilecek Faturalar</span>
          </NavLink>
          <NavLink to="/expenses" className={navClass} onClick={() => window.innerWidth < 768 && onClose()}>
            <Wallet className="w-5 h-5" />
            <span>Gider Yönetimi</span>
          </NavLink>
          <NavLink to="/details" className={navClass} onClick={() => window.innerWidth < 768 && onClose()}>
            <FileText className="w-5 h-5" />
            <span>Cari Detay</span>
          </NavLink>
          <NavLink to="/debt-tracking" className={navClass} onClick={() => window.innerWidth < 768 && onClose()}>
            <TrendingDown className="w-5 h-5" />
            <span>Borç Takip</span>
          </NavLink>
          <NavLink to="/mutabakat" className={navClass} onClick={() => window.innerWidth < 768 && onClose()}>
            <FileCheck className="w-5 h-5" />
            <span>Cari Mutabakat</span>
          </NavLink>
          <NavLink to="/whatsapp-inbox" className={navClass} onClick={() => window.innerWidth < 768 && onClose()}>
            <div className="relative flex items-center">
              <MessageSquare className="w-5 h-5" />
              {unreadCount > 0 && (
                <span className="absolute -top-1.5 -right-2 w-4 h-4 bg-emerald-500 text-white text-[10px] font-bold rounded-full flex items-center justify-center animate-pulse shadow-md shadow-emerald-500/50">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </div>
            <span className="flex-1">Gelen Mesajlar</span>
            {unreadCount > 0 && (
              <span className="bg-emerald-500/20 text-emerald-400 text-xs px-2 py-0.5 rounded-full font-bold border border-emerald-500/30">
                {unreadCount}
              </span>
            )}
          </NavLink>
          <NavLink to="/quotes" className={navClass} onClick={() => window.innerWidth < 768 && onClose()}>
            <FileSignature className="w-5 h-5" />
            <span>Fiyat Teklifi</span>
          </NavLink>
          
          <div className="pt-2 border-t border-slate-800 mt-2 space-y-1">
            <NavLink to="/settings" className={navClass} onClick={() => window.innerWidth < 768 && onClose()}>
              <Settings className="w-5 h-5" />
              <span>Ayarlar & Yedek</span>
            </NavLink>
          </div>
        </nav>

        {/* Kullanıcı Profil Özeti & Çıkış */}
        <div className="p-2.5 border-t border-slate-800 bg-slate-950/40 shrink-0 flex items-center gap-2">
          <NavLink 
            to="/settings"
            onClick={() => window.innerWidth < 768 && onClose()}
            className="flex-1 min-w-0 flex items-center gap-2 p-2 rounded-lg bg-slate-900 border border-slate-800 hover:border-slate-700 hover:bg-slate-800/60 transition-all group"
            title="Kullanıcı Ayarları ve Profil"
          >
            <div className="w-7 h-7 rounded-lg bg-blue-600/20 border border-blue-500/30 flex items-center justify-center text-blue-400 font-bold text-xs shrink-0">
              {(currentUser.username || 'A').charAt(0).toUpperCase()}
            </div>
            <div className="truncate flex-1 min-w-0">
              <div className="text-xs font-semibold text-slate-200 truncate">{currentUser.username}</div>
              <div className="text-[10px] text-slate-400 flex items-center gap-1">
                {currentUser.role === 'admin' ? (
                  <span className="text-emerald-400 font-medium">Yönetici</span>
                ) : (
                  <span className="text-slate-400">Kullanıcı</span>
                )}
              </div>
            </div>
          </NavLink>
          <button
            type="button"
            onClick={() => {
              if (window.confirm("Çıkış yapmak istediğinize emin misiniz?")) {
                window.dispatchEvent(new Event('auth_error'));
              }
            }}
            className="p-2.5 rounded-lg bg-rose-500/10 hover:bg-rose-600 text-rose-400 hover:text-white border border-rose-500/30 transition-colors shrink-0"
            title="Çıkış Yap"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>

        <div className="p-2 border-t border-slate-800 flex items-center justify-between text-xs text-slate-400 bg-slate-950/60 shrink-0">
          <span className="text-[11px] text-slate-500 font-mono">v2.2.0</span>
          <button 
            type="button"
            onClick={() => {
              window.dispatchEvent(new Event('open_support'));
              if (window.innerWidth < 768) onClose();
            }}
            className="flex items-center gap-1.5 px-2 py-1 rounded-lg text-slate-400 hover:text-blue-400 hover:bg-slate-800/80 transition-colors cursor-pointer"
            title="Destek & İletişim"
          >
            <LifeBuoy className="w-4 h-4 text-blue-400" />
            <span className="font-medium text-[11px]">Destek & İletişim</span>
          </button>
        </div>
        <div className="px-3 py-1.5 text-[10px] text-slate-500 text-center border-t border-slate-800/70 bg-slate-950/80 shrink-0">
          © 2026 Mehmet Emin Sezgin
        </div>
      </div>
    </>
  );
};

export default Sidebar;
