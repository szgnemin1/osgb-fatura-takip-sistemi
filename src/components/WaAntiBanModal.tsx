/* Copyright (c) 2026 Mehmet Emin Sezgin (szgn_emin) <m.e.sezgin04@gmail.com>. Lisans: PolyForm Noncommercial 1.0.0 — Kaynak kod açıktır; yazılı izin olmadan satılamaz, ticari amaçla kullanılamaz veya ücretli bir sisteme dahil edilemez. */
import React, { useState, useEffect } from 'react';
import { ShieldAlert, X, Check, Loader2, Mail, Clock, AlertCircle } from 'lucide-react';
import { db } from '../services/db';

export interface WaAntiBanConfig {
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
}

interface WaAntiBanModalProps {
  open: boolean;
  onClose: () => void;
  onSaved?: (status: {
    config: WaAntiBanConfig;
    todayWaSentCount: number;
    remainingToday: number;
    withinWorkingHours: boolean;
  }) => void;
}

export const WaAntiBanModal: React.FC<WaAntiBanModalProps> = ({ open, onClose, onSaved }) => {
  const [config, setConfig] = useState<WaAntiBanConfig>({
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
    varyText: true,
  });
  const [todaySent, setTodaySent] = useState(0);
  const [remaining, setRemaining] = useState(35);
  const [inWorkHours, setInWorkHours] = useState(true);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!open) return;
    setErr('');
    setLoading(true);
    db.getWaAntiBanSettings()
      .then(res => {
        setConfig(res.config);
        setTodaySent(res.todayWaSentCount);
        setRemaining(res.remainingToday);
        setInWorkHours(res.withinWorkingHours);
      })
      .catch(e => setErr(e.message || 'Ayarlar yüklenemedi.'))
      .finally(() => setLoading(false));
  }, [open]);

  if (!open) return null;

  const pct = config.dailyLimit > 0 ? Math.min(100, Math.round((todaySent / config.dailyLimit) * 100)) : 0;

  const handleSave = async () => {
    setSaving(true);
    setErr('');
    try {
      const res = await db.saveWaAntiBanSettings(config);
      setConfig(res.config);
      setTodaySent(res.todayWaSentCount);
      setRemaining(res.remainingToday);
      setInWorkHours(res.withinWorkingHours);
      if (onSaved) onSaved(res);
      onClose();
    } catch (e: any) {
      setErr(e.message || 'Kaydedilemedi.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-3 sm:p-4">
      <div className="bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between p-4 border-b border-slate-800 bg-slate-950/70">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-amber-500/15 border border-amber-500/40 flex items-center justify-center text-amber-400">
              <ShieldAlert className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-white">WhatsApp Akıllı Anti-Ban Koruması</h3>
              <p className="text-[11px] text-slate-400">Teklif ve Cari Mutabakat toplu gönderimlerinde kısıtlama riskini en aza indirir.</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 overflow-y-auto flex-1 space-y-3.5 text-xs">
          {err && (
            <div className="p-2.5 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-200 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{err}</span>
            </div>
          )}

          {loading ? (
            <div className="py-10 flex items-center justify-center gap-2 text-slate-400">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Yükleniyor...</span>
            </div>
          ) : (
            <>
              {/* Canlı Günlük Kota Barı */}
              <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-slate-200 font-bold">
                    Bugün gönderilen WhatsApp: <span className="text-amber-300">{todaySent}</span> / {config.dailyLimit}
                    <span className="text-slate-400 font-normal ml-2">(Kalan: {remaining})</span>
                  </div>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border inline-flex items-center gap-1 ${
                    inWorkHours
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                      : 'bg-rose-500/15 text-rose-300 border-rose-500/35'
                  }`}>
                    <Clock className="w-3 h-3" />
                    {inWorkHours ? 'Mesai Saatleri İçinde' : 'Mesai Saatleri Dışında'}
                  </span>
                </div>
                <div className="w-full h-2 bg-slate-800 rounded-full overflow-hidden">
                  <div
                    className={`h-full transition-all ${pct >= 90 ? 'bg-rose-500' : pct >= 70 ? 'bg-amber-500' : 'bg-emerald-500'}`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>

              {/* Ana Anahtarlar */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <label className="p-3 rounded-xl border border-slate-800 bg-slate-950/50 flex items-start gap-2.5 cursor-pointer hover:border-slate-700">
                  <input
                    type="checkbox"
                    checked={config.enabled}
                    onChange={e => setConfig(prev => ({ ...prev, enabled: e.target.checked }))}
                    className="mt-0.5 rounded border-slate-600 text-amber-500"
                  />
                  <div>
                    <div className="font-bold text-white">Anti-Ban Koruması Aktif</div>
                    <div className="text-[10.5px] text-slate-400">Yavaş aralık, parti molası ve günlük kota kurallarını uygular.</div>
                  </div>
                </label>

                <label className="p-3 rounded-xl border border-blue-500/30 bg-blue-950/20 flex items-start gap-2.5 cursor-pointer hover:border-blue-500/50">
                  <input
                    type="checkbox"
                    checked={config.preferEmailFirst}
                    onChange={e => setConfig(prev => ({ ...prev, preferEmailFirst: e.target.checked }))}
                    className="mt-0.5 rounded border-slate-600 text-blue-500"
                  />
                  <div>
                    <div className="font-bold text-blue-200 flex items-center gap-1">
                      <Mail className="w-3.5 h-3.5 text-blue-400" />
                      E-Posta Öncelikli Mod
                    </div>
                    <div className="text-[10.5px] text-slate-400">E-postası olan firmalara mail atar; WP sadece mailsiz firmalara gider.</div>
                  </div>
                </label>

                <label className="p-3 rounded-xl border border-slate-800 bg-slate-950/50 flex items-start gap-2.5 cursor-pointer hover:border-slate-700">
                  <input
                    type="checkbox"
                    checked={config.workingHoursOnly}
                    onChange={e => setConfig(prev => ({ ...prev, workingHoursOnly: e.target.checked }))}
                    className="mt-0.5 rounded border-slate-600 text-emerald-500"
                  />
                  <div>
                    <div className="font-bold text-white">Sadece Mesai Saatlerinde</div>
                    <div className="text-[10.5px] text-slate-400">Mesai dışı saatlerde kuyruk otomatik duraklatılır.</div>
                  </div>
                </label>

                <label className="p-3 rounded-xl border border-slate-800 bg-slate-950/50 flex items-start gap-2.5 cursor-pointer hover:border-slate-700">
                  <input
                    type="checkbox"
                    checked={config.varyText}
                    onChange={e => setConfig(prev => ({ ...prev, varyText: e.target.checked }))}
                    className="mt-0.5 rounded border-slate-600 text-emerald-500"
                  />
                  <div>
                    <div className="font-bold text-white">Doğal Metin Çeşitlendirme</div>
                    <div className="text-[10.5px] text-slate-400">Her WP mesajına farklı kapanış ve referans kodu ekleyerek spam algısını kırar.</div>
                  </div>
                </label>
              </div>

              {/* Süre & Limit Ayarları */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 pt-1">
                <label className="space-y-1">
                  <span className="text-[10.5px] font-bold text-slate-300">Min Bekleme (sn)</span>
                  <input
                    type="number"
                    min={5}
                    max={300}
                    value={config.minDelaySec}
                    onChange={e => setConfig(prev => ({ ...prev, minDelaySec: parseInt(e.target.value, 10) || 25 }))}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-white font-semibold"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10.5px] font-bold text-slate-300">Maks Bekleme (sn)</span>
                  <input
                    type="number"
                    min={5}
                    max={600}
                    value={config.maxDelaySec}
                    onChange={e => setConfig(prev => ({ ...prev, maxDelaySec: parseInt(e.target.value, 10) || 55 }))}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-white font-semibold"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10.5px] font-bold text-slate-300">Günlük WP Limiti</span>
                  <input
                    type="number"
                    min={1}
                    max={500}
                    value={config.dailyLimit}
                    onChange={e => setConfig(prev => ({ ...prev, dailyLimit: parseInt(e.target.value, 10) || 35 }))}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-white font-semibold"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10.5px] font-bold text-slate-300">Parti Boyutu (mesaj)</span>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={config.batchSize}
                    onChange={e => setConfig(prev => ({ ...prev, batchSize: parseInt(e.target.value, 10) || 0 }))}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-white font-semibold"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10.5px] font-bold text-slate-300">Parti Molası (dk)</span>
                  <input
                    type="number"
                    min={1}
                    max={60}
                    value={config.batchPauseMin}
                    onChange={e => setConfig(prev => ({ ...prev, batchPauseMin: parseInt(e.target.value, 10) || 5 }))}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-white font-semibold"
                  />
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  <label className="space-y-1">
                    <span className="text-[10.5px] font-bold text-slate-300">Başla</span>
                    <input
                      type="number"
                      min={0}
                      max={23}
                      value={config.workStartHour}
                      onChange={e => setConfig(prev => ({ ...prev, workStartHour: parseInt(e.target.value, 10) || 9 }))}
                      className="w-full px-2 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-white font-semibold text-center"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[10.5px] font-bold text-slate-300">Bitiş</span>
                    <input
                      type="number"
                      min={1}
                      max={24}
                      value={config.workEndHour}
                      onChange={e => setConfig(prev => ({ ...prev, workEndHour: parseInt(e.target.value, 10) || 18 }))}
                      className="w-full px-2 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-white font-semibold text-center"
                    />
                  </label>
                </div>
              </div>
            </>
          )}
        </div>

        <div className="p-3.5 px-4 border-t border-slate-800 bg-slate-950/60 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold"
          >
            Kapat
          </button>
          <button
            type="button"
            disabled={saving || loading}
            onClick={handleSave}
            className="px-4 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
          >
            {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
            <span>Kaydet</span>
          </button>
        </div>
      </div>
    </div>
  );
};
