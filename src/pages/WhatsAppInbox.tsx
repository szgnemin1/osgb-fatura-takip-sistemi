/* Copyright (c) 2026 Mehmet Emin Sezgin (szgn_emin) <m.e.sezgin04@gmail.com>. Lisans: PolyForm Noncommercial 1.0.0 — Kaynak kod açıktır; yazılı izin olmadan satılamaz, ticari amaçla kullanılamaz veya ücretli bir sisteme dahil edilemez. */
import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { 
  MessageSquare, 
  Send, 
  Search, 
  RefreshCw, 
  CheckCheck, 
  ExternalLink, 
  FileText, 
  AlertCircle, 
  CheckCircle2, 
  Info,
  Sparkles,
  QrCode,
  ShieldCheck,
  ArrowDownLeft,
  ArrowUpRight
} from 'lucide-react';
import io from 'socket.io-client';
import { db } from '../services/db';
import { WhatsAppInboxThread, WhatsAppInboxMessage, WhatsAppStatus } from '../types';

export const WhatsAppInbox: React.FC = () => {
  const navigate = useNavigate();

  // State
  const [threads, setThreads] = useState<WhatsAppInboxThread[]>([]);
  const [selectedPhone, setSelectedPhone] = useState<string | null>(null);
  const [activeThread, setActiveThread] = useState<WhatsAppInboxThread | null>(null);
  const [messages, setMessages] = useState<WhatsAppInboxMessage[]>([]);
  const [loadingThreads, setLoadingThreads] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [sending, setSending] = useState(false);
  const [replyText, setReplyText] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [filterType, setFilterType] = useState<'all' | 'unread'>('all');
  const [waStatus, setWaStatus] = useState<WhatsAppStatus>({ isConnected: false, qrCode: null });
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Otomatik aşağı kaydırma
  const scrollToBottom = (smooth = true) => {
    messagesEndRef.current?.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto' });
  };

  // WhatsApp Durumunu Yükle
  const loadWaStatus = async () => {
    try {
      const status = await db.getWhatsAppStatus();
      setWaStatus(status);
    } catch (_) {}
  };

  // Gelen Kutusu Sohbet Listesini Yükle
  const loadThreads = async (preserveSelected = true) => {
    try {
      setLoadingThreads(true);
      const res = await db.getWhatsAppInbox({
        search: searchQuery || undefined,
        filter: filterType !== 'all' ? filterType : undefined
      });
      const list = res.threads || [];
      setThreads(list);

      // Seçili sohbet varsa güncelle
      if (preserveSelected && selectedPhone) {
        const found = list.find(t => t.clean_phone === selectedPhone || t.phone === selectedPhone);
        if (found) setActiveThread(found);
      } else if (!preserveSelected && list.length > 0 && !selectedPhone) {
        selectThread(list[0]);
      }
    } catch (err: any) {
      console.error('Sohbetler yüklenemedi:', err);
      setErrorMsg(err.message || 'Sohbetler yüklenemedi.');
    } finally {
      setLoadingThreads(false);
    }
  };

  // Sohbet Mesajlarını Yükle
  const loadThreadMessages = async (phone: string) => {
    try {
      setLoadingMessages(true);
      const res = await db.getWhatsAppThread(phone);
      setMessages(res.messages || []);
      setTimeout(() => scrollToBottom(false), 80);

      // Okundu güncellemesi sonrası unread event'i fırlat
      window.dispatchEvent(new Event('wa_unread_updated'));
    } catch (err: any) {
      console.error('Mesajlar yüklenemedi:', err);
      setErrorMsg(err.message || 'Mesaj geçmişi alınamadı.');
    } finally {
      setLoadingMessages(false);
    }
  };

  // Sohbet Seç
  const selectThread = (thread: WhatsAppInboxThread) => {
    setSelectedPhone(thread.clean_phone);
    setActiveThread(thread);
    setErrorMsg(null);
    loadThreadMessages(thread.clean_phone);

    // Thread listesinde unread_count'u sıfırla
    setThreads(prev => prev.map(t => 
      t.clean_phone === thread.clean_phone ? { ...t, unread_count: 0 } : t
    ));
  };

  // Manuel Mesaj / Yanıt Gönder
  const handleSendMessage = async (textToSend?: string) => {
    const text = (textToSend || replyText).trim();
    if (!text || !selectedPhone) return;

    if (!waStatus.isConnected) {
      setErrorMsg('WhatsApp bağlı değil! Lütfen önce QR kod okutun.');
      return;
    }

    try {
      setSending(true);
      setErrorMsg(null);

      const res = await db.sendWhatsAppMessage({
        phone: selectedPhone,
        message: text,
        firmId: activeThread?.firm_id || undefined,
        firmName: activeThread?.firm_name || undefined
      });

      if (res.success && res.message) {
        setMessages(prev => [...prev, res.message]);
        setReplyText('');
        setTimeout(() => scrollToBottom(true), 80);

        // Threads listesindeki son mesajı güncelle
        setThreads(prev => prev.map(t => {
          if (t.clean_phone === selectedPhone) {
            return {
              ...t,
              last_content: text,
              last_direction: 'OUTGOING',
              last_timestamp: new Date().toISOString()
            };
          }
          return t;
        }));
      }
    } catch (err: any) {
      console.error('Mesaj gönderilemedi:', err);
      setErrorMsg(err.message || 'Mesaj iletilemedi.');
    } finally {
      setSending(false);
    }
  };

  // Hızlı Yanıt Şablonu Kullan
  const handleQuickTemplate = (template: string) => {
    setReplyText(template);
    if (textareaRef.current) {
      textareaRef.current.focus();
    }
  };

  // İlk Yükleme ve Socket Bağlantısı
  useEffect(() => {
    loadWaStatus();
    loadThreads(false);

    const waInterval = setInterval(loadWaStatus, 7000);

    // Socket.IO Dinleyicisi
    let socket: any = null;
    try {
      socket = io();
      socket.on('new_wa_reply', (newMsg: WhatsAppInboxMessage) => {
        // Eğer açık olan sohbet ise mesaja ekle (son 10 hane ile güvenli karşılaştırma)
        const selLast10 = selectedPhone ? selectedPhone.replace(/\D/g, '').slice(-10) : '';
        const msgLast10 = String(newMsg.clean_phone || newMsg.phone || '').replace(/\D/g, '').slice(-10);
        if (selLast10 && msgLast10 && selLast10 === msgLast10) {
          setMessages(prev => {
            if (prev.some(m => m.id === newMsg.id)) return prev;
            return [...prev, newMsg];
          });
          setTimeout(() => scrollToBottom(true), 80);
          db.markWhatsAppThreadRead(selectedPhone!).catch(() => {});
        }

        // Thread listesini yenile
        loadThreads(true);
        window.dispatchEvent(new Event('wa_unread_updated'));
      });

      socket.on('wa_message_sent', (sentMsg: WhatsAppInboxMessage) => {
        const selLast10 = selectedPhone ? selectedPhone.replace(/\D/g, '').slice(-10) : '';
        const msgLast10 = String(sentMsg.clean_phone || sentMsg.phone || '').replace(/\D/g, '').slice(-10);
        if (selLast10 && msgLast10 && selLast10 === msgLast10) {
          setMessages(prev => {
            if (prev.some(m => m.id === sentMsg.id)) return prev;
            return [...prev, sentMsg];
          });
          setTimeout(() => scrollToBottom(true), 80);
        }
      });

      socket.on('wa_status', (status: any) => {
        setWaStatus({
          isConnected: !!status.isConnected,
          qrCode: status.qrCode || null,
          phoneNumber: status.phoneNumber
        });
      });
    } catch (e) {
      console.warn('Socket bağlantısı açılamadı:', e);
    }

    return () => {
      clearInterval(waInterval);
      if (socket) socket.disconnect();
    };
  }, [selectedPhone]);

  // Arama veya Filtre Değiştiğinde Listeyi Yenile
  useEffect(() => {
    const timer = setTimeout(() => {
      loadThreads(true);
    }, 250);
    return () => clearTimeout(timer);
  }, [searchQuery, filterType]);

  // Formatlayıcılar
  const formatPhoneDisplay = (phoneStr: string) => {
    if (!phoneStr) return '';
    const clean = phoneStr.replace(/\D/g, '');
    if (clean.length === 12 && clean.startsWith('90')) {
      return `+90 (${clean.slice(2, 5)}) ${clean.slice(5, 8)} ${clean.slice(8, 10)} ${clean.slice(10, 12)}`;
    }
    if (clean.length === 10) {
      return `(${clean.slice(0, 3)}) ${clean.slice(3, 6)} ${clean.slice(6, 8)} ${clean.slice(8, 10)}`;
    }
    return phoneStr;
  };

  const formatTimeDisplay = (isoStr: string) => {
    if (!isoStr) return '';
    try {
      const date = new Date(isoStr);
      const now = new Date();
      const isToday = date.toDateString() === now.toDateString();
      if (isToday) {
        return date.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
      }
      const yesterday = new Date(now);
      yesterday.setDate(now.getDate() - 1);
      if (date.toDateString() === yesterday.toDateString()) {
        return 'Dün';
      }
      return date.toLocaleDateString('tr-TR', { day: '2-digit', month: '2-digit' });
    } catch (_) {
      return '';
    }
  };

  const formatMessageFullTime = (isoStr: string) => {
    if (!isoStr) return '';
    try {
      const date = new Date(isoStr);
      return date.toLocaleDateString('tr-TR', { 
        day: '2-digit', 
        month: 'long', 
        year: 'numeric',
        hour: '2-digit', 
        minute: '2-digit' 
      });
    } catch (_) {
      return '';
    }
  };

  // Toplam okunmamış sayısı
  const totalUnreadCount = threads.reduce((acc, t) => acc + (t.unread_count || 0), 0);

  return (
    <div className="flex flex-col h-[calc(100vh-6rem)] md:h-[calc(100vh-4.5rem)] max-w-full space-y-3">
      {/* ÜST BİLGİ VE BAĞLANTI DURUMU ÇUBUĞU */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl px-4 py-3 shrink-0 flex flex-wrap items-center justify-between gap-3 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400">
            <MessageSquare className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-base font-bold text-white tracking-wide">WhatsApp Müşteri Yanıtları & Gelen Kutusu</h1>
              <span className="text-[11px] bg-blue-500/10 border border-blue-500/30 text-blue-400 px-2 py-0.5 rounded-full font-medium">
                Tek Hat Entegrasyonu
              </span>
            </div>
            <p className="text-xs text-slate-400">
              Sadece fatura sistemi tarafından gönderilen bildirim ve mutabakatlara müşterilerinizin verdiği yanıtlar listelenir.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3 ml-auto">
          {/* Bağlantı Durumu Hapı */}
          {waStatus.isConnected ? (
            <div className="flex items-center gap-2 bg-emerald-950/60 border border-emerald-500/30 text-emerald-300 px-3 py-1.5 rounded-lg text-xs font-medium">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              <span>Bağlı: <strong className="font-mono text-white">{formatPhoneDisplay(waStatus.phoneNumber || '')}</strong></span>
            </div>
          ) : (
            <div className="flex items-center gap-2 bg-amber-950/60 border border-amber-500/30 text-amber-300 px-3 py-1.5 rounded-lg text-xs">
              <AlertCircle className="w-4 h-4 text-amber-400" />
              <span>Hattınız Bağlı Değil</span>
              <button 
                onClick={() => navigate('/mutabakat')}
                className="ml-1 bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 px-2 py-0.5 rounded text-[11px] font-semibold transition-colors flex items-center gap-1"
              >
                <QrCode className="w-3 h-3" /> QR Okut
              </button>
            </div>
          )}

          {/* Yenile Butonu */}
          <button 
            onClick={() => { loadWaStatus(); loadThreads(true); }}
            disabled={loadingThreads}
            className="p-2 bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white rounded-lg transition-colors border border-slate-700"
            title="Listeyi ve Durumu Yenile"
          >
            <RefreshCw className={`w-4 h-4 ${loadingThreads ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* HATA VEYA BAŞARI BİLDİRİMİ */}
      {errorMsg && (
        <div className="bg-rose-500/10 border border-rose-500/30 text-rose-300 px-4 py-2.5 rounded-lg text-xs flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{errorMsg}</span>
          </div>
          <button onClick={() => setErrorMsg(null)} className="text-rose-400 hover:text-rose-200 text-sm font-bold ml-2">×</button>
        </div>
      )}

      {/* ANA İKİ SÜTUNLU PANEL */}
      <div className="flex-1 min-h-0 bg-slate-900 border border-slate-800 rounded-xl overflow-hidden flex flex-col md:flex-row shadow-lg">
        
        {/* SOL PANEL: SOHBET LİSTESİ */}
        <div className="w-full md:w-80 lg:w-96 border-r border-slate-800 flex flex-col h-full bg-slate-950/50">
          
          {/* Arama ve Filtreleme */}
          <div className="p-3 border-b border-slate-800 space-y-2 shrink-0">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Firma, telefon veya mesaj ara..."
                className="w-full bg-slate-900 border border-slate-800 rounded-lg pl-9 pr-3 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-blue-500"
              />
              {searchQuery && (
                <button 
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-white text-xs"
                >
                  ✕
                </button>
              )}
            </div>

            {/* Filtre Butonları */}
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => setFilterType('all')}
                className={`flex-1 py-1 px-2 rounded-md text-xs font-medium transition-colors ${
                  filterType === 'all' 
                    ? 'bg-blue-600 text-white shadow-sm' 
                    : 'bg-slate-900 text-slate-400 hover:text-slate-200 hover:bg-slate-800'
                }`}
              >
                Tümü ({threads.length})
              </button>
              <button
                onClick={() => setFilterType('unread')}
                className={`flex-1 py-1 px-2 rounded-md text-xs font-medium transition-colors flex items-center justify-center gap-1.5 ${
                  filterType === 'unread' 
                    ? 'bg-emerald-600 text-white shadow-sm' 
                    : 'bg-slate-900 text-slate-400 hover:text-slate-200 hover:bg-slate-800'
                }`}
              >
                <span>Okunmamış</span>
                {totalUnreadCount > 0 && (
                  <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold ${
                    filterType === 'unread' ? 'bg-white text-emerald-700' : 'bg-emerald-500 text-white'
                  }`}>
                    {totalUnreadCount}
                  </span>
                )}
              </button>
            </div>
          </div>

          {/* Sohbet Öğeleri Listesi */}
          <div className="flex-1 overflow-y-auto divide-y divide-slate-800/60 custom-scrollbar">
            {loadingThreads ? (
              <div className="p-8 text-center text-slate-500 text-xs flex flex-col items-center gap-2">
                <RefreshCw className="w-5 h-5 animate-spin text-blue-500" />
                <span>Sohbetler taranıyor...</span>
              </div>
            ) : threads.length === 0 ? (
              <div className="p-8 text-center text-slate-500 text-xs flex flex-col items-center gap-3">
                <div className="w-12 h-12 rounded-full bg-slate-900 flex items-center justify-center text-slate-600">
                  <MessageSquare className="w-6 h-6" />
                </div>
                <div>
                  <div className="font-semibold text-slate-400">Gelen Mesaj Bulunmuyor</div>
                  <p className="text-[11px] text-slate-600 mt-1 max-w-[200px] mx-auto">
                    Fatura veya mutabakat bildirimlerinize bir müşteri yanıt verdiğinde burada listelenecektir.
                  </p>
                </div>
              </div>
            ) : (
              threads.map((thread) => {
                const isSelected = selectedPhone === thread.clean_phone;
                const hasUnread = (thread.unread_count || 0) > 0;
                const initial = (thread.firm_name || 'C').charAt(0).toUpperCase();

                return (
                  <div
                    key={thread.clean_phone}
                    onClick={() => selectThread(thread)}
                    className={`p-3 cursor-pointer transition-all flex items-start gap-3 hover:bg-slate-800/50 ${
                      isSelected ? 'bg-blue-600/10 border-l-4 border-blue-500 pl-2' : ''
                    } ${hasUnread ? 'bg-emerald-500/5' : ''}`}
                  >
                    {/* Profil / Firma İkonu */}
                    <div className={`w-10 h-10 rounded-xl flex items-center justify-center text-sm font-bold shrink-0 shadow-sm ${
                      hasUnread 
                        ? 'bg-emerald-500 text-white shadow-emerald-500/20' 
                        : isSelected 
                        ? 'bg-blue-600 text-white shadow-blue-500/20' 
                        : 'bg-slate-800 text-slate-300 border border-slate-700'
                    }`}>
                      {initial}
                    </div>

                    {/* Bilgiler */}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-1 mb-0.5">
                        <span className={`text-xs font-semibold truncate ${
                          hasUnread ? 'text-emerald-400 font-bold' : isSelected ? 'text-white' : 'text-slate-200'
                        }`}>
                          {thread.firm_name || 'Cari Firma'}
                        </span>
                        <span className="text-[10px] text-slate-500 shrink-0 font-mono">
                          {formatTimeDisplay(thread.last_timestamp)}
                        </span>
                      </div>

                      <div className="text-[11px] text-slate-400 truncate font-mono mb-1">
                        {formatPhoneDisplay(thread.phone || thread.clean_phone)}
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <p className={`text-[11px] truncate flex-1 flex items-center gap-1 ${
                          hasUnread ? 'text-slate-100 font-medium' : 'text-slate-500'
                        }`}>
                          {thread.last_direction === 'OUTGOING' ? (
                            <CheckCheck className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                          ) : (
                            <ArrowDownLeft className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                          )}
                          <span className="truncate">{thread.last_content || 'Mesaj içeriği'}</span>
                        </p>

                        {hasUnread && (
                          <span className="bg-emerald-500 text-white text-[10px] font-bold px-1.5 py-0.2 rounded-full shrink-0 shadow-sm animate-pulse">
                            {thread.unread_count}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* SAĞ PANEL: AKTİF SOHBET VE MESAJLAŞMA */}
        <div className="flex-1 flex flex-col h-full bg-slate-900/60 overflow-hidden">
          {activeThread ? (
            <>
              {/* SOHBET BAŞLIĞI */}
              <div className="p-3.5 border-b border-slate-800 flex items-center justify-between bg-slate-950/80 shrink-0">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-blue-600/20 border border-blue-500/30 flex items-center justify-center text-blue-400 font-bold text-sm shrink-0">
                    {(activeThread.firm_name || 'F').charAt(0).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h2 className="text-sm font-bold text-white truncate">{activeThread.firm_name}</h2>
                      {activeThread.firm_id && (
                        <span className="text-[10px] bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 px-1.5 py-0.2 rounded font-medium shrink-0">
                          Kayıtlı Cari
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-400 flex items-center gap-2 font-mono">
                      <span>{formatPhoneDisplay(activeThread.phone || activeThread.clean_phone)}</span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {/* Firmaya Git / Cari Detay Butonu */}
                  {activeThread.firm_id && (
                    <button
                      onClick={() => navigate('/details', { state: { selectedFirmId: activeThread.firm_id } })}
                      className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white rounded-lg text-xs font-medium transition-colors border border-slate-700 flex items-center gap-1.5"
                      title="Cari Hesap Detayını Aç"
                    >
                      <ExternalLink className="w-3.5 h-3.5 text-blue-400" />
                      <span className="hidden sm:inline">Cari Detay</span>
                    </button>
                  )}

                  {/* Yenile Butonu */}
                  <button
                    onClick={() => loadThreadMessages(activeThread.clean_phone)}
                    disabled={loadingMessages}
                    className="p-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white rounded-lg transition-colors border border-slate-700"
                    title="Mesajları Yenile"
                  >
                    <RefreshCw className={`w-4 h-4 ${loadingMessages ? 'animate-spin' : ''}`} />
                  </button>
                </div>
              </div>

              {/* MESAJ AKIŞI ALANI */}
              <div className="flex-1 overflow-y-auto p-4 space-y-3 custom-scrollbar bg-slate-950/30">
                {loadingMessages ? (
                  <div className="h-full flex items-center justify-center text-slate-500 text-xs">
                    <div className="flex flex-col items-center gap-2">
                      <RefreshCw className="w-6 h-6 animate-spin text-blue-500" />
                      <span>Mesaj geçmişi yükleniyor...</span>
                    </div>
                  </div>
                ) : messages.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-slate-500 text-xs text-center p-6">
                    <div>
                      <Info className="w-8 h-8 text-slate-600 mx-auto mb-2" />
                      <p>Bu numaraya ait henüz kayıtlı mesaj bulunmamaktadır.</p>
                      <p className="text-[11px] text-slate-600 mt-1">Aşağıdaki yanıt kutusundan müşterinize doğrudan mesaj gönderebilirsiniz.</p>
                    </div>
                  </div>
                ) : (
                  messages.map((msg, index) => {
                    const isOutgoing = msg.direction === 'OUTGOING';

                    return (
                      <div
                        key={msg.id || index}
                        className={`flex flex-col ${isOutgoing ? 'items-end' : 'items-start'} transition-all`}
                      >
                        {/* Mesaj Balonu */}
                        <div
                          className={`max-w-[85%] sm:max-w-[70%] rounded-2xl px-4 py-2.5 shadow-md relative ${
                            isOutgoing
                              ? 'bg-blue-600/15 border border-blue-500/30 text-slate-100 rounded-tr-none'
                              : 'bg-slate-800 border border-slate-700/80 text-white rounded-tl-none shadow-black/20'
                          }`}
                        >
                          {/* Gönderici Etiketi */}
                          <div className="flex items-center justify-between gap-3 mb-1 text-[10px] font-semibold">
                            <span className={isOutgoing ? 'text-blue-400 flex items-center gap-1' : 'text-emerald-400 flex items-center gap-1'}>
                              {isOutgoing ? (
                                <>
                                  <ArrowUpRight className="w-3 h-3" />
                                  <span>Fatura Sistemi {msg.message_type === 'RECONCILIATION' ? '• Mutabakat' : ''}</span>
                                </>
                              ) : (
                                <>
                                  <ArrowDownLeft className="w-3 h-3" />
                                  <span>{msg.firm_name || 'Müşteri Yanıtı'}</span>
                                </>
                              )}
                            </span>
                            <span className="text-slate-400 font-mono text-[9px]">
                              {formatMessageFullTime(msg.timestamp)}
                            </span>
                          </div>

                          {/* Medya / Belge Önizleme (Örn: Mutabakat PDF) */}
                          {msg.media_url && (
                            <div className="mb-2 p-2 bg-slate-900/80 rounded-lg border border-slate-700 flex items-center gap-2 text-xs">
                              <FileText className="w-4 h-4 text-blue-400 shrink-0" />
                              <span className="truncate text-slate-300 font-mono text-[11px]">{msg.media_name || msg.media_url}</span>
                            </div>
                          )}

                          {/* Mesaj İçeriği */}
                          <div className="text-xs leading-relaxed whitespace-pre-wrap break-words select-text">
                            {msg.content}
                          </div>

                          {/* Alt Durum İkonu (Giden mesajlar için çift tik) */}
                          {isOutgoing && (
                            <div className="flex items-center justify-end gap-1 mt-1 text-[10px] text-blue-400/80">
                              <span className="text-[9px] font-mono">{formatTimeDisplay(msg.timestamp)}</span>
                              <CheckCheck className="w-3 h-3 text-blue-400" />
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={messagesEndRef} />
              </div>

              {/* HIZLI YANIT ŞABLONLARI */}
              <div className="px-3 py-2 bg-slate-950/70 border-t border-slate-800/80 shrink-0 flex items-center gap-1.5 overflow-x-auto custom-scrollbar">
                <span className="text-[10px] text-slate-500 font-semibold uppercase tracking-wider shrink-0 mr-1 flex items-center gap-1">
                  <Sparkles className="w-3 h-3 text-blue-400" /> Hızlı Şablon:
                </span>
                <button
                  onClick={() => handleQuickTemplate('Sayın Yetkili, mesajınız muhasebe birimimize iletilmiştir. En kısa sürede inceleyip bilgi vereceğiz.')}
                  className="px-2.5 py-1 bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-white rounded-full text-[11px] whitespace-nowrap transition-colors"
                >
                  Mesajınız İnceleniyor
                </button>
                <button
                  onClick={() => handleQuickTemplate('Sayın Yetkili, yapmış olduğunuz ödeme kaydı sistemimizde teyit edilmiştir. Cari ekstreniz güncellenmiştir.')}
                  className="px-2.5 py-1 bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-white rounded-full text-[11px] whitespace-nowrap transition-colors"
                >
                  Ödeme Teyit Edildi
                </button>
                <button
                  onClick={() => handleQuickTemplate('Sayın Yetkili, cari mutabakat bildiriminizdeki itiraz incelenmekte olup detaylı hesap ekstresi e-posta adresinize gönderilmiştir.')}
                  className="px-2.5 py-1 bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-white rounded-full text-[11px] whitespace-nowrap transition-colors"
                >
                  Ekstre Gönderildi
                </button>
                <button
                  onClick={() => handleQuickTemplate('Sayın Yetkili, cari hesap mutabakatınızı şirket yetkiliniz adına onaylamak veya itirazınızı bildirmek için gönderilen linki kullanabilirsiniz.')}
                  className="px-2.5 py-1 bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-white rounded-full text-[11px] whitespace-nowrap transition-colors"
                >
                  Link Hatırlatma
                </button>
              </div>

              {/* MESAJ YAZMA VE GÖNDERME ALANI */}
              <div className="p-3 bg-slate-950 border-t border-slate-800 shrink-0">
                <div className="flex items-end gap-2">
                  <div className="flex-1 bg-slate-900 border border-slate-800 rounded-xl p-2 focus-within:border-blue-500 focus-within:ring-1 focus-within:ring-blue-500 transition-all">
                    <textarea
                      ref={textareaRef}
                      value={replyText}
                      onChange={(e) => setReplyText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          handleSendMessage();
                        }
                      }}
                      placeholder={
                        waStatus.isConnected 
                          ? `${activeThread.firm_name} yetkilisine WhatsApp yanıtı yazın... (Enter ile gönder, Shift+Enter yeni satır)`
                          : 'WhatsApp bağlı değil! Mesaj göndermek için önce QR kod okutun.'
                      }
                      disabled={!waStatus.isConnected || sending}
                      rows={2}
                      className="w-full bg-transparent text-xs text-white placeholder-slate-500 focus:outline-none resize-none custom-scrollbar"
                    />
                  </div>

                  <button
                    onClick={() => handleSendMessage()}
                    disabled={!replyText.trim() || !waStatus.isConnected || sending}
                    className={`p-3 rounded-xl flex items-center justify-center transition-all shrink-0 ${
                      replyText.trim() && waStatus.isConnected && !sending
                        ? 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-lg shadow-emerald-600/30 active:scale-95'
                        : 'bg-slate-800 text-slate-500 cursor-not-allowed border border-slate-700'
                    }`}
                    title="WhatsApp Mesajı Gönder"
                  >
                    {sending ? (
                      <RefreshCw className="w-5 h-5 animate-spin" />
                    ) : (
                      <Send className="w-5 h-5" />
                    )}
                  </button>
                </div>
              </div>
            </>
          ) : (
            /* HİÇBİR SOHBET SEÇİLMEDİĞİNDEKİ BOŞ DURUM EKRANI */
            <div className="h-full flex flex-col items-center justify-center text-center p-8 text-slate-500">
              <div className="w-16 h-16 rounded-2xl bg-slate-950 border border-slate-800 flex items-center justify-center text-slate-600 mb-4 shadow-inner">
                <MessageSquare className="w-8 h-8 text-emerald-500/60" />
              </div>
              <h3 className="text-base font-bold text-slate-300">Bir Sohbet Seçin</h3>
              <p className="text-xs text-slate-500 max-w-sm mt-1.5">
                Sol taraftaki listeden müşterinizi seçerek gönderilmiş olan mutabakat ve fatura bildirimleri ile müşterinizin verdiği yanıtları görebilir ve doğrudan yanıtlayabilirsiniz.
              </p>
              <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                <div className="flex items-center gap-2 bg-slate-950/80 border border-slate-800 px-3 py-2 rounded-lg text-xs text-slate-400">
                  <ShieldCheck className="w-4 h-4 text-emerald-400" />
                  <span>Kişisel mesajlar filtrelenir</span>
                </div>
                <div className="flex items-center gap-2 bg-slate-950/80 border border-slate-800 px-3 py-2 rounded-lg text-xs text-slate-400">
                  <CheckCircle2 className="w-4 h-4 text-blue-400" />
                  <span>Tek hat ile senkronize</span>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default WhatsAppInbox;
