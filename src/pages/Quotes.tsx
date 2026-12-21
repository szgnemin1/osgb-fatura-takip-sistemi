/* Copyright (c) 2026 Mehmet Emin Sezgin (szgn_emin) <m.e.sezgin04@gmail.com>. Lisans: PolyForm Noncommercial 1.0.0 — Kaynak kod açıktır; yazılı izin olmadan satılamaz, ticari amaçla kullanılamaz veya ücretli bir sisteme dahil edilemez. */
import React, { useState, useEffect } from 'react';
import { db } from '../services/db';
import { trIncludes } from '../utils/turkishSearch';
import { Firm, PricingModel, GlobalSettings } from '../types';
import { FileSignature, Search, Download, Settings, X, Save, CheckCircle, Clock, TrendingUp, Percent, Filter, Send, Mail, MessageSquare, Loader2 } from 'lucide-react';
import { COMPANY_LOGO_BASE64 } from '../assets/logoBase64';
import ReactQuill from 'react-quill';
import 'react-quill/dist/quill.snow.css';

let cachedArialBase64: string | null = null;
const loadArialBase64 = async (): Promise<string> => {
  if (!cachedArialBase64) {
    const r = await fetch('./arialBase64.txt');
    if (!r.ok) throw new Error('Arial font dosyası yüklenemedi.');
    cachedArialBase64 = (await r.text()).trim();
  }
  return cachedArialBase64;
};
import { toPng } from 'html-to-image';

interface QuoteItem {
  firmId: string;
  firmName: string;
  currentModel: PricingModel;
  
  currentBasePersonLimit: number;
  currentBaseFee: number;
  currentExtraPersonFee: number;

  newBasePersonLimit: number;
  newBaseFee: number;
  newExtraPersonFee: number;
}

const DEFAULT_INTRO = `<p><b>KONU:</b> {{YIL}} Yılı Fiyat Teklifi</p><br/><p>Sayın; <b>{{FIRMA_ADI}} Yetkilisi</b></p><p>{{ESKI_YIL}} yılı için ülke şartlarını da değerlendirerek her yıl olduğu gibi bu yıl da en uygun fiyatlandırmayı yapmaya çalıştık.</p><p>{{YIL}} yılı için belirlediğimiz fiyat aşağıdaki gibi olacaktır.</p><p>Sizlerle uzun yıllar çalışmak ümidiyle</p><p>Gereğini saygılarımızla bilginize sunarız.</p>`;
const DEFAULT_FOOTER = `<p><b>Soner KAYA</b></p><p>Çankaya OSGB Sorumlu Müdür</p><br/><p><span style="font-size: 12px;">*Fiyatlara K.D.V. Dahildir.</span></p><p><span style="font-size: 12px;">*Asgari ücrete yıl içinde zam yapılması durumunda fiyatlama değişecektir.</span></p><p><span style="font-size: 12px;">*Tehlike sınıfı değişirse fiyat değişecektir.</span></p><p><span style="font-size: 12px;">*Tetkikler fiyata dahil değil.</span></p>`;

const Quotes = () => {
  const [firms, setFirms] = useState<Firm[]>([]);
  const [quotes, setQuotes] = useState<Record<string, QuoteItem>>({});
  const [searchTerm, setSearchTerm] = useState('');
  const [quoteYear, setQuoteYear] = useState<number>(new Date().getFullYear() + 1);
  const [isGenerating, setIsGenerating] = useState<string | null>(null);

  // Editor State
  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const [introText, setIntroText] = useState(DEFAULT_INTRO);
  const [footerText, setFooterText] = useState(DEFAULT_FOOTER);

  // Toplu Zam Oranı State'leri
  const [bulkRaisePercent, setBulkRaisePercent] = useState<string>('');
  const [bulkRoundType, setBulkRoundType] = useState<'round' | 'ceil10' | 'ceil50' | 'none'>('round');
  const [selectedGroup, setSelectedGroup] = useState<string>('ALL');
  const [groups, setGroups] = useState<string[]>([]);
  const [quotePage, setQuotePage] = useState<number>(1);
  const QUOTE_PAGE_SIZE = 50;

  // WhatsApp / E-Posta Gönderim Modalı State'leri
  const [sendModalFirm, setSendModalFirm] = useState<Firm | null>(null);
  const [sendChannel, setSendChannel] = useState<'whatsapp' | 'email' | 'both'>('whatsapp');
  const [sendPhone, setSendPhone] = useState('');
  const [sendEmail, setSendEmail] = useState('');
  const [sendSubject, setSendSubject] = useState('');
  const [sendMessage, setSendMessage] = useState('');
  const [saveContactToFirm, setSaveContactToFirm] = useState(true);
  const [isSendingQuote, setIsSendingQuote] = useState(false);
  const [sendFeedback, setSendFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    loadData();
  }, []);

  const loadData = () => {
    const loadedFirms = (db.getFirms() || []).filter(f => !f.isPassive);
    setFirms(loadedFirms);
    const loadedGroups = db.getFirmGroups ? db.getFirmGroups() : [];
    setGroups(loadedGroups);
    
    const settings = db.getGlobalSettings() || {} as GlobalSettings;
    if (settings.quoteIntroTemplate) setIntroText(settings.quoteIntroTemplate);
    if (settings.quoteFooterTemplate) setFooterText(settings.quoteFooterTemplate);

    const initialQuotes: Record<string, QuoteItem> = {};
    loadedFirms.forEach(firm => {
      initialQuotes[firm.id] = {
        firmId: firm.id,
        firmName: firm.name,
        currentModel: firm.pricingModel,
        currentBasePersonLimit: firm.basePersonLimit || 0,
        currentBaseFee: firm.baseFee || 0,
        currentExtraPersonFee: firm.extraPersonFee || 0,
        newBasePersonLimit: firm.proposedBasePersonLimit || firm.basePersonLimit || 0,
        newBaseFee: firm.proposedBaseFee || firm.baseFee || 0,
        newExtraPersonFee: firm.proposedExtraPersonFee || firm.extraPersonFee || 0
      };
    });
    setQuotes(initialQuotes);
  };

  const handleNewValueChange = (firmId: string, field: keyof QuoteItem, value: string) => {
    const numVal = parseFloat(value);
    setQuotes(prev => ({
      ...prev,
      [firmId]: {
        ...prev[firmId],
        [field]: isNaN(numVal) ? 0 : numVal
      }
    }));
  };

  const handleSaveTemplates = () => {
    const currentSettings = db.getGlobalSettings() || {} as GlobalSettings;
    currentSettings.quoteIntroTemplate = introText;
    currentSettings.quoteFooterTemplate = footerText;
    db.saveGlobalSettings(currentSettings);
    setIsEditorOpen(false);
    alert('Şablonlar başarıyla kaydedildi!');
  };

  const createHtmlToImage = async (html: string, widthPx: number = 800) => {
    const div = document.createElement('div');
    // Sayfa içinde görünmez ama viewport içinde kalacak şekilde ayarlıyoruz
    div.style.position = 'absolute';
    div.style.top = '0px';
    div.style.left = '0px';
    div.style.width = `${widthPx}px`;
    div.style.padding = '20px'; // Render hatasını önlemek için biraz padding
    div.style.margin = '0';
    div.style.backgroundColor = '#ffffff';
    div.style.fontFamily = 'Arial, sans-serif';
    div.style.fontSize = '16px'; 
    div.style.color = '#000000';
    div.style.lineHeight = '1.5';
    div.style.zIndex = '-1000'; // Arkada kalmasını sağlar
    div.style.pointerEvents = 'none';
    // XSS koruması: script, iframe, object, svg ve olay (on*) niteliklerini temizle
    const parsedDoc = new DOMParser().parseFromString(html, 'text/html');
    parsedDoc.querySelectorAll('script, iframe, object, embed, svg, style, link, meta').forEach(el => el.remove());
    parsedDoc.querySelectorAll('*').forEach(el => {
      Array.from(el.attributes).forEach(attr => {
        const attrName = attr.name.toLowerCase();
        const attrVal = String(attr.value || '').trim().toLowerCase();
        if (attrName.startsWith('on') || attrVal.startsWith('javascript:') || attrVal.startsWith('data:text/html')) {
          el.removeAttribute(attr.name);
        }
      });
    });
    div.innerHTML = parsedDoc.body.innerHTML;
    document.body.appendChild(div);
    
    // Tarayıcının DOM'u tam render etmesi için bekliyoruz (blank image hatasını çözer)
    await new Promise(r => setTimeout(r, 300));
    
    try {
        // İlk render genellikle boştur, bu yüzden iki kez çağırarak garantiye alıyoruz
        await toPng(div, { pixelRatio: 2, backgroundColor: '#ffffff' });
        const dataUrl = await toPng(div, { pixelRatio: 2, backgroundColor: '#ffffff' });
        document.body.removeChild(div);
        return dataUrl;
    } catch (e) {
        console.error('html-to-image hatası:', e);
        document.body.removeChild(div);
        return null;
    }
  };

  const buildQuotePdf = async (firmId: string) => {
    const quote = quotes[firmId];
    if (!quote) throw new Error('Teklif verisi bulunamadı.');

    const { default: jsPDF } = await import('jspdf');
    await import('jspdf-autotable');

    const escapeHtml = (str: string) =>
      String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');

    const safeFirmName = escapeHtml(quote.firmName);
    const processedIntro = introText
      .replace(/{{FIRMA_ADI}}/g, safeFirmName)
      .replace(/{{YIL}}/g, quoteYear.toString())
      .replace(/{{ESKI_YIL}}/g, (quoteYear - 1).toString());
      
    const processedFooter = footerText
      .replace(/{{FIRMA_ADI}}/g, safeFirmName)
      .replace(/{{YIL}}/g, quoteYear.toString())
      .replace(/{{ESKI_YIL}}/g, (quoteYear - 1).toString());

    const introDataUrl = await createHtmlToImage(processedIntro, 800);
    const footerDataUrl = await createHtmlToImage(processedFooter, 800);

    const doc = new jsPDF();
    doc.setProperties({
      author: 'Mehmet Emin Sezgin',
      creator: 'OSGB ProFinans — © 2026 Mehmet Emin Sezgin (PolyForm Noncommercial 1.0.0)',
      subject: 'OSGB Finans ve Fatura Çıktısı'
    });
    
    const arialB64 = await loadArialBase64();
    doc.addFileToVFS("Arial.ttf", arialB64);
    doc.addFont("Arial.ttf", "Arial", "normal");
    doc.addFont("Arial.ttf", "Arial", "bold"); 
    
    let currentY = 15;

    if (COMPANY_LOGO_BASE64 && COMPANY_LOGO_BASE64.startsWith('data:image')) {
        try {
            const imgProps = doc.getImageProperties(COMPANY_LOGO_BASE64);
            const maxLogoWidth = 40;
            let finalW = maxLogoWidth;
            let finalH = (imgProps.height * maxLogoWidth) / imgProps.width;
            
            if (finalH > 25) {
                finalH = 25;
                finalW = (imgProps.width * finalH) / imgProps.height;
            }
            
            doc.addImage(COMPANY_LOGO_BASE64, 'PNG', 14, currentY, finalW, finalH);
            currentY += finalH + 15;
        } catch (e) {
            doc.addImage(COMPANY_LOGO_BASE64, 'PNG', 14, currentY, 30, 30);
            currentY += 45;
        }
    } else {
        currentY += 10;
    }

    const rightX = 196;
    const today = new Date().toLocaleDateString('tr-TR');
    doc.setFont("Arial", "normal");
    doc.setFontSize(12);
    doc.text(`Tarih: ${today}`, rightX, 25, { align: 'right' });

    if (introDataUrl) {
        const props = doc.getImageProperties(introDataUrl);
        const renderW = 180;
        const renderH = (props.height * renderW) / props.width;
        doc.addImage(introDataUrl, 'PNG', 14, currentY, renderW, renderH);
        currentY += renderH + 10;
    }

    (doc as any).autoTable({
        startY: currentY,
        head: [['Kalem', 'Eski Değer / Fiyat', 'Yeni Değer / Fiyat']],
        body: [
            [
                'Taban Kişi Limiti',
                `${quote.currentBasePersonLimit} Kişi`,
                `${quote.newBasePersonLimit || quote.currentBasePersonLimit} Kişi`
            ],
            [
                'Taban Ücret (Aylık)',
                `${quote.currentBaseFee.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL`,
                `${quote.newBaseFee.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL`
            ],
            [
                'Ekstra Kişi Başı Ücret',
                `${quote.currentExtraPersonFee.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL`,
                `${quote.newExtraPersonFee.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL`
            ]
        ],
        styles: { font: 'Arial', fontStyle: 'normal', fontSize: 11, cellPadding: 5, textColor: [0,0,0], lineColor: [0,0,0], lineWidth: 0.1 },
        headStyles: { fillColor: [255, 255, 255], textColor: [0,0,0] },
        bodyStyles: { fillColor: [255, 255, 255] },
        theme: 'plain',
    });
    
    currentY = (doc as any).lastAutoTable.finalY + 15;

    if (footerDataUrl) {
        const props = doc.getImageProperties(footerDataUrl);
        const renderW = 180;
        const renderH = (props.height * renderW) / props.width;
        
        if (currentY + renderH > 280) {
            doc.addPage();
            currentY = 20;
        }

        doc.addImage(footerDataUrl, 'PNG', 14, currentY, renderW, renderH);
    }

    const safeName = quote.firmName.substring(0,20).replace(/[^a-zA-Z0-9çğıöşüÇĞİÖŞÜ]/g, '_');
    const fileName = `${quoteYear}_Fiyat_Teklifi_${safeName}.pdf`;
    return { doc, fileName, quote };
  };

  const handleDownloadSingleQuote = async (firmId: string) => {
    const quote = quotes[firmId];
    if (!quote) return;
    setIsGenerating(firmId);

    try {
      const { doc, fileName } = await buildQuotePdf(firmId);
      doc.save(fileName);

      // Güncelle ve Kaydet
      const firmIndex = firms.findIndex(f => f.id === firmId);
      if (firmIndex !== -1) {
        const firm = firms[firmIndex];
        firm.quoteStatus = 'ONAYDA';
        firm.proposedBasePersonLimit = quote.newBasePersonLimit;
        firm.proposedBaseFee = quote.newBaseFee;
        firm.proposedExtraPersonFee = quote.newExtraPersonFee;
        db.updateFirm(firm);
        loadData();
      }

    } catch (err) {
      console.error(err);
      alert('PDF oluşturulurken bir hata oluştu.');
    } finally {
      setIsGenerating(null);
    }
  };

  const openSendQuoteModal = (firm: Firm, defaultChannel: 'whatsapp' | 'email' | 'both') => {
    const q = quotes[firm.id];
    if (!q) return;
    setSendModalFirm(firm);
    setSendChannel(defaultChannel);
    setSendPhone(firm.phone || '');
    setSendEmail(firm.email || '');
    setSendSubject(`${quoteYear} Yılı OSGB Fiyat Teklifi - ${firm.name}`);
    setSendMessage(
      `Sayın Yetkili (${firm.name}),\n\n` +
      `${quoteYear} yılı OSGB hizmet fiyat teklifimiz ekte PDF olarak sunulmuştur.\n` +
      `• Taban Kişi Limiti: ${q.newBasePersonLimit || q.currentBasePersonLimit} Kişi\n` +
      `• Aylık Taban Ücret: ${q.newBaseFee.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL\n` +
      `• Ekstra Kişi Başı Ücret: ${q.newExtraPersonFee.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL\n\n` +
      `Bilginize sunar, iyi çalışmalar dileriz.`
    );
    setSaveContactToFirm(true);
    setSendFeedback(null);
  };

  const handleConfirmSendQuote = async () => {
    if (!sendModalFirm) return;

    const cleanPhoneDigits = sendPhone.replace(/\D/g, '');
    if ((sendChannel === 'whatsapp' || sendChannel === 'both') && cleanPhoneDigits.length < 10) {
      setSendFeedback({ type: 'error', text: 'Lütfen geçerli bir WhatsApp telefon numarası girin (en az 10 hane).' });
      return;
    }
    if ((sendChannel === 'email' || sendChannel === 'both') && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(sendEmail.trim())) {
      setSendFeedback({ type: 'error', text: 'Lütfen geçerli bir e-posta adresi girin.' });
      return;
    }

    setIsSendingQuote(true);
    setSendFeedback(null);
    try {
      const { doc, fileName, quote } = await buildQuotePdf(sendModalFirm.id);
      const pdfBase64 = doc.output('datauristring');

      const res = await db.sendQuote({
        firmId: sendModalFirm.id,
        firmName: sendModalFirm.name,
        phone: sendPhone.trim(),
        email: sendEmail.trim(),
        channel: sendChannel,
        subject: sendSubject.trim(),
        message: sendMessage.trim(),
        pdfBase64,
        fileName,
        saveContactToFirm
      });

      // Teklif durumunu ONAYDA yap ve önerilen ücretleri kaydet
      const firmIndex = firms.findIndex(f => f.id === sendModalFirm.id);
      if (firmIndex !== -1) {
        const updatedFirm = {
          ...firms[firmIndex],
          quoteStatus: 'ONAYDA' as const,
          proposedBasePersonLimit: quote.newBasePersonLimit,
          proposedBaseFee: quote.newBaseFee,
          proposedExtraPersonFee: quote.newExtraPersonFee,
          ...(saveContactToFirm && sendPhone.trim() ? { phone: sendPhone.trim() } : {}),
          ...(saveContactToFirm && sendEmail.trim() ? { email: sendEmail.trim() } : {})
        };
        db.updateFirm(updatedFirm);
        loadData();
      }

      setSendFeedback({ type: 'success', text: res.message || 'Fiyat teklifi başarıyla gönderildi.' });
      setTimeout(() => {
        setSendModalFirm(null);
        setSendFeedback(null);
      }, 1500);
    } catch (err: any) {
      setSendFeedback({ type: 'error', text: err.message || 'Teklif gönderilemedi.' });
    } finally {
      setIsSendingQuote(false);
    }
  };

  const handleApproveQuote = (firmId: string) => {
    if (!window.confirm("Teklifi onaylamak istediğinize emin misiniz? Firmanın güncel fiyatları kalıcı olarak değişecektir.")) return;

    const firmIndex = firms.findIndex(f => f.id === firmId);
    if (firmIndex !== -1) {
      const firm = firms[firmIndex];
      firm.quoteStatus = 'ONAYLANDI';
      if (firm.proposedBasePersonLimit !== undefined) firm.basePersonLimit = firm.proposedBasePersonLimit;
      if (firm.proposedBaseFee !== undefined) firm.baseFee = firm.proposedBaseFee;
      if (firm.proposedExtraPersonFee !== undefined) firm.extraPersonFee = firm.proposedExtraPersonFee;
      
      db.updateFirm(firm);
      loadData();
    }
  };

  const filteredFirms = firms.filter(f => {
    const matchesSearch = trIncludes(f.name, searchTerm);
    const matchesGroup = selectedGroup === 'ALL'
      ? true
      : selectedGroup === 'UNGROUPED'
      ? !f.group
      : f.group === selectedGroup;
    const matchesModel = f.pricingModel === PricingModel.STANDARD || f.pricingModel === PricingModel.TOLERANCE || f.pricingModel === PricingModel.PER_CAPITA;
    return matchesSearch && matchesGroup && matchesModel;
  });

  // Toplu Zam Oranını Uygula (Tüm ücretlere belirtilen yüzdeyi işler)
  const handleApplyBulkRaise = () => {
    const percent = parseFloat(bulkRaisePercent);
    if (isNaN(percent) || percent <= 0 || percent > 500) {
      alert("Lütfen 1 ile 500 arasında geçerli bir zam oranı girin (Örn: 25 veya 40).");
      return;
    }

    if (filteredFirms.length === 0) {
      alert("İşlem yapılacak firma bulunamadı.");
      return;
    }

    const calculateNewFee = (currentFee: number): number => {
      if (!currentFee || currentFee <= 0) return 0;
      const raw = currentFee * (1 + percent / 100);
      if (bulkRoundType === 'ceil10') {
        return Math.ceil(raw / 10) * 10;
      } else if (bulkRoundType === 'ceil50') {
        return Math.ceil(raw / 50) * 50;
      } else if (bulkRoundType === 'none') {
        return Math.round(raw * 100) / 100;
      }
      return Math.round(raw);
    };

    setQuotes(prev => {
      const updated = { ...prev };
      filteredFirms.forEach(firm => {
        const q = updated[firm.id];
        if (!q) return;

        updated[firm.id] = {
          ...q,
          newBaseFee: calculateNewFee(q.currentBaseFee),
          newExtraPersonFee: calculateNewFee(q.currentExtraPersonFee)
        };
      });
      return updated;
    });

    alert(`%${percent} zam oranı listelenen ${filteredFirms.length} firmanın taban ve ekstra ücretlerine başarıyla uygulandı.`);
  };

  // Tüm Yeni Teklifleri Taslak Olarak Kaydet
  const handleSaveAllQuotes = () => {
    let count = 0;
    const updatedFirms = [...firms];
    
    Object.values(quotes).forEach(q => {
      const firm = updatedFirms.find(f => f.id === q.firmId);
      if (firm) {
        firm.proposedBasePersonLimit = q.newBasePersonLimit;
        firm.proposedBaseFee = q.newBaseFee;
        firm.proposedExtraPersonFee = q.newExtraPersonFee;
        if (!firm.quoteStatus || firm.quoteStatus === 'BEKLIYOR') {
          firm.quoteStatus = 'ONAYDA';
        }
        db.updateFirm(firm);
        count++;
      }
    });

    setFirms(updatedFirms);
    alert(`${count} firmanın teklif fiyatları taslak olarak kaydedildi.`);
  };

  // Tüm Teklifleri Onayla ve Firmanın Ana Sözleşme Fiyatı Yap
  const handleApproveAllQuotes = () => {
    const toApprove = filteredFirms.filter(f => {
      const q = quotes[f.id];
      return q && q.newBaseFee > 0;
    });

    if (toApprove.length === 0) {
      alert("Onaylanacak geçerli fiyat teklifi bulunamadı.");
      return;
    }

    if (!window.confirm(`DİKKAT: Listelenen ${toApprove.length} firmanın yeni teklif fiyatları, kalıcı olarak mevcut cari sözleşme fiyatı olarak güncellenecektir. Onaylıyor musunuz?`)) {
      return;
    }

    toApprove.forEach(f => {
      const q = quotes[f.id];
      if (q) {
        f.quoteStatus = 'ONAYLANDI';
        f.basePersonLimit = q.newBasePersonLimit;
        f.baseFee = q.newBaseFee;
        f.extraPersonFee = q.newExtraPersonFee;
        f.proposedBasePersonLimit = q.newBasePersonLimit;
        f.proposedBaseFee = q.newBaseFee;
        f.proposedExtraPersonFee = q.newExtraPersonFee;
        db.updateFirm(f);
      }
    });

    loadData();
    alert(`${toApprove.length} firmanın sözleşme fiyatları kalıcı olarak güncellendi ve teklifler onaylandı.`);
  };

  const modules = {
    toolbar: [
      [{ 'header': [1, 2, 3, false] }],
      ['bold', 'italic', 'underline', 'strike'],
      [{ 'color': [] }, { 'background': [] }],
      [{ 'list': 'ordered'}, { 'list': 'bullet' }],
      ['clean']
    ],
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 mb-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-100 flex items-center gap-3">
            <FileSignature className="w-8 h-8 text-blue-500" />
            Fiyat Teklifi Hazırlama
          </h1>
          <p className="text-slate-400 mt-1">Sözleşmesi yenilenecek firmalar için teklif kağıdı oluşturun.</p>
        </div>
        <div className="flex items-center gap-4">
            <div className="flex items-center gap-2 bg-slate-800 rounded-lg px-3 py-2 border border-slate-700">
                <span className="text-sm text-slate-300">Teklif Yılı:</span>
                <input 
                    type="number" 
                    value={quoteYear} 
                    onChange={e => setQuoteYear(Number(e.target.value))}
                    className="bg-slate-900 border border-slate-600 rounded px-2 py-1 text-white text-sm w-20 outline-none focus:border-blue-500"
                />
            </div>
            <button 
                onClick={() => setIsEditorOpen(true)}
                className="bg-purple-600 hover:bg-purple-500 text-white px-4 py-2.5 rounded-lg text-sm font-medium transition-colors flex items-center gap-2 shadow-lg shadow-purple-900/20"
            >
                <Settings size={18} /> Şablonu Düzenle
            </button>
        </div>
      </div>

      {/* TOPLU ZAM ORANI & İŞLEM PANELİ */}
      <div className="bg-slate-800/90 border border-slate-700 p-4 rounded-xl shadow-lg flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-4">
        {/* Sol Taraf: Zam Oranı Girişi & Hızlı Yüzdeler & Yuvarlama */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 text-slate-200">
            <div className="w-9 h-9 rounded-lg bg-blue-500/10 border border-blue-500/30 flex items-center justify-center text-blue-400">
              <TrendingUp className="w-5 h-5" />
            </div>
            <div>
              <div className="text-xs font-bold text-slate-200">Toplu Zam Oranı:</div>
              <div className="text-[10px] text-slate-400">Tüm fiyatları tek tıkla artırın</div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5">
            <Percent className="w-4 h-4 text-slate-400" />
            <input 
              type="number"
              min="0"
              max="500"
              placeholder="Oran (Örn: 35)"
              value={bulkRaisePercent}
              onChange={(e) => {
                const v = e.target.value;
                if (v === '') { setBulkRaisePercent(''); return; }
                const n = Number(v);
                if (!Number.isFinite(n) || n < 0) return;
                setBulkRaisePercent(String(Math.min(500, n)));
              }}
              className="bg-transparent text-sm text-white font-bold w-32 outline-none placeholder:text-slate-500"
            />
            <span className="text-xs text-slate-400 font-semibold">%</span>
          </div>

          {/* Hızlı Yüzde Butonları */}
          <div className="flex items-center gap-1">
            {[20, 25, 30, 40, 50].map(pct => (
              <button
                key={pct}
                type="button"
                onClick={() => setBulkRaisePercent(String(pct))}
                className={`text-[11px] font-semibold px-2 py-1 rounded transition-colors ${
                  bulkRaisePercent === String(pct)
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'bg-slate-700 hover:bg-slate-600 text-slate-300'
                }`}
              >
                +{pct}%
              </button>
            ))}
          </div>

          {/* Yuvarlama Seçeneği */}
          <div className="flex items-center gap-1 bg-slate-900 border border-slate-700 rounded-lg px-2 py-1">
            <span className="text-[11px] text-slate-400">Yuvarlama:</span>
            <select
              value={bulkRoundType}
              onChange={(e) => setBulkRoundType(e.target.value as any)}
              className="bg-transparent text-xs text-white outline-none cursor-pointer"
            >
              <option value="round" className="bg-slate-900">Tam Sayı (Düz)</option>
              <option value="ceil10" className="bg-slate-900">10'un Katı (Örn: 2450 TL)</option>
              <option value="ceil50" className="bg-slate-900">50'nin Katı (Örn: 2450 / 2500 TL)</option>
              <option value="none" className="bg-slate-900">Kuruşlu (Hassas)</option>
            </select>
          </div>

          <button
            type="button"
            onClick={handleApplyBulkRaise}
            className="bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs px-4 py-2 rounded-lg flex items-center gap-1.5 shadow-md shadow-blue-900/30 transition-all active:scale-95"
          >
            <TrendingUp className="w-4 h-4" />
            <span>Zam Oranını Uygula ({filteredFirms.length} Firma)</span>
          </button>
        </div>

        {/* Sağ Taraf: Toplu Kaydet & Toplu Onayla Butonları */}
        <div className="flex items-center gap-2 self-end lg:self-auto shrink-0">
          <button
            type="button"
            onClick={handleSaveAllQuotes}
            className="bg-slate-700 hover:bg-slate-600 text-slate-200 hover:text-white font-semibold text-xs px-3.5 py-2 rounded-lg flex items-center gap-1.5 border border-slate-600 transition-colors shadow-sm"
            title="Yapılan tüm teklif fiyatlarını taslak olarak kaydeder"
          >
            <Save className="w-4 h-4 text-purple-400" />
            <span>Tüm Teklifleri Kaydet</span>
          </button>

          <button
            type="button"
            onClick={handleApproveAllQuotes}
            className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs px-4 py-2 rounded-lg flex items-center gap-1.5 shadow-md shadow-emerald-900/30 transition-all active:scale-95"
            title="Tüm teklif fiyatlarını onaylar ve firmaların ana sözleşme fiyatı yapar"
          >
            <CheckCircle className="w-4 h-4" />
            <span>Tümünü Onayla ve Fiyatları Güncelle</span>
          </button>
        </div>
      </div>

      <div className="bg-slate-800/50 rounded-xl border border-slate-700/50 shadow-xl overflow-hidden backdrop-blur-sm">
        <div className="p-4 border-b border-slate-700/50 flex flex-col sm:flex-row justify-between items-stretch sm:items-center gap-3 bg-slate-800/80">
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative w-64">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                <input
                  type="text"
                  placeholder="Firma Ara..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="w-full bg-slate-900 border border-slate-700 rounded-lg pl-9 pr-4 py-2 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-500 transition-all"
                />
              </div>

              {groups.length > 0 && (
                <div className="flex items-center gap-1.5 bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5">
                  <Filter className="w-4 h-4 text-slate-400" />
                  <select
                    value={selectedGroup}
                    onChange={(e) => setSelectedGroup(e.target.value)}
                    className="bg-transparent text-xs text-white outline-none cursor-pointer"
                  >
                    <option value="ALL" className="bg-slate-900">Tüm Gruplar ({firms.length})</option>
                    {groups.map(grp => (
                      <option key={grp} value={grp} className="bg-slate-900">
                        {grp} ({firms.filter(f => f.group === grp).length})
                      </option>
                    ))}
                    <option value="UNGROUPED" className="bg-slate-900">Grupsuz Firmalar</option>
                  </select>
                </div>
              )}
            </div>

            <div className="text-xs text-slate-400">
              Listelenen: <b className="text-white font-mono">{filteredFirms.length}</b> firma
            </div>
        </div>

        <div className="w-full">
            <table className="w-full text-left border-collapse table-fixed">
            <thead>
                <tr className="bg-slate-900/50 text-slate-400 text-[10px] sm:text-[11px] uppercase tracking-wider border-b border-slate-700">
                <th className="px-2 py-3 font-medium">Firma Adı & Durum</th>
                <th className="px-2 py-3 font-medium text-center w-20 sm:w-24">Taban Kişi</th>
                <th className="px-2 py-3 font-medium text-center w-24 sm:w-28">Taban Ücret (TL)</th>
                <th className="px-2 py-3 font-medium text-center w-24 sm:w-28">Ekstra Kişi (TL)</th>
                <th className="px-2 py-3 font-medium text-center w-20 sm:w-24">İşlemler</th>
                </tr>
            </thead>
            <tbody className="divide-y divide-slate-700/50">
                {filteredFirms.length === 0 ? (
                <tr>
                    <td colSpan={5} className="px-6 py-8 text-center text-slate-400">
                    Kayıtlı veya aranan kriterde uygun firma bulunamadı.
                    </td>
                </tr>
                ) : (
                filteredFirms
                  .slice(
                    (Math.min(quotePage, Math.max(1, Math.ceil(filteredFirms.length / QUOTE_PAGE_SIZE))) - 1) * QUOTE_PAGE_SIZE,
                    Math.min(quotePage, Math.max(1, Math.ceil(filteredFirms.length / QUOTE_PAGE_SIZE))) * QUOTE_PAGE_SIZE
                  )
                  .map(firm => {
                    const q = quotes[firm.id];
                    if (!q) return null;
                    return (
                    <tr key={firm.id} className="hover:bg-slate-700/30 transition-colors">
                        <td className="px-2 py-3 align-middle overflow-hidden">
                            <div className="text-xs sm:text-sm font-medium text-slate-200 truncate" title={firm.name}>{firm.name}</div>
                            <div className="flex items-center gap-2 mt-1">
                                <span className="text-[9px] sm:text-[10px] text-slate-500 truncate">Model: {q.currentModel}</span>
                                {firm.quoteStatus === 'ONAYDA' && (
                                    <span className="text-[9px] bg-yellow-500/20 text-yellow-300 px-1.5 py-0.5 rounded flex items-center gap-1">
                                        <Clock size={10} /> Onay Bekliyor
                                    </span>
                                )}
                                {firm.quoteStatus === 'ONAYLANDI' && (
                                    <span className="text-[9px] bg-green-500/20 text-green-400 px-1.5 py-0.5 rounded flex items-center gap-1">
                                        <CheckCircle size={10} /> Onaylandı
                                    </span>
                                )}
                            </div>
                        </td>
                        <td className="px-2 py-3 align-middle">
                            <div className="flex flex-col gap-1 items-center">
                                <div className="text-[9px] sm:text-[11px] text-slate-400 line-through">{q.currentBasePersonLimit} Kişi</div>
                                <input 
                                    type="number"
                                    min="0"
                                    value={q.newBasePersonLimit || ''}
                                    onChange={(e) => handleNewValueChange(firm.id, 'newBasePersonLimit', e.target.value)}
                                    placeholder="Yeni"
                                    className="w-full max-w-[4rem] sm:max-w-[5rem] bg-slate-900 border border-slate-600 text-white rounded px-1 py-1 text-[10px] sm:text-xs text-center focus:border-blue-500 outline-none"
                                />
                            </div>
                        </td>
                        <td className="px-2 py-3 align-middle">
                            <div className="flex flex-col gap-1 items-center">
                                <div className="text-[9px] sm:text-[11px] text-slate-400 line-through truncate w-full text-center" title={`${q.currentBaseFee.toLocaleString('tr-TR')} TL`}>{`${q.currentBaseFee.toLocaleString('tr-TR')} TL`}</div>
                                <input 
                                    type="number"
                                    min="0"
                                    value={q.newBaseFee || ''}
                                    onChange={(e) => handleNewValueChange(firm.id, 'newBaseFee', e.target.value)}
                                    placeholder="Yeni"
                                    className="w-full max-w-[5rem] sm:max-w-[6rem] bg-slate-900 border border-slate-600 text-white rounded px-1 py-1 text-[10px] sm:text-xs text-center focus:border-blue-500 outline-none"
                                />
                            </div>
                        </td>
                        <td className="px-2 py-3 align-middle">
                            <div className="flex flex-col gap-1 items-center">
                                <div className="text-[9px] sm:text-[11px] text-slate-400 line-through truncate w-full text-center" title={`${q.currentExtraPersonFee.toLocaleString('tr-TR')} TL`}>{`${q.currentExtraPersonFee.toLocaleString('tr-TR')} TL`}</div>
                                <input 
                                    type="number"
                                    min="0"
                                    value={q.newExtraPersonFee || ''}
                                    onChange={(e) => handleNewValueChange(firm.id, 'newExtraPersonFee', e.target.value)}
                                    placeholder="Yeni"
                                    className="w-full max-w-[5rem] sm:max-w-[6rem] bg-slate-900 border border-slate-600 text-white rounded px-1 py-1 text-[10px] sm:text-xs text-center focus:border-blue-500 outline-none"
                                />
                            </div>
                        </td>
                        <td className="px-2 py-3 align-middle text-center">
                            <div className="flex gap-1.5 justify-center flex-wrap">
                                <button 
                                    onClick={() => handleDownloadSingleQuote(firm.id)} 
                                    disabled={isGenerating === firm.id}
                                    className={`${isGenerating === firm.id ? 'bg-slate-600' : 'bg-blue-600 hover:bg-blue-500'} text-white p-2 rounded-lg transition-colors inline-flex justify-center items-center`}
                                    title="Fiyat Teklifi PDF İndir (İndirince Onaya Düşer)"
                                >
                                    <Download size={15} className={isGenerating === firm.id ? 'animate-pulse' : ''} />
                                </button>

                                <button 
                                    onClick={() => openSendQuoteModal(firm, 'whatsapp')} 
                                    className="bg-emerald-600 hover:bg-emerald-500 text-white p-2 rounded-lg transition-colors inline-flex justify-center items-center"
                                    title="Fiyat Teklifini WhatsApp ile Gönder"
                                >
                                    <MessageSquare size={15} />
                                </button>

                                <button 
                                    onClick={() => openSendQuoteModal(firm, 'email')} 
                                    className="bg-sky-600 hover:bg-sky-500 text-white p-2 rounded-lg transition-colors inline-flex justify-center items-center"
                                    title="Fiyat Teklifini E-Posta ile Gönder"
                                >
                                    <Mail size={15} />
                                </button>

                                {firm.quoteStatus === 'ONAYDA' && (
                                    <button 
                                        onClick={() => handleApproveQuote(firm.id)}
                                        className="bg-green-600 hover:bg-green-500 text-white p-2 rounded-lg transition-colors inline-flex justify-center items-center"
                                        title="Teklifi Onayla (Yeni Fiyatları Uygula)"
                                    >
                                        <CheckCircle size={15} />
                                    </button>
                                )}
                            </div>
                        </td>
                    </tr>
                    );
                })
                )}
            </tbody>
            </table>
        </div>
        {filteredFirms.length > QUOTE_PAGE_SIZE && (() => {
          const totalQuotePages = Math.max(1, Math.ceil(filteredFirms.length / QUOTE_PAGE_SIZE));
          const safeQuotePage = Math.min(quotePage, totalQuotePages);
          return (
            <div className="flex items-center justify-between px-4 py-3 bg-slate-900/80 border-t border-slate-700 text-xs">
              <span className="text-slate-400">
                Toplam <b>{filteredFirms.length}</b> firma • Sayfa <b>{safeQuotePage}</b> / {totalQuotePages}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setQuotePage(p => Math.max(1, p - 1))}
                  disabled={safeQuotePage <= 1}
                  className="px-3 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 disabled:opacity-40"
                >
                  Önceki
                </button>
                <button
                  type="button"
                  onClick={() => setQuotePage(p => Math.min(totalQuotePages, p + 1))}
                  disabled={safeQuotePage >= totalQuotePages}
                  className="px-3 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 disabled:opacity-40"
                >
                  Sonraki
                </button>
              </div>
            </div>
          );
        })()}
      </div>

      {isEditorOpen && (
        <div className="fixed inset-0 bg-slate-900/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-slate-800 rounded-xl shadow-2xl border border-slate-700 w-full max-w-4xl max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between p-4 border-b border-slate-700 bg-slate-800/80 rounded-t-xl">
              <h2 className="text-lg font-bold text-slate-100 flex items-center gap-2">
                <Settings className="w-5 h-5 text-purple-400" />
                Şablon Düzenleyici
              </h2>
              <button 
                onClick={() => setIsEditorOpen(false)}
                className="text-slate-400 hover:text-white transition-colors"
              >
                <X size={24} />
              </button>
            </div>
            
            <div className="p-6 overflow-y-auto custom-scrollbar flex-1 space-y-6">
                <div className="bg-blue-900/20 text-blue-300 p-4 rounded-lg border border-blue-900/50 text-sm">
                    <strong>Kullanabileceğiniz Değişkenler:</strong> PDF oluşturulurken bu metinler otomatik olarak değiştirilir.
                    <ul className="list-disc ml-5 mt-2 space-y-1">
                        <li><code>{`{{FIRMA_ADI}}`}</code> : Tablodaki firmanın adı</li>
                        <li><code>{`{{YIL}}`}</code> : Seçilen Teklif Yılı (Örn: 2026)</li>
                        <li><code>{`{{ESKI_YIL}}`}</code> : Seçilen Teklif Yılı - 1 (Örn: 2025)</li>
                    </ul>
                </div>

                <div className="space-y-2">
                    <label className="text-sm font-medium text-slate-300 block">Üst Metin (Tablodan Önceki Kısım)</label>
                    <div className="bg-white text-black rounded-lg overflow-hidden border border-slate-600">
                        <ReactQuill theme="snow" value={introText} onChange={setIntroText} modules={modules} className="h-48" />
                    </div>
                    <div className="h-10"></div>
                </div>

                <div className="space-y-2">
                    <label className="text-sm font-medium text-slate-300 block">Alt Metin (Tablodan Sonraki Kısım)</label>
                    <div className="bg-white text-black rounded-lg overflow-hidden border border-slate-600">
                        <ReactQuill theme="snow" value={footerText} onChange={setFooterText} modules={modules} className="h-48" />
                    </div>
                    <div className="h-10"></div>
                </div>
            </div>

            <div className="p-4 border-t border-slate-700 bg-slate-800/80 rounded-b-xl flex justify-end gap-3">
              <button
                onClick={() => setIsEditorOpen(false)}
                className="px-4 py-2 rounded-lg text-sm font-medium text-slate-300 hover:text-white bg-slate-700 hover:bg-slate-600 transition-colors"
              >
                İptal
              </button>
              <button
                onClick={handleSaveTemplates}
                className="px-4 py-2 rounded-lg text-sm font-medium text-white bg-purple-600 hover:bg-purple-500 transition-colors flex items-center gap-2 shadow-lg shadow-purple-900/20"
              >
                <Save size={16} /> Şablonu Kaydet
              </button>
            </div>
          </div>
        </div>
      )}
      {sendModalFirm && (
        <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-slate-900 rounded-2xl shadow-2xl border border-slate-700 w-full max-w-xl flex flex-col overflow-hidden">
            <div className="flex items-center justify-between p-4 border-b border-slate-800 bg-slate-950/70">
              <div>
                <h3 className="text-base font-bold text-white flex items-center gap-2">
                  <Send size={18} className="text-emerald-400" />
                  <span>Fiyat Teklifini Gönder</span>
                </h3>
                <p className="text-xs text-slate-400 mt-0.5 truncate max-w-md">{sendModalFirm.name}</p>
              </div>
              <button
                onClick={() => !isSendingQuote && setSendModalFirm(null)}
                className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800"
              >
                <X size={20} />
              </button>
            </div>

            <div className="p-4 space-y-4 overflow-y-auto max-h-[75vh]">
              {/* Kanal Seçimi */}
              <div>
                <label className="text-xs font-semibold text-slate-400 block mb-1.5">Gönderim Kanalı</label>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setSendChannel('whatsapp')}
                    className={`py-2 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 border transition-all ${
                      sendChannel === 'whatsapp'
                        ? 'bg-emerald-600/20 border-emerald-500 text-emerald-300'
                        : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                    }`}
                  >
                    <MessageSquare size={15} />
                    <span>WhatsApp</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSendChannel('email')}
                    className={`py-2 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 border transition-all ${
                      sendChannel === 'email'
                        ? 'bg-sky-600/20 border-sky-500 text-sky-300'
                        : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                    }`}
                  >
                    <Mail size={15} />
                    <span>E-Posta</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSendChannel('both')}
                    className={`py-2 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 border transition-all ${
                      sendChannel === 'both'
                        ? 'bg-purple-600/20 border-purple-500 text-purple-300'
                        : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                    }`}
                  >
                    <Send size={15} />
                    <span>Her İkisi</span>
                  </button>
                </div>
              </div>

              {/* Telefon ve/veya E-Posta */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {(sendChannel === 'whatsapp' || sendChannel === 'both') && (
                  <div className={sendChannel === 'whatsapp' ? 'sm:col-span-2' : ''}>
                    <label className="text-xs font-semibold text-slate-400 block mb-1">WhatsApp Telefon Numarası</label>
                    <input
                      type="tel"
                      value={sendPhone}
                      onChange={e => setSendPhone(e.target.value)}
                      placeholder="05XX XXX XX XX"
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white font-mono focus:border-emerald-500 outline-none"
                    />
                  </div>
                )}
                {(sendChannel === 'email' || sendChannel === 'both') && (
                  <div className={sendChannel === 'email' ? 'sm:col-span-2' : ''}>
                    <label className="text-xs font-semibold text-slate-400 block mb-1">E-Posta Adresi</label>
                    <input
                      type="email"
                      value={sendEmail}
                      onChange={e => setSendEmail(e.target.value)}
                      placeholder="yetkili@firma.com"
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:border-sky-500 outline-none"
                    />
                  </div>
                )}
              </div>

              {(sendChannel === 'email' || sendChannel === 'both') && (
                <div>
                  <label className="text-xs font-semibold text-slate-400 block mb-1">E-Posta Konusu</label>
                  <input
                    type="text"
                    value={sendSubject}
                    onChange={e => setSendSubject(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:border-sky-500 outline-none"
                  />
                </div>
              )}

              <div>
                <label className="text-xs font-semibold text-slate-400 block mb-1">Mesaj Metni (PDF otomatik eklenir)</label>
                <textarea
                  rows={5}
                  value={sendMessage}
                  onChange={e => setSendMessage(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:border-blue-500 outline-none resize-y"
                />
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={saveContactToFirm}
                  onChange={e => setSaveContactToFirm(e.target.checked)}
                  className="rounded border-slate-600 bg-slate-900 text-emerald-500 focus:ring-0"
                />
                <span>Girilen telefon / e-posta bilgisini firma kartına da kaydet</span>
              </label>

              {sendFeedback && (
                <div
                  className={`p-3 rounded-xl text-xs font-medium border ${
                    sendFeedback.type === 'success'
                      ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-300'
                      : 'bg-rose-500/10 border-rose-500/40 text-rose-300'
                  }`}
                >
                  {sendFeedback.text}
                </div>
              )}
            </div>

            <div className="p-4 border-t border-slate-800 bg-slate-950/70 flex justify-end gap-2">
              <button
                type="button"
                disabled={isSendingQuote}
                onClick={() => setSendModalFirm(null)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-700 transition-colors"
              >
                Vazgeç
              </button>
              <button
                type="button"
                disabled={isSendingQuote}
                onClick={handleConfirmSendQuote}
                className="px-5 py-2 rounded-xl text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-500 transition-colors flex items-center gap-2 shadow-lg disabled:opacity-50"
              >
                {isSendingQuote ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
                <span>{isSendingQuote ? 'PDF Hazırlanıp Gönderiliyor...' : 'PDF ile Gönder'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default Quotes;
