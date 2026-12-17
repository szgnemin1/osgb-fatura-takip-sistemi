/* Copyright (c) 2026 Mehmet Emin Sezgin (szgn_emin) <m.e.sezgin04@gmail.com>. Lisans: PolyForm Noncommercial 1.0.0 — Kaynak kod açıktır; yazılı izin olmadan satılamaz, ticari amaçla kullanılamaz veya ücretli bir sisteme dahil edilemez. */
import React, { useEffect, useState } from 'react';
import { ShieldAlert, X, Loader2, RefreshCw, KeyRound, CheckCircle2, AlertCircle } from 'lucide-react';
import { db } from '../services/db';

interface ActionOtpModalProps {
  isOpen: boolean;
  actionType: 'FACTORY_RESET' | 'CLEAR_TRANSACTIONS' | 'DELETE_DATA';
  title: string;
  reasonDetail: string;
  onClose: () => void;
  onVerified: (otpProofToken: string) => Promise<void> | void;
}

export const ActionOtpModal: React.FC<ActionOtpModalProps> = ({
  isOpen,
  actionType,
  title,
  reasonDetail,
  onClose,
  onVerified
}) => {
  const [actionId, setActionId] = useState('');
  const [maskedPhone, setMaskedPhone] = useState('');
  const [code, setCode] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [isVerifying, setIsVerifying] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  const sendOtp = async () => {
    setIsSending(true);
    setError('');
    setInfo('');
    setCode('');
    try {
      const res = await db.requestActionOtp(actionType, reasonDetail);
      setActionId(res.actionId);
      setMaskedPhone(res.maskedPhone);
      setInfo(res.message);
    } catch (err: any) {
      setError(err.message || 'Yetkili telefon numarasına onay kodu gönderilemedi.');
    } finally {
      setIsSending(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      sendOtp();
    } else {
      setActionId('');
      setMaskedPhone('');
      setCode('');
      setError('');
      setInfo('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, actionType, reasonDetail]);

  if (!isOpen) return null;

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actionId) {
      setError('Önce yetkili telefona onay kodu gönderilmesi gerekiyor.');
      return;
    }
    if (code.trim().length !== 6) {
      setError('Lütfen yetkili telefona gelen 6 haneli onay kodunu eksiksiz giriniz.');
      return;
    }
    setIsVerifying(true);
    setError('');
    try {
      const res = await db.verifyActionOtp(actionId, code.trim(), actionType);
      await onVerified(res.otpProofToken);
      onClose();
    } catch (err: any) {
      setError(err.message || 'Onay kodu doğrulanamadı.');
    } finally {
      setIsVerifying(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[80] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-slate-900 border border-rose-500/50 rounded-2xl shadow-2xl w-full max-w-md overflow-hidden">
        <div className="p-4 border-b border-slate-800 bg-rose-950/30 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-rose-500/20 border border-rose-500/40 flex items-center justify-center text-rose-400 shrink-0">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-white">{title}</h3>
              <p className="text-[11px] text-rose-300">Yetkili WhatsApp Onay Kodu Gereklidir</p>
            </div>
          </div>
          <button
            type="button"
            disabled={isVerifying}
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleVerify} className="p-5 space-y-4">
          <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 text-xs text-slate-300">
            <div className="text-[10px] uppercase font-bold text-slate-500 mb-1">İşlem Sebebi</div>
            <div className="font-semibold text-amber-300">{reasonDetail}</div>
          </div>

          {isSending && (
            <div className="flex items-center gap-2 text-xs text-blue-300 bg-blue-500/10 border border-blue-500/30 rounded-xl p-3">
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              <span>Yetkili telefon numarasına WhatsApp onay kodu gönderiliyor...</span>
            </div>
          )}

          {info && !isSending && (
            <div className="flex items-start gap-2 text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 rounded-xl p-3">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <div>{info}</div>
                {maskedPhone && <div className="text-[11px] text-emerald-400/80 font-mono mt-0.5">Yetkili Hat: {maskedPhone}</div>}
              </div>
            </div>
          )}

          {error && (
            <div className="flex items-start gap-2 text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl p-3">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-400 mb-1.5">
              Yetkili Telefona Gelen 6 Haneli Onay Kodu
            </label>
            <div className="relative">
              <KeyRound className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                autoFocus
                value={code}
                onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="000000"
                disabled={isSending || isVerifying || !actionId}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl pl-10 pr-4 py-3 text-center text-xl font-mono font-bold tracking-[0.4em] text-white outline-none focus:border-rose-500"
              />
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 pt-1">
            <button
              type="button"
              disabled={isSending || isVerifying}
              onClick={sendOtp}
              className="text-xs text-slate-400 hover:text-white flex items-center gap-1.5 px-2 py-1.5 rounded-lg hover:bg-slate-800 transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSending ? 'animate-spin' : ''}`} />
              <span>Kodu Tekrar Gönder</span>
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={isVerifying}
                onClick={onClose}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold"
              >
                Vazgeç
              </button>
              <button
                type="submit"
                disabled={isVerifying || isSending || code.length !== 6 || !actionId}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-40 transition-colors"
              >
                {isVerifying ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                <span>Onayla & Uygula</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
