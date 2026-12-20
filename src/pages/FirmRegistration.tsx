/* Copyright (c) 2026 Mehmet Emin Sezgin (szgn_emin) <m.e.sezgin04@gmail.com>. Lisans: PolyForm Noncommercial 1.0.0 — Kaynak kod açıktır; yazılı izin olmadan satılamaz, ticari amaçla kullanılamaz veya ücretli bir sisteme dahil edilemez. */

import React, { useState, useEffect, useMemo } from 'react';
import { db, fetchWithAuth } from '../services/db';
import { 
  Save, Building2, CheckCircle2, Trash2, Edit, Plus, X, Network, Stethoscope, 
  CheckSquare, Square, Search, FileText, Upload, Folder, Settings, Phone, Mail, 
  User, MapPin, Hash, DollarSign, Layers, PauseCircle, PlayCircle 
} from 'lucide-react';
import { InvoiceType, Firm, PricingModel, PricingTier, ServiceType } from '../types';
import * as XLSX from 'xlsx';
import { v4 as uuidv4 } from 'uuid';
import { GroupManagerModal } from '../components/GroupManagerModal';
import { ActionOtpModal } from '../components/ActionOtpModal';
import { trIncludes } from '../utils/turkishSearch';

const tryCurrencyFormatter = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY' });

const FirmRegistration = () => {
  const initialFormState: Omit<Firm, 'id'> = {
    name: '',
    parentFirmId: '',
    basePersonLimit: 10,
    baseFee: 1000,
    extraPersonFee: 50,
    expertPercentage: 60,
    doctorPercentage: 40,
    defaultInvoiceType: InvoiceType.E_FATURA,
    taxNumber: '',
    phone: '',
    email: '',
    contactPerson: '',
    address: '',
    group: '',
    yearlyFee: 0,
    pricingModel: PricingModel.STANDARD,
    tolerancePercentage: 10,
    tiers: [],
    serviceType: ServiceType.BOTH,
    isKdvExcluded: false, // Varsayılan KDV Dahil
    dangerClass: 'Tehlikeli',
    shortName: '',
    assignedDoctor: '',
    assignedSpecialist: '',
    defaultPaymentMethod: 'INVOICE',
    // İkincil Model Varsayılanları
    hasSecondaryModel: false,
    secondaryPricingModel: PricingModel.STANDARD,
    secondaryBaseFee: 0,
    secondaryBasePersonLimit: 0,
    secondaryExtraPersonFee: 0,
    secondaryTiers: []
  };

  const [formData, setFormData] = useState<Firm | Omit<Firm, 'id'>>(initialFormState);
  const [isEditing, setIsEditing] = useState(false);
  const [successMessage, setSuccessMessage] = useState('');
  const [existingFirms, setExistingFirms] = useState<Firm[]>([]);
  const [selectedFirms, setSelectedFirms] = useState<string[]>([]);
  const [firmGroups, setFirmGroups] = useState<string[]>([]);
  const [selectedGroupFilter, setSelectedGroupFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ACTIVE' | 'PASSIVE' | 'ALL'>('ACTIVE');
  const [isGroupModalOpen, setIsGroupModalOpen] = useState(false);
  const [deleteOtpTarget, setDeleteOtpTarget] = useState<{
    mode: 'single' | 'bulk';
    ids: string[];
    reasonDetail: string;
  } | null>(null);
  
  // Arama State
  const [searchTerm, setSearchTerm] = useState('');
  const [firmListPage, setFirmListPage] = useState(1);
  const FIRM_PAGE_SIZE = 50;
  const [tetkikSpecialists, setTetkikSpecialists] = useState<string[]>([]);
  const [tetkikDoctors, setTetkikDoctors] = useState<string[]>([]);
  
  // Excel Eşleşme State'i
  const [mappingData, setMappingData] = useState<any[] | null>(null);
  const [mappingPage, setMappingPage] = useState(1);
  const mappingItemsPerPage = 50;
  
  // Tier state helpers
  const [newTier, setNewTier] = useState<PricingTier>({ min: 0, max: 0, price: 0 });
  const [newSecTier, setNewSecTier] = useState<PricingTier>({ min: 0, max: 0, price: 0 });

  const [newSgkInput, setNewSgkInput] = useState('');

  const handleAddSgk = () => {
      if(!newSgkInput.trim()) return;
      const currentSgks = formData.sgkNumber ? formData.sgkNumber.split(',').map(s => s.trim()).filter(Boolean) : [];
      if(!currentSgks.includes(newSgkInput.trim())) {
          currentSgks.push(newSgkInput.trim());
          setFormData({ ...formData, sgkNumber: currentSgks.join(', ') });
      }
      setNewSgkInput('');
  };

  const handleRemoveSgk = (sgkToRemove: string) => {
      const currentSgks = formData.sgkNumber ? formData.sgkNumber.split(',').map(s => s.trim()).filter(Boolean) : [];
      const newSgks = currentSgks.filter(s => s !== sgkToRemove);
      setFormData({ ...formData, sgkNumber: newSgks.join(', ') });
  };

  const loadFirms = () => {
    setExistingFirms(db.getFirms());
    setFirmGroups(db.getFirmGroups());
    setSelectedFirms([]);
  };

  useEffect(() => {
    loadFirms();
    const unsubscribe = db.subscribe(() => {
      loadFirms();
    });
    fetchWithAuth('/api/personnel/from-tetkik')
      .then(r => r.json())
      .then(data => {
        if (data?.success) {
          setTetkikSpecialists(Array.isArray(data.specialists) ? data.specialists : []);
          setTetkikDoctors(Array.isArray(data.doctors) ? data.doctors : []);
        }
      })
      .catch(() => {});
    return () => {
      unsubscribe();
    };
  }, []);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    const { name, value, type } = e.target;
    
    // Checkbox kontrolü
    if (type === 'checkbox') {
        setFormData(prev => ({
            ...prev,
            [name]: (e.target as HTMLInputElement).checked
        }));
        return;
    }

    const numericFields = [
      'basePersonLimit', 'baseFee', 'extraPersonFee', 'expertPercentage', 'doctorPercentage',
      'yearlyFee', 'tolerancePercentage', 'secondaryBaseFee', 'secondaryBasePersonLimit',
      'secondaryExtraPersonFee', 'currentBalance', 'initialBalance', 'vatRate'
    ];

    const isNumeric = type === 'number' || numericFields.includes(name);
    const nonNegativeFields = [
      'basePersonLimit', 'baseFee', 'extraPersonFee', 'expertPercentage', 'doctorPercentage',
      'yearlyFee', 'tolerancePercentage', 'secondaryBaseFee', 'secondaryBasePersonLimit',
      'secondaryExtraPersonFee', 'vatRate'
    ];
    const percentFields = ['expertPercentage', 'doctorPercentage', 'tolerancePercentage', 'vatRate'];

    let finalVal: any = value;
    if (name === 'taxNumber') {
      finalVal = String(value).replace(/\D/g, '').slice(0, 11);
    } else if (isNumeric) {
      if (value === '') {
        finalVal = '';
      } else {
        let num = Number(value);
        if (!Number.isFinite(num)) num = 0;
        if (nonNegativeFields.includes(name)) num = Math.max(0, num);
        if (percentFields.includes(name)) num = Math.min(100, num);
        else if (name.toLowerCase().includes('limit')) num = Math.min(100000, num);
        else num = Math.min(100000000, num);
        finalVal = num;
      }
    }

    setFormData(prev => ({
      ...prev,
      [name]: finalVal
    }));
  };

  // --- Tier Yönetimi (Ana Model) ---
  const handleAddTier = () => {
    if (newTier.max <= newTier.min) return alert("Maksimum değer minimumdan büyük olmalı.");
    setFormData(prev => ({
      ...prev,
      tiers: [...(prev.tiers || []), newTier]
    }));
    setNewTier({ min: newTier.max + 1, max: newTier.max + 11, price: 0 });
  };
  const removeTier = (index: number) => {
    setFormData(prev => ({ ...prev, tiers: prev.tiers?.filter((_, i) => i !== index) }));
  };

  // --- Tier Yönetimi (İkincil Model) ---
  const handleAddSecTier = () => {
    if (newSecTier.max <= newSecTier.min) return alert("Maksimum değer minimumdan büyük olmalı.");
    setFormData(prev => ({
      ...prev,
      secondaryTiers: [...(prev.secondaryTiers || []), newSecTier]
    }));
    setNewSecTier({ min: newSecTier.max + 1, max: newSecTier.max + 11, price: 0 });
  };
  const removeSecTier = (index: number) => {
    setFormData(prev => ({ ...prev, secondaryTiers: prev.secondaryTiers?.filter((_, i) => i !== index) }));
  };
  // --- EXCEL ILE FIRMA GUNCELLEME ---
  const handleExcelImport = (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;

      const reader = new FileReader();
      reader.onload = (evt) => {
          try {
              const bstr = evt.target?.result;
              const wb = XLSX.read(bstr, { type: 'binary' });
              const wsname = wb.SheetNames[0];
              const ws = wb.Sheets[wsname];
              const rawData = XLSX.utils.sheet_to_json<any[]>(ws, { header: 1 });

              let headerRowIdx = -1;
              for (let i = 0; i < rawData.length; i++) {
                  if (rawData[i] && rawData[i].length > 0 && String(rawData[i][0]).length > 2) {
                      headerRowIdx = i;
                      break;
                  }
              }

              if (headerRowIdx === -1) {
                  alert("Geçerli bir Excel formatı bulunamadı.");
                  return;
              }

              const headers = rawData[headerRowIdx].map((h: any) => String(h || "").toLowerCase());
              
              let nameIdx = -1;
              let taxIdx = -1;
              let dangerIdx = -1;
              let addressIdx = -1;
              let countIdx = -1;
              let sgkIdx = -1;
              
              headers.forEach((h: string, idx: number) => {
                  if (h.includes("unvan") || h.includes("firma")) nameIdx = idx;
                  else if (h.includes("vergi") || h.includes("v.n")) taxIdx = idx;
                  else if (h.includes("tehlike")) dangerIdx = idx;
                  else if (h.includes("adres")) addressIdx = idx;
                  else if (h.includes("sgk") || h.includes("detsis") || h.includes("sicil")) sgkIdx = idx;
                  else if (h.match(/(çalışan|personel|sayı|calisan)/) && !h.match(/(görevlendirilen|tc|t\.c|kimlik|no|kod|tel|vergi|il|ilçe|ad soyad|onaylayan|tanımlayan)/)) countIdx = idx;
              });

              if (nameIdx === -1) {
                  alert("Firma adı / unvan sütunu bulunamadı!");
                  return;
              }
              
              const currentFirms = db.getFirms();
              const proposedMappings: any[] = [];

              for (let i = headerRowIdx + 1; i < rawData.length; i++) {
                  const row = rawData[i];
                  if (!row || !row[nameIdx]) continue;

                  const rawName = String(row[nameIdx]).trim();
                  if (rawName.length < 3) continue;

                  const xlTax = taxIdx !== -1 && row[taxIdx] ? String(row[taxIdx]).trim() : '';
                  const xlSgk = sgkIdx !== -1 && row[sgkIdx] ? String(row[sgkIdx]).trim() : '';
                  let matchedFirm = null;

                  const hasSgk = (dbSgk: string | undefined, search: string) => {
                      if (!dbSgk) return false;
                      return dbSgk.split(',').map(s => s.trim()).includes(search.trim());
                  };

                  if (xlSgk) {
                      matchedFirm = currentFirms.find(f => hasSgk(f.sgkNumber, xlSgk));
                  }

                  if (!matchedFirm && xlTax) {
                      matchedFirm = currentFirms.find(f => f.taxNumber === xlTax);
                  }

                  const normalize = (text: string) => {
                      if(!text) return '';
                      let cleaned = String(text)
                          .replace(/İ/g, 'I').replace(/i/g, 'I').replace(/ı/g, 'I').replace(/I/g, 'I')
                          .replace(/Ğ/g, 'G').replace(/ğ/g, 'G').replace(/Ü/g, 'U').replace(/ü/g, 'U')
                          .replace(/Ş/g, 'S').replace(/ş/g, 'S').replace(/Ö/g, 'O').replace(/ö/g, 'O')
                          .replace(/Ç/g, 'C').replace(/ç/g, 'C')
                          .toUpperCase()
                          .replace(/[^A-Z0-9 ]/g, ' ') 
                          .replace(/\s+/g, ' ')
                          .trim();
                          
                      let withoutSuffix = cleaned.replace(/\b(LTD|STI|SAN|TIC|AS|A S|VE|LIMITED|SIRKETI|TICARET|ANONIM|SANAYI)\b/g, '').replace(/\s+/g, ' ').trim();
                      // Eğer şirket ismi sadece "TİCARET" kelimesinden falan oluşuyorsa boş dönmesin
                      return withoutSuffix.length > 2 ? withoutSuffix : cleaned;
                  };

                  if (xlSgk) {
                      matchedFirm = currentFirms.find(f => hasSgk(f.sgkNumber, xlSgk));
                  }

                  if (!matchedFirm && xlTax) {
                      matchedFirm = currentFirms.find(f => f.taxNumber === xlTax);
                  }

                  if (!matchedFirm) {
                      const cleanSearch = normalize(rawName);
                      
                      // 1. TAM İSİM EŞLEŞMESİ (Temizlenmiş)
                      matchedFirm = currentFirms.find(f => {
                          const fClean = normalize(f.name || '');
                          if (fClean.length < 3 || cleanSearch.length < 3) return false;
                          
                          // ŞUBE KONTROLÜ: İsim aynı olsa da SGK numaraları Excel ile çakışıyorsa eşleştirme.
                          const isNameMatch = fClean === cleanSearch;
                          if (isNameMatch) {
                              if (xlSgk && f.sgkNumber && !hasSgk(f.sgkNumber, xlSgk)) return false;
                              if (xlTax && f.taxNumber && f.taxNumber !== xlTax) return false;
                              return true;
                          }
                          return false;
                      });
                      
                      // 2. KISMİ İSİM EŞLEŞMESİ (Alt Küme - Daha Güvenli)
                      if (!matchedFirm) {
                          const excelTokens = cleanSearch.split(' ');
                          let bestMatch = null;
                          let maxDbTokenCount = 0;

                          for (const f of currentFirms) {
                              if (xlSgk && f.sgkNumber && !hasSgk(f.sgkNumber, xlSgk)) continue;
                              if (xlTax && f.taxNumber && f.taxNumber !== xlTax) continue;

                              const fClean = normalize(f.name || '');
                              if (fClean.length >= 4 && cleanSearch.length >= 4) {
                                  const dbTokens = fClean.split(' ');
                                  
                                  // dbTokens içindeki HER kelimenin, excelTokens içinde tam veya başlangıç olarak geçmesi gerekir
                                  // (Sadece "ALİ" yazıyorsa "ALİ İNŞAAT" ile eşleşir)
                                  const isSubset = dbTokens.every(dt => 
                                      dt.length >= 3 && excelTokens.some(et => et === dt || et.startsWith(dt))
                                  );

                                  if (isSubset) {
                                      // Eğer birden fazla altküme eşleşmesi varsa, daha uzun kelime sayısına sahip olanı seç (daha spesifik olan)
                                      if (dbTokens.length > maxDbTokenCount) {
                                          maxDbTokenCount = dbTokens.length;
                                          bestMatch = f;
                                      }
                                  }
                              }
                          }
                          if (bestMatch) matchedFirm = bestMatch;
                      }
                  }

                  const xlDanger = dangerIdx !== -1 && row[dangerIdx] ? String(row[dangerIdx]).trim() : '';
                  const xlAddress = addressIdx !== -1 && row[addressIdx] ? String(row[addressIdx]).trim() : '';
                  const xlCount = countIdx !== -1 && row[countIdx] ? parseInt(String(row[countIdx]).replace(/[^0-9]/g, '')) : 0;
                  
                  let mappedDanger = '';
                  if (xlDanger.toLowerCase().includes("çok") || xlDanger.toLowerCase().includes("cok")) mappedDanger = "Çok Tehlikeli";
                  else if (xlDanger.toLowerCase().includes("az")) mappedDanger = "Az Tehlikeli";
                  else if (xlDanger.toLowerCase().includes("tehlike")) mappedDanger = "Tehlikeli";

                  proposedMappings.push({
                      id: uuidv4(),
                      excelName: rawName,
                      excelTax: xlTax,
                      excelDanger: mappedDanger,
                      excelAddress: xlAddress,
                      excelCount: isNaN(xlCount) ? 0 : xlCount,
                      excelSgk: xlSgk,
                      matchedFirmId: matchedFirm ? matchedFirm.id : 'NEW'
                  });
              }

              proposedMappings.sort((a, b) => String(a.excelName ?? '').localeCompare(String(b.excelName ?? ''), 'tr'));
              setMappingData(proposedMappings);
              setMappingPage(1);
          } catch (error: any) {
              console.error(error);
              alert("Excel okunurken bir hata oluştu: " + (error?.message || error));
          }
      };
      reader.readAsBinaryString(file);
      e.target.value = ''; // Reset file input
  };

  const updateMappingItem = (id: string, matchedFirmId: string) => {
      setMappingData(prev => prev?.map(m => m.id === id ? { ...m, matchedFirmId } : m) || null);
  };

  const handleApplyMapping = () => {
      if (!mappingData) return;
      
      const currentFirms = db.getFirms();
      const newFirmsToSave = [...currentFirms];
      let updatedCount = 0;
      let newCount = 0;

      mappingData.forEach(mapping => {
          if (mapping.matchedFirmId === 'IGNORE') return;

          if (mapping.matchedFirmId === 'NEW') {
              newFirmsToSave.push({
                  id: uuidv4(),
                  name: mapping.excelName,
                  taxNumber: mapping.excelTax,
                  sgkNumber: mapping.excelSgk,
                  dangerClass: mapping.excelDanger,
                  address: mapping.excelAddress,
                  basePersonLimit: mapping.excelCount || 10,
                  baseFee: 1000,
                  extraPersonFee: 50,
                  expertPercentage: 60,
                  doctorPercentage: 40,
                  defaultInvoiceType: InvoiceType.E_FATURA,
                  yearlyFee: 0,
                  pricingModel: PricingModel.STANDARD,
                  tolerancePercentage: 10,
                  tiers: [],
                  serviceType: ServiceType.BOTH,
                  isKdvExcluded: false,
                  hasSecondaryModel: false,
                  secondaryPricingModel: PricingModel.STANDARD,
                  secondaryBaseFee: 0,
                  secondaryBasePersonLimit: 0,
                  secondaryExtraPersonFee: 0,
                  secondaryTiers: []
              });
              newCount++;
          } else {
              const firmToUpdate = newFirmsToSave.find(f => f.id === mapping.matchedFirmId);
              if (firmToUpdate) {
                  let changed = false;
                  if (mapping.excelTax && firmToUpdate.taxNumber !== mapping.excelTax) { firmToUpdate.taxNumber = mapping.excelTax; changed = true; }
                  
                  if (mapping.excelSgk) {
                      if (!firmToUpdate.sgkNumber) {
                          firmToUpdate.sgkNumber = mapping.excelSgk;
                          changed = true;
                      } else {
                          const existingSgks = firmToUpdate.sgkNumber.split(',').map((s: string) => s.trim());
                          if (!existingSgks.includes(mapping.excelSgk.trim())) {
                              firmToUpdate.sgkNumber += `, ${mapping.excelSgk.trim()}`;
                              changed = true;
                          }
                      }
                  }

                  if (mapping.excelDanger && firmToUpdate.dangerClass !== mapping.excelDanger) { firmToUpdate.dangerClass = mapping.excelDanger; changed = true; }
                  if (mapping.excelAddress && firmToUpdate.address !== mapping.excelAddress) { firmToUpdate.address = mapping.excelAddress; changed = true; }
                  if (mapping.excelName && firmToUpdate.name !== mapping.excelName) { firmToUpdate.name = mapping.excelName; changed = true; }
                  if (changed) updatedCount++;
              }
          }
      });

      db.saveFirms(newFirmsToSave);
      loadFirms();
      setMappingData(null);
      setSuccessMessage(`Eşleşme Tamamlandı! ${updatedCount} firma güncellendi, ${newCount} yeni firma eklendi.`);
      setTimeout(() => setSuccessMessage(''), 8000);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    window.focus();

    const toNum = (v: any) => (v === '' || v === undefined || v === null) ? 0 : (Number.isFinite(Number(v)) ? Number(v) : 0);
    const normalizedPayload: any = {
      ...formData,
      name: String(formData.name || '').trim(),
      basePersonLimit: toNum(formData.basePersonLimit),
      baseFee: toNum(formData.baseFee),
      extraPersonFee: toNum(formData.extraPersonFee),
      expertPercentage: toNum(formData.expertPercentage),
      doctorPercentage: toNum(formData.doctorPercentage),
      yearlyFee: toNum(formData.yearlyFee),
      tolerancePercentage: toNum(formData.tolerancePercentage),
      secondaryBaseFee: toNum(formData.secondaryBaseFee),
      secondaryBasePersonLimit: toNum(formData.secondaryBasePersonLimit),
      secondaryExtraPersonFee: toNum(formData.secondaryExtraPersonFee),
    };

    if (!normalizedPayload.name) {
      alert('Firma adı zorunludur.');
      return;
    }

    try {
      if (isEditing && 'id' in formData) {
        await db.updateFirm(normalizedPayload as Firm);
        setSuccessMessage(`${normalizedPayload.name} güncellendi.`);
      } else {
        await db.addFirm(normalizedPayload);
        setSuccessMessage(`${normalizedPayload.name} kaydedildi.`);
      }

      setFormData(initialFormState);
      setIsEditing(false);
      loadFirms();
      setTimeout(() => setSuccessMessage(''), 3000);
    } catch (err: any) {
      alert('Firma kaydedilemedi: ' + (err?.message || 'Sunucu hatası'));
    }
  };

  const handleEdit = (firm: Firm) => {
    setFormData(firm);
    setIsEditing(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleDelete = (id: string, name: string) => {
    setDeleteOtpTarget({
      mode: 'single',
      ids: [id],
      reasonDetail: `Firma Silme: ${name}`
    });
  };

  const handleTogglePassive = async (firm: Firm) => {
    const willBePassive = !firm.isPassive;
    const msg = willBePassive
      ? `"${firm.name}" firmasını PASİFE almak istediğinize emin misiniz?\n\nPasife alınan firma artık Fatura Hazırlık, Fiyat Teklifi ve Sevk ekranlarında görünmez. Geçmiş cari hareketleri silinmez; Excel'de gelirse pasif firma uyarısı verilir.`
      : `"${firm.name}" firmasını tekrar AKTİF yapmak istediğinize emin misiniz?`;
    if (!window.confirm(msg)) return;

    const updated: Firm = {
      ...firm,
      isPassive: willBePassive,
      passiveDate: willBePassive ? new Date().toISOString() : undefined
    };
    try {
      await db.updateFirm(updated);
      db.syncFirmPassiveToTetkik(firm.id, firm.name, willBePassive);
      setSuccessMessage(willBePassive ? `"${firm.name}" pasife alındı.` : `"${firm.name}" tekrar aktife alındı.`);
      setTimeout(() => setSuccessMessage(''), 3000);
      loadFirms();
    } catch (err: any) {
      alert('Firma durumu güncellenemedi: ' + (err?.message || 'Sunucu hatası'));
    }
  };

  const handleBulkTogglePassive = async (makePassive: boolean) => {
    if (selectedFirms.length === 0) return;
    const label = makePassive ? 'PASİFE' : 'AKTİFE';
    if (!window.confirm(`Seçili ${selectedFirms.length} firmayı ${label} almak istediğinize emin misiniz?`)) return;

    const nowIso = new Date().toISOString();
    try {
      for (const id of selectedFirms) {
        const f = existingFirms.find(x => x.id === id);
        if (!f) continue;
        await db.updateFirm({
          ...f,
          isPassive: makePassive,
          passiveDate: makePassive ? nowIso : undefined
        });
        db.syncFirmPassiveToTetkik(f.id, f.name, makePassive);
      }
      setSelectedFirms([]);
      setSuccessMessage(`${selectedFirms.length} firma ${makePassive ? 'pasife' : 'aktife'} alındı.`);
      setTimeout(() => setSuccessMessage(''), 3000);
      loadFirms();
    } catch (err: any) {
      alert('Toplu güncelleme hatası: ' + (err?.message || 'Sunucu hatası'));
    }
  };

  const handleCancelEdit = () => {
    setFormData(initialFormState);
    setIsEditing(false);
  };

  // --- TOPLU SİLME ---
  const toggleSelectAll = () => {
      if (selectedFirms.length === filteredFirms.length) setSelectedFirms([]);
      else setSelectedFirms(filteredFirms.map(f => f.id));
  };
  const toggleSelect = (id: string) => {
      if (selectedFirms.includes(id)) setSelectedFirms(selectedFirms.filter(s => s !== id));
      else setSelectedFirms([...selectedFirms, id]);
  };
  const handleBulkDelete = () => {
      if (selectedFirms.length === 0) return;
      setDeleteOtpTarget({
          mode: 'bulk',
          ids: [...selectedFirms],
          reasonDetail: `Toplu Firma Silme (${selectedFirms.length} Firma)`
      });
  };

  const activeFirmCount = useMemo(() => existingFirms.filter(f => !f.isPassive).length, [existingFirms]);
  const passiveFirmCount = useMemo(() => existingFirms.filter(f => f.isPassive).length, [existingFirms]);

  const parentFirmOptions = useMemo(() => {
    const currentId = isEditing ? (formData as Firm).id : '';
    return existingFirms.filter(f => !f.isPassive && !f.parentFirmId && f.id !== currentId);
  }, [existingFirms, isEditing, formData]);

  const filteredFirms = useMemo(() => {
    return existingFirms.filter(f => {
      if (statusFilter === 'ACTIVE' && f.isPassive) return false;
      if (statusFilter === 'PASSIVE' && !f.isPassive) return false;
      const matchesSearch =
        !searchTerm.trim() ||
        trIncludes(f.name, searchTerm) ||
        trIncludes(f.taxNumber, searchTerm) ||
        trIncludes(f.contactPerson, searchTerm) ||
        trIncludes(f.email, searchTerm);
      const matchesGroup = selectedGroupFilter === 'ALL'
        ? true
        : (selectedGroupFilter === 'UNGROUPED' ? !f.group : f.group === selectedGroupFilter);
      return matchesSearch && matchesGroup;
    });
  }, [existingFirms, statusFilter, searchTerm, selectedGroupFilter]);

  // --- RENDER HELPERS ---
  const renderPricingFields = (prefix: '' | 'secondary', model: PricingModel, tiers: PricingTier[], tierSetter: any, tierRemover: any, newTierState: any, newTierStateSetter: any) => {
      const getField = (f: string) => prefix ? `secondary${f.charAt(0).toUpperCase() + f.slice(1)}` : f;
      
      return (
        <div className="space-y-4">
             {(model === PricingModel.STANDARD || model === PricingModel.TOLERANCE) && (
                <div className="grid grid-cols-2 gap-2">
                    <div>
                        <label className="block text-xs font-medium text-slate-400 mb-1">Taban Kişi</label>
                        <input type="number" name={getField('basePersonLimit')} value={(formData as any)[getField('basePersonLimit')] || 0} onChange={handleChange} className="w-full bg-slate-900 border border-slate-600 rounded px-3 py-2 text-white text-sm" />
                    </div>
                    <div>
                        <label className="block text-xs font-medium text-slate-400 mb-1">Taban Ücret</label>
                        <input type="number" name={getField('baseFee')} value={(formData as any)[getField('baseFee')] || 0} onChange={handleChange} className="w-full bg-slate-900 border border-slate-600 rounded px-3 py-2 text-white text-sm" />
                    </div>
                    <div>
                        <label className="block text-xs font-medium text-slate-400 mb-1">Ekstra Kişi Başı</label>
                        <input type="number" name={getField('extraPersonFee')} value={(formData as any)[getField('extraPersonFee')] || 0} onChange={handleChange} className="w-full bg-slate-900 border border-slate-600 rounded px-3 py-2 text-white text-sm" />
                    </div>
                     {model === PricingModel.TOLERANCE && !prefix && (
                         <div>
                            <label className="block text-xs font-medium text-yellow-400 mb-1">Tolerans (%)</label>
                            <input type="number" name="tolerancePercentage" value={formData.tolerancePercentage} onChange={handleChange} className="w-full bg-slate-900 border border-yellow-500/50 rounded px-3 py-2 text-white text-sm" />
                        </div>
                    )}
                </div>
            )}

            {model === PricingModel.TIERED && (
                <div className="bg-slate-900/50 p-3 rounded border border-slate-700">
                    <div className="flex gap-2 items-end mb-2">
                        <input type="number" placeholder="Min" value={newTierState.min} onChange={e => newTierStateSetter((p:any) => ({...p, min: Number(e.target.value)}))} className="w-16 bg-slate-800 border border-slate-600 rounded px-2 py-1 text-white text-xs" />
                        <input type="number" placeholder="Max" value={newTierState.max} onChange={e => newTierStateSetter((p:any) => ({...p, max: Number(e.target.value)}))} className="w-16 bg-slate-800 border border-slate-600 rounded px-2 py-1 text-white text-xs" />
                        <input type="number" placeholder="Fiyat" value={newTierState.price} onChange={e => newTierStateSetter((p:any) => ({...p, price: Number(e.target.value)}))} className="w-20 bg-slate-800 border border-slate-600 rounded px-2 py-1 text-white text-xs" />
                        <button type="button" onClick={tierSetter} className="bg-blue-600 text-white p-1 rounded"><Plus className="w-3 h-3" /></button>
                    </div>
                    <div className="space-y-1 max-h-32 overflow-y-auto">
                        {tiers?.map((tier, idx) => (
                            <div key={idx} className="flex justify-between bg-slate-800 p-1.5 rounded text-xs">
                                <span>{tier.min}-{tier.max} Kişi</span>
                                <span className="text-blue-400">{tier.price} TL</span>
                                <button type="button" onClick={() => tierRemover(idx)} className="text-rose-500"><X className="w-3 h-3" /></button>
                            </div>
                        ))}
                    </div>
                     <div className="mt-2 pt-2 border-t border-slate-700">
                        <label className="block text-xs font-medium text-slate-400">Limit Dışı Ekstra</label>
                        <input type="number" name={getField('extraPersonFee')} value={(formData as any)[getField('extraPersonFee')] || 0} onChange={handleChange} className="w-full bg-slate-900 border border-slate-600 rounded px-2 py-1 text-white text-sm mt-1" />
                    </div>
                </div>
            )}
        </div>
      );
  }

  if (mappingData) {
      return (
          <div className="max-w-5xl mx-auto animate-in slide-in-from-right-4 duration-500 pb-12">
            <header className="mb-8 flex flex-col md:flex-row justify-between md:items-center gap-2">
                <div>
                    <h2 className="text-3xl font-bold text-slate-100 flex items-center gap-3">
                        <Upload className="w-8 h-8 text-emerald-500" />
                        Excel Firma Eşleştirme
                    </h2>
                    <p className="text-slate-400 mt-2">Sistemdeki mevcut firmalarla Excel satırlarını eşleştirin veya yeni firma olarak ekleyin.</p>
                </div>
                <div className="flex gap-2">
                    <button onClick={() => setMappingData(null)} className="px-4 py-2 bg-slate-800 text-white rounded hover:bg-slate-700 transition-colors">İptal</button>
                    <button onClick={handleApplyMapping} className="px-4 py-2 bg-emerald-600 text-white rounded hover:bg-emerald-500 flex items-center gap-2 transition-colors shadow-lg">
                        <CheckCircle2 className="w-5 h-5" />
                        Eşleşmeleri Uygula
                    </button>
                </div>
            </header>
            
            <div className="bg-slate-800 border border-slate-700 rounded-xl overflow-hidden shadow-xl">
                <table className="w-full text-left border-collapse">
                    <thead>
                        <tr className="bg-slate-900 border-b border-slate-700">
                            <th className="p-2 font-semibold text-slate-300 w-1/2">Excel'deki Firma (Gelen Veri)</th>
                            <th className="p-2 font-semibold text-slate-300 w-1/2">Sistemdeki Eşleşme (Hedef)</th>
                        </tr>
                    </thead>
                    <tbody>
                        {mappingData.slice((mappingPage - 1) * mappingItemsPerPage, mappingPage * mappingItemsPerPage).map(row => (
                            <tr key={row.id} className="border-b border-slate-700/50 hover:bg-slate-800/50 transition-colors">
                                <td className="p-2">
                                    <div className="font-medium text-white">{row.excelName}</div>
                                    <div className="text-xs text-slate-400 mt-2 flex flex-wrap gap-x-4 gap-y-1">
                                        {row.excelTax && <span className="bg-slate-900 px-2 py-0.5 rounded border border-slate-700">Vergi: {row.excelTax}</span>}
                                        {row.excelSgk && <span className="bg-purple-900/30 text-purple-200 px-2 py-0.5 rounded border border-purple-700/50">SGK: {row.excelSgk}</span>}
                                        {row.excelDanger && <span className="bg-orange-900/30 text-orange-200 px-2 py-0.5 rounded border border-orange-700/50">{row.excelDanger}</span>}
                                        {row.excelCount > 0 && <span className="bg-blue-900/30 text-blue-200 px-2 py-0.5 rounded border border-blue-700/50">Çalışan: {row.excelCount}</span>}
                                        {row.excelAddress && <span className="text-slate-500 w-full mt-1 truncate block" title={row.excelAddress}>{row.excelAddress}</span>}
                                    </div>
                                </td>
                                <td className="p-2">
                                    <select 
                                        value={row.matchedFirmId} 
                                        onChange={(e) => updateMappingItem(row.id, e.target.value)}
                                        className={`w-full p-2.5 rounded text-sm outline-none border focus:ring-2 focus:ring-emerald-500 transition-colors ${row.matchedFirmId === 'NEW' ? 'bg-emerald-900/40 border-emerald-600 text-emerald-50' : row.matchedFirmId === 'IGNORE' ? 'bg-slate-800 border-slate-600 text-slate-300' : 'bg-blue-900/40 border-blue-600 text-blue-50'}`}
                                    >
                                        <option value="IGNORE" className="bg-slate-800 text-slate-200">❌ Bu satırı atla (Aktarma)</option>
                                        <option value="NEW" className="bg-emerald-900 text-emerald-100">✨ YENİ FİRMA OLARAK EKLE</option>
                                        <optgroup label="Mevcut Sistem Firmaları ile Eşleştir" className="bg-slate-900 text-slate-400">
                                            {existingFirms.map(f => (
                                                <option key={f.id} value={f.id} className="bg-slate-800 text-white">{f.name}</option>
                                            ))}
                                        </optgroup>
                                    </select>
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
                {mappingData.length > mappingItemsPerPage && (
                    <div className="flex items-center justify-between p-2 bg-slate-900/50 border-t border-slate-700">
                        <span className="text-sm text-slate-400">
                            Toplam {mappingData.length} kayıt. Sayfa {mappingPage} / {Math.ceil(mappingData.length / mappingItemsPerPage)}
                        </span>
                        <div className="flex gap-2">
                            <button 
                                onClick={() => setMappingPage(p => Math.max(1, p - 1))}
                                disabled={mappingPage === 1}
                                className="px-3 py-1 bg-slate-700 text-white rounded hover:bg-slate-600 disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                                Önceki
                            </button>
                            <button 
                                onClick={() => setMappingPage(p => Math.min(Math.ceil(mappingData.length / mappingItemsPerPage), p + 1))}
                                disabled={mappingPage === Math.ceil(mappingData.length / mappingItemsPerPage)}
                                className="px-3 py-1 bg-slate-700 text-white rounded hover:bg-slate-600 disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                                Sonraki
                            </button>
                        </div>
                    </div>
                )}
            </div>
          </div>
      );
  }

  return (
    <div className="max-w-5xl mx-auto animate-in slide-in-from-right-4 duration-500 pb-12">
      <header className="mb-8 flex flex-col md:flex-row md:items-center justify-between gap-2">
        <div>
            <h2 className="text-3xl font-bold text-slate-100 flex items-center gap-3">
              <Building2 className="w-8 h-8 text-blue-500" />
              {isEditing ? 'Firma Düzenle' : 'Firma Kayıt & Parametreler'}
            </h2>
            <p className="text-slate-400 mt-2">Çoklu fiyatlandırma modelleri, fatura tipleri ve yıllık ücret tanımlamaları.</p>
        </div>
        {!isEditing && (
            <label className="bg-emerald-600 hover:bg-emerald-500 text-white px-4 py-2 rounded-lg flex items-center gap-2 cursor-pointer transition-colors shadow-lg whitespace-nowrap w-fit">
                <Upload className="w-5 h-5" />
                <span>Excel'den İçe Aktar / Güncelle</span>
                <input type="file" accept=".xlsx, .xls" className="hidden" onChange={handleExcelImport} />
            </label>
        )}
      </header>

      {successMessage && (
        <div className="mb-6 p-2 bg-emerald-500/10 border border-emerald-500/50 rounded-lg flex items-center gap-3 text-emerald-400 animate-in fade-in slide-in-from-top-2">
          <CheckCircle2 className="w-5 h-5" />
          {successMessage}
        </div>
      )}

      <form onSubmit={handleSubmit} className="bg-slate-800 border border-slate-700 rounded-xl p-6 shadow-xl mb-12 relative">
        <div className="mb-5 px-3.5 py-2.5 bg-emerald-500/10 border border-emerald-500/30 rounded-lg flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-300">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>
              <b>Tek Merkez Firma Kaydı:</b> Buradan eklediğiniz veya güncellediğiniz firma otomatik olarak <b>Fatura</b> + <b>Tetkik / Sevk</b> + <b>Sertifika (ProCertify)</b> sistemlerine kendi kurallarına uygun şekilde eş zamanlı kaydedilir.
            </span>
          </div>
        </div>
        {isEditing && (
            <div className="mb-6 p-3 bg-amber-500/10 border border-amber-500/40 rounded-lg flex items-center justify-between text-amber-300">
                <div className="flex items-center gap-2">
                    <Edit className="w-5 h-5" />
                    <span><b>{formData.name}</b> firmasını düzenliyorsunuz. Değişiklikleri kaydetmek için formu güncelleyin.</span>
                </div>
                <button 
                    type="button" 
                    onClick={handleCancelEdit} 
                    className="text-xs bg-slate-700 hover:bg-slate-600 text-white px-3 py-1.5 rounded border border-slate-600 flex items-center gap-1 transition-colors"
                >
                    <X className="w-4 h-4" /> Düzenlemeyi İptal Et
                </button>
            </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
          
          {/* SOL SÜTUN: FİRMA BİLGİLERİ, İLETİŞİM & VERGİ */}
          <div className="space-y-6">
            
            {/* KART 1: TEMEL FİRMA TANIMI */}
            <div className="bg-slate-900/60 p-5 rounded-xl border border-slate-700/80 space-y-4">
                <div className="flex items-center justify-between border-b border-slate-700/70 pb-2.5">
                    <h3 className="text-base font-bold text-slate-100 flex items-center gap-2">
                        <Building2 className="w-5 h-5 text-blue-400" />
                        Temel Firma Bilgileri
                    </h3>
                    <span className="text-[11px] text-slate-400 font-mono">1. Adım</span>
                </div>

                {/* Firma Adı */}
                <div>
                    <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                        Firma Ünvanı / Adı <span className="text-red-400">*</span>
                    </label>
                    <input 
                        required 
                        type="text" 
                        name="name" 
                        value={formData.name} 
                        onChange={handleChange} 
                        placeholder="Örn: ABC İnşaat ve Sanayi Ltd. Şti." 
                        className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3.5 py-2.5 text-white font-medium focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none text-sm transition-all" 
                    />
                </div>

                {/* Firma Grubu & Ana Firma (2 Kolon) */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {/* Firma Grubu */}
                    <div>
                        <div className="flex items-center justify-between mb-1.5">
                            <label className="text-xs font-semibold text-amber-400 flex items-center gap-1.5">
                                <Folder className="w-3.5 h-3.5" />
                                <span>Firma Grubu</span>
                            </label>
                            <button
                                type="button"
                                onClick={() => {
                                    const name = window.prompt("Yeni oluşturulacak grup adını giriniz:");
                                    if (name && name.trim()) {
                                        const updated = db.addFirmGroup(name.trim());
                                        setFirmGroups(updated);
                                        setFormData(prev => ({ ...prev, group: name.trim() }));
                                    }
                                }}
                                className="text-[11px] text-amber-400 hover:text-amber-300 flex items-center gap-0.5 hover:underline"
                                title="Yeni Grup Ekle"
                            >
                                <Plus className="w-3 h-3" /> Yeni
                            </button>
                        </div>
                        <select 
                            name="group" 
                            value={formData.group || ''} 
                            onChange={handleChange} 
                            className="w-full bg-slate-950 border border-amber-500/40 rounded-lg px-3 py-2 text-white text-sm focus:border-amber-500 outline-none cursor-pointer"
                        >
                            <option value="">-- Grupsuz (Genel) --</option>
                            {firmGroups.map(g => (
                                <option key={g} value={g}>{g}</option>
                            ))}
                        </select>
                    </div>

                    {/* Bağlı Olduğu Ana Firma */}
                    <div>
                        <label className="block text-xs font-semibold text-purple-300 mb-1.5 flex items-center gap-1.5">
                            <Network className="w-3.5 h-3.5" />
                            <span>Bağlı Olduğu Ana Firma</span>
                        </label>
                        <select 
                            name="parentFirmId" 
                            value={formData.parentFirmId || ''} 
                            onChange={handleChange} 
                            className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white text-sm focus:border-purple-500 outline-none cursor-pointer"
                        >
                            <option value="">-- Yok (Bağımsız / Ana Firma) --</option>
                            {parentFirmOptions.map(f => (
                                    <option key={f.id} value={f.id}>{f.name}</option>
                                ))
                            }
                        </select>
                    </div>
                </div>

                {/* Fatura Tipi & Hizmet Kapsamı (2 Kolon) */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                    {/* Fatura Tipi */}
                    <div>
                        <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                            Varsayılan Fatura Tipi
                        </label>
                        <div className="flex gap-2">
                            <button
                                type="button"
                                onClick={() => setFormData(prev => ({ ...prev, defaultInvoiceType: InvoiceType.E_FATURA }))}
                                className={`flex-1 py-2 px-3 rounded-lg text-xs font-bold transition-all border ${
                                    formData.defaultInvoiceType === InvoiceType.E_FATURA
                                        ? 'bg-indigo-600 text-white border-indigo-500 shadow-md shadow-indigo-950'
                                        : 'bg-slate-950 text-slate-400 border-slate-800 hover:bg-slate-800 hover:text-white'
                                }`}
                            >
                                E-FATURA
                            </button>
                            <button
                                type="button"
                                onClick={() => setFormData(prev => ({ ...prev, defaultInvoiceType: InvoiceType.E_ARSIV }))}
                                className={`flex-1 py-2 px-3 rounded-lg text-xs font-bold transition-all border ${
                                    formData.defaultInvoiceType === InvoiceType.E_ARSIV
                                        ? 'bg-orange-600 text-white border-orange-500 shadow-md shadow-orange-950'
                                        : 'bg-slate-950 text-slate-400 border-slate-800 hover:bg-slate-800 hover:text-white'
                                }`}
                            >
                                E-ARŞİV
                            </button>
                        </div>
                    </div>

                    {/* Hizmet Kapsamı */}
                    <div>
                        <label className="block text-xs font-semibold text-emerald-400 mb-1.5 flex items-center gap-1.5">
                            <Stethoscope className="w-3.5 h-3.5" />
                            <span>Hizmet Kapsamı</span>
                        </label>
                        <select 
                            name="serviceType" 
                            value={formData.serviceType || ServiceType.BOTH} 
                            onChange={handleChange} 
                            className="w-full bg-slate-950 border border-emerald-500/40 rounded-lg px-3 py-2 text-white text-sm focus:border-emerald-500 outline-none cursor-pointer"
                        >
                            <option value={ServiceType.BOTH}>Tümü (Uzman + Hekim)</option>
                            <option value={ServiceType.EXPERT_ONLY}>Sadece İş Güvenliği Uzmanı</option>
                            <option value={ServiceType.DOCTOR_ONLY}>Sadece İşyeri Hekimi</option>
                        </select>
                    </div>
                </div>

                {/* Sevk / Tetkik & Sertifika Kuralları (Tek Merkez Senkron Alanları) */}
                <div className="pt-3 mt-1 border-t border-slate-700/70 space-y-3">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-indigo-300 flex items-center justify-between">
                        <span>Sevk / Tetkik & Sertifika Kuralları</span>
                        <span className="text-[10px] font-normal text-slate-400">Otomatik 3'lü Senkron</span>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                        <div>
                            <label className="block text-xs font-semibold text-amber-300 mb-1">Tehlike Sınıfı (Sevk)</label>
                            <select
                                name="dangerClass"
                                value={formData.dangerClass || 'Tehlikeli'}
                                onChange={handleChange}
                                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-2 text-white text-xs focus:border-amber-500 outline-none cursor-pointer"
                            >
                                <option value="Az Tehlikeli">Az Tehlikeli</option>
                                <option value="Tehlikeli">Tehlikeli</option>
                                <option value="Çok Tehlikeli">Çok Tehlikeli</option>
                            </select>
                        </div>
                        <div>
                            <label className="block text-xs font-semibold text-cyan-300 mb-1">Sevk Ödeme Şekli</label>
                            <select
                                name="defaultPaymentMethod"
                                value={formData.defaultPaymentMethod || 'INVOICE'}
                                onChange={handleChange}
                                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-2 text-white text-xs focus:border-cyan-500 outline-none cursor-pointer"
                            >
                                <option value="INVOICE">Fatura (Cari)</option>
                                <option value="CASH">Nakit</option>
                                <option value="POS">POS / Kart</option>
                            </select>
                        </div>
                        <div>
                            <label className="block text-xs font-semibold text-indigo-300 mb-1">Sertifika Kısa Adı</label>
                            <input
                                type="text"
                                name="shortName"
                                value={formData.shortName || ''}
                                onChange={handleChange}
                                placeholder="Boşsa otomatik üretilir"
                                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-2 text-white text-xs focus:border-indigo-500 outline-none"
                            />
                        </div>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <div>
                            <div className="flex items-center justify-between mb-1">
                                <label className="block text-xs font-semibold text-slate-300">Atanan İşyeri Hekimi (Sevk & Sertifika)</label>
                                {tetkikDoctors.length > 0 && (
                                    <span className="text-[10px] text-emerald-400">Sevk sisteminden gelir</span>
                                )}
                            </div>
                            {tetkikDoctors.length > 0 ? (
                                <select
                                    name="assignedDoctor"
                                    value={formData.assignedDoctor || ''}
                                    onChange={handleChange}
                                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-white text-xs focus:border-blue-500 outline-none"
                                >
                                    <option value="">-- Hekim Seçiniz --</option>
                                    {formData.assignedDoctor && !tetkikDoctors.includes(formData.assignedDoctor) && (
                                        <option value={formData.assignedDoctor}>{formData.assignedDoctor} (Mevcut)</option>
                                    )}
                                    {tetkikDoctors.map(d => (
                                        <option key={d} value={d}>{d}</option>
                                    ))}
                                </select>
                            ) : (
                                <input
                                    type="text"
                                    name="assignedDoctor"
                                    value={formData.assignedDoctor || ''}
                                    onChange={handleChange}
                                    placeholder="Örn: Dr. Ahmet Yılmaz"
                                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-white text-xs focus:border-blue-500 outline-none"
                                />
                            )}
                        </div>
                        <div>
                            <div className="flex items-center justify-between mb-1">
                                <label className="block text-xs font-semibold text-slate-300">Atanan İSG Uzmanı (Sevk & Sertifika)</label>
                                {tetkikSpecialists.length > 0 && (
                                    <span className="text-[10px] text-blue-400">Sevk sisteminden gelir</span>
                                )}
                            </div>
                            {tetkikSpecialists.length > 0 ? (
                                <select
                                    name="assignedSpecialist"
                                    value={formData.assignedSpecialist || ''}
                                    onChange={handleChange}
                                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-white text-xs focus:border-blue-500 outline-none"
                                >
                                    <option value="">-- İSG Uzmanı Seçiniz --</option>
                                    {formData.assignedSpecialist && !tetkikSpecialists.includes(formData.assignedSpecialist) && (
                                        <option value={formData.assignedSpecialist}>{formData.assignedSpecialist} (Mevcut)</option>
                                    )}
                                    {tetkikSpecialists.map(s => (
                                        <option key={s} value={s}>{s}</option>
                                    ))}
                                </select>
                            ) : (
                                <input
                                    type="text"
                                    name="assignedSpecialist"
                                    value={formData.assignedSpecialist || ''}
                                    onChange={handleChange}
                                    placeholder="Örn: Mehmet Demir"
                                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-white text-xs focus:border-blue-500 outline-none"
                                />
                            )}
                        </div>
                    </div>
                </div>
            </div>

            {/* KART 2: VERGİ, İLETİŞİM & SGK BİLGİLERİ */}
            <div className="bg-slate-900/60 p-5 rounded-xl border border-slate-700/80 space-y-4">
                <div className="flex items-center justify-between border-b border-slate-700/70 pb-2.5">
                    <h3 className="text-base font-bold text-slate-100 flex items-center gap-2">
                        <FileText className="w-5 h-5 text-emerald-400" />
                        Vergi, İletişim & SGK Bilgileri
                    </h3>
                    <span className="text-[11px] text-slate-400 font-mono">2. Adım</span>
                </div>

                {/* Vergi No & Yetkili Adı (2 Kolon) */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                        <label className="block text-xs font-semibold text-slate-300 mb-1.5 flex items-center gap-1.5">
                            <Hash className="w-3.5 h-3.5 text-slate-400" />
                            <span>Vergi No / TCKN</span>
                        </label>
                        <input 
                            type="text" 
                            name="taxNumber" 
                            value={formData.taxNumber || ''} 
                            onChange={handleChange} 
                            placeholder="VKN veya TCKN" 
                            className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white text-sm focus:border-blue-500 outline-none" 
                        />
                    </div>

                    <div>
                        <label className="block text-xs font-semibold text-slate-300 mb-1.5 flex items-center gap-1.5">
                            <User className="w-3.5 h-3.5 text-slate-400" />
                            <span>Yetkili / Muhasebe İlgilisi</span>
                        </label>
                        <input 
                            type="text" 
                            name="contactPerson" 
                            value={formData.contactPerson || ''} 
                            onChange={handleChange} 
                            placeholder="Ad Soyad / Unvan" 
                            className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white text-sm focus:border-blue-500 outline-none" 
                        />
                    </div>
                </div>

                {/* Telefon & E-Posta (2 Kolon) */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                        <label className="block text-xs font-semibold text-emerald-400 mb-1.5 flex items-center gap-1.5">
                            <Phone className="w-3.5 h-3.5" />
                            <span>Yetkili Telefon (WhatsApp)</span>
                        </label>
                        <input 
                            type="text" 
                            name="phone" 
                            value={formData.phone || ''} 
                            onChange={handleChange} 
                            placeholder="Örn: 0532 123 4567" 
                            className="w-full bg-slate-950 border border-emerald-500/40 rounded-lg px-3 py-2 text-white text-sm focus:border-emerald-500 outline-none" 
                        />
                    </div>

                    <div>
                        <label className="block text-xs font-semibold text-blue-400 mb-1.5 flex items-center gap-1.5">
                            <Mail className="w-3.5 h-3.5" />
                            <span>Yetkili E-Posta (Mutabakat)</span>
                        </label>
                        <input 
                            type="email" 
                            name="email" 
                            value={formData.email || ''} 
                            onChange={handleChange} 
                            placeholder="muhasebe@firma.com" 
                            className="w-full bg-slate-950 border border-blue-500/40 rounded-lg px-3 py-2 text-white text-sm focus:border-blue-500 outline-none" 
                        />
                    </div>
                </div>

                {/* Firma Adresi */}
                <div>
                    <label className="block text-xs font-semibold text-slate-300 mb-1.5 flex items-center gap-1.5">
                        <MapPin className="w-3.5 h-3.5 text-slate-400" />
                        <span>Firma Adresi</span>
                    </label>
                    <textarea 
                        name="address" 
                        rows={2}
                        value={formData.address || ''} 
                        onChange={handleChange} 
                        placeholder="Fatura adresi ve semt / il..." 
                        className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-white text-sm resize-y focus:border-blue-500 outline-none" 
                    />
                </div>

                {/* SGK / DETSİS Numaraları */}
                <div>
                    <label className="block text-xs font-semibold text-slate-300 mb-1.5 flex items-center gap-1.5">
                        <Layers className="w-3.5 h-3.5 text-blue-400" />
                        <span>SGK / DETSİS Sicil Numaraları</span>
                    </label>
                    <div className="bg-slate-950 border border-slate-700 rounded-lg p-3 space-y-2">
                        {formData.sgkNumber && formData.sgkNumber.split(',').map(s => s.trim()).filter(Boolean).length > 0 && (
                            <div className="flex flex-wrap gap-2">
                                {formData.sgkNumber.split(',').map(s => s.trim()).filter(Boolean).map((sgk, idx) => (
                                    <div key={idx} className="flex items-center gap-1.5 bg-slate-800 px-3 py-1 rounded-full border border-slate-600 shadow-sm text-xs">
                                        <span className="text-slate-200 font-mono tracking-wide">{sgk}</span>
                                        <button 
                                            type="button" 
                                            onClick={() => handleRemoveSgk(sgk)} 
                                            className="text-red-400 hover:text-red-300 hover:bg-slate-700 rounded-full p-0.5 transition-colors"
                                            title="Kaldır"
                                        >
                                            <X size={13} />
                                        </button>
                                    </div>
                                ))}
                            </div>
                        )}
                        <div className="flex gap-2">
                            <input 
                                type="text" 
                                value={newSgkInput} 
                                onChange={(e) => setNewSgkInput(e.target.value)} 
                                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleAddSgk(); } }}
                                placeholder="Yeni sicil numarası girip ekleyin..." 
                                className="flex-1 bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-white text-xs focus:border-blue-500 outline-none" 
                            />
                            <button 
                                type="button" 
                                onClick={handleAddSgk} 
                                className="bg-blue-600 hover:bg-blue-500 text-white px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors flex items-center gap-1 shadow-sm"
                            >
                                <Plus size={14} /> Ekle
                            </button>
                        </div>
                    </div>
                </div>

            </div>

          </div>

          {/* SAĞ SÜTUN: FİYATLANDIRMA VE MALİ KONTROLLER */}
          <div className="space-y-6">

             {/* KART 3: MALİ PARAMETRELER (KDV & YILLIK ÜCRET) */}
             <div className="bg-slate-900/60 p-5 rounded-xl border border-slate-700/80 space-y-4">
                 <div className="flex items-center justify-between border-b border-slate-700/70 pb-2.5">
                     <h3 className="text-base font-bold text-slate-100 flex items-center gap-2">
                         <DollarSign className="w-5 h-5 text-yellow-400" />
                         Mali Parametreler & Ücretler
                     </h3>
                     <span className="text-[11px] text-slate-400 font-mono">3. Adım</span>
                 </div>

                 <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                     {/* KDV Hariç / Dahil Toggle */}
                     <div className="bg-slate-950 p-3 rounded-lg border border-slate-700 flex items-start gap-2.5">
                         <input 
                             type="checkbox" 
                             id="isKdvExcluded" 
                             name="isKdvExcluded" 
                             checked={formData.isKdvExcluded || false} 
                             onChange={handleChange} 
                             className="w-4 h-4 mt-0.5 rounded border-slate-600 text-blue-600 focus:ring-blue-500 cursor-pointer" 
                         />
                         <div>
                             <label htmlFor="isKdvExcluded" className="block text-xs font-bold text-white cursor-pointer select-none">
                                 Fiyatlar KDV Hariçtir
                             </label>
                             <p className="text-[11px] text-slate-400 mt-0.5">İşaretlenirse girilen tutarlar Net sayılır, KDV faturaya ayrıca eklenir.</p>
                         </div>
                     </div>

                     {/* Yıllık Ücret */}
                     <div className="bg-slate-950 p-3 rounded-lg border border-purple-500/30">
                         <label className="block text-xs font-bold text-purple-300 mb-1">
                             Yıllık Bakım / İşlem Ücreti (TL)
                         </label>
                         <div className="relative">
                             <input 
                                 type="number" 
                                 name="yearlyFee" 
                                 value={formData.yearlyFee} 
                                 onChange={handleChange} 
                                 className="w-full bg-slate-900 border border-purple-500/40 rounded px-3 py-1.5 text-white text-sm font-semibold focus:border-purple-400 outline-none" 
                             />
                             <span className="absolute right-3 top-1.5 text-xs text-purple-400 font-bold">₺/yıl</span>
                         </div>
                     </div>
                 </div>
             </div>

             {/* KART 4: ANA FİYATLANDIRMA MODELİ (ZORUNLU) */}
             <div className="bg-slate-900/60 p-5 rounded-xl border border-slate-700/80 space-y-4">
                 <div className="flex justify-between items-center border-b border-slate-700/70 pb-2.5">
                     <span className="font-bold text-blue-400 text-sm flex items-center gap-1.5">
                         <span className="w-2 h-2 rounded-full bg-blue-500"></span>
                         Ana Model (Zorunlu)
                     </span>
                     <select 
                         name="pricingModel" 
                         value={formData.pricingModel} 
                         onChange={handleChange} 
                         className="bg-slate-950 border border-blue-500/40 rounded-lg text-xs px-3 py-1.5 text-white font-semibold outline-none cursor-pointer" 
                     >
                         <option value={PricingModel.STANDARD}>Standart Model</option>
                         <option value={PricingModel.TOLERANCE}>Toleranslı Model</option>
                         <option value={PricingModel.TIERED}>Kademeli Model</option>
                     </select>
                 </div>
                 {renderPricingFields('', formData.pricingModel, formData.tiers || [], handleAddTier, removeTier, newTier, setNewTier)}
             </div>

             {/* KART 5: İKİNCİL FİYATLANDIRMA MODELİ (OPSİYONEL) */}
             <div className={`p-5 rounded-xl border transition-all ${
                 formData.hasSecondaryModel 
                     ? 'bg-slate-900/60 border-emerald-500/40' 
                     : 'bg-slate-900/30 border-slate-800 opacity-60'
             }`}>
                 <div className="flex justify-between items-center mb-3">
                     <div className="flex items-center gap-2">
                         <input 
                             type="checkbox" 
                             name="hasSecondaryModel" 
                             id="secModelCheck" 
                             checked={formData.hasSecondaryModel} 
                             onChange={handleChange} 
                             className="w-4 h-4 rounded border-slate-600 text-emerald-500 focus:ring-emerald-500 cursor-pointer" 
                         />
                         <label htmlFor="secModelCheck" className="font-bold text-emerald-400 text-sm cursor-pointer select-none">
                             İkincil Model Ekle (Ek Hizmet / Özel Tarife)
                         </label>
                     </div>
                     {formData.hasSecondaryModel && (
                         <select 
                             name="secondaryPricingModel" 
                             value={formData.secondaryPricingModel} 
                             onChange={handleChange} 
                             className="bg-slate-950 border border-emerald-500/40 rounded-lg text-xs px-3 py-1.5 text-white font-semibold outline-none cursor-pointer" 
                         >
                             <option value={PricingModel.STANDARD}>Standart Model</option>
                             <option value={PricingModel.TIERED}>Kademeli Model</option>
                         </select>
                     )}
                 </div>
                 {formData.hasSecondaryModel && renderPricingFields(
                     'secondary', 
                     formData.secondaryPricingModel || PricingModel.STANDARD, 
                     formData.secondaryTiers || [], 
                     handleAddSecTier, 
                     removeSecTier, 
                     newSecTier, 
                     setNewSecTier
                 )}
             </div>

          </div>

        </div>

        {/* FORM KAYDET BUTONU & AKSİYON ALANI */}
        <div className="mt-8 pt-5 border-t border-slate-700 flex flex-col sm:flex-row items-center justify-between gap-3">
            <div className="text-xs text-slate-400 flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                <span>Grup, vergi ve fiyatlandırma ayarları bu firma ve alt şubeleri için geçerli olacaktır.</span>
            </div>
            <div className="flex items-center gap-2 w-full sm:w-auto">
                {isEditing && (
                    <button 
                        type="button" 
                        onClick={handleCancelEdit} 
                        className="flex-1 sm:flex-none px-5 py-2.5 rounded-lg border border-slate-600 bg-slate-700 hover:bg-slate-600 text-slate-200 text-sm font-semibold transition-colors"
                    >
                        Vazgeç
                    </button>
                )}
                <button 
                    type="submit" 
                    className="flex-1 sm:flex-none flex items-center justify-center gap-2 bg-blue-600 hover:bg-blue-500 text-white font-bold py-2.5 px-8 rounded-lg transition-all shadow-lg hover:shadow-blue-600/30 active:scale-95 text-sm"
                >
                    <Save className="w-4 h-4" />
                    <span>{isEditing ? 'Değişiklikleri Güncelle' : 'Firmayı Kaydet'}</span>
                </button>
            </div>
        </div>
      </form>

      {/* Kayıtlı Firmalar Listesi */}
      <div className="bg-slate-800 border border-slate-700 rounded-xl p-6 shadow-xl">
        <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-3 mb-4">
             <div className="flex flex-wrap items-center gap-2">
                 <h3 className="text-xl font-bold text-slate-200">Kayıtlı Firmalar</h3>
                 <span className="text-xs px-2.5 py-0.5 rounded-full bg-slate-900 text-slate-400 border border-slate-700">
                     {filteredFirms.length} Firma
                 </span>
                 {/* Aktif / Pasif / Tümü Sekmeleri */}
                 <div className="flex items-center bg-slate-900 border border-slate-700 rounded-lg p-0.5 ml-1">
                     <button
                         type="button"
                         onClick={() => { setStatusFilter('ACTIVE'); setSelectedFirms([]); setFirmListPage(1); }}
                         className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors ${statusFilter === 'ACTIVE' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-white'}`}
                     >
                         Aktif ({activeFirmCount})
                     </button>
                     <button
                         type="button"
                         onClick={() => { setStatusFilter('PASSIVE'); setSelectedFirms([]); setFirmListPage(1); }}
                         className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors ${statusFilter === 'PASSIVE' ? 'bg-amber-600 text-white' : 'text-slate-400 hover:text-white'}`}
                     >
                         Pasif ({passiveFirmCount})
                     </button>
                     <button
                         type="button"
                         onClick={() => { setStatusFilter('ALL'); setSelectedFirms([]); setFirmListPage(1); }}
                         className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors ${statusFilter === 'ALL' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'}`}
                     >
                         Tümü
                     </button>
                 </div>
             </div>
             
             <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
                 {/* Grup Filtresi */}
                 <select
                     value={selectedGroupFilter}
                     onChange={(e) => { setSelectedGroupFilter(e.target.value); setFirmListPage(1); }}
                     className="bg-slate-900 border border-slate-600 rounded-lg px-3 py-2 text-xs text-slate-200 outline-none focus:border-blue-500 cursor-pointer"
                 >
                     <option value="ALL">Tüm Gruplar</option>
                     {firmGroups.map(g => <option key={g} value={g}>{g}</option>)}
                     <option value="UNGROUPED">Grupsuz Firmalar</option>
                 </select>

                 <button
                     type="button"
                     onClick={() => setIsGroupModalOpen(true)}
                     className="bg-slate-700 hover:bg-slate-600 text-slate-200 hover:text-white px-2.5 py-2 rounded-lg text-xs flex items-center gap-1.5 border border-slate-600 transition-colors shadow-sm"
                     title="Firma Gruplarını Düzenle (⚙️)"
                 >
                     <Settings className="w-3.5 h-3.5 text-amber-400" />
                     <span>Grupları Yönet</span>
                 </button>

                 {/* Arama Kutusu */}
                 <div className="relative flex-1 md:w-48">
                     <Search className="absolute left-3 top-2.5 w-4 h-4 text-slate-500" />
                     <input 
                        type="text" 
                        placeholder="Firma Ara..." 
                        value={searchTerm} 
                        onChange={(e) => { setSearchTerm(e.target.value); setFirmListPage(1); }} 
                        className="w-full bg-slate-900 border border-slate-600 rounded-lg pl-9 pr-3 py-2 text-xs text-slate-200 outline-none focus:border-blue-500"
                     />
                 </div>

                 {selectedFirms.length > 0 && (
                     <div className="flex items-center gap-1.5 animate-in zoom-in">
                         <select
                             onChange={(e) => {
                                 if (e.target.value) {
                                     db.assignFirmsToGroup(selectedFirms, e.target.value === '__CLEAR__' ? '' : e.target.value);
                                     loadFirms();
                                     e.target.value = '';
                                 }
                             }}
                             className="bg-amber-600 hover:bg-amber-500 text-white font-medium px-3 py-2 rounded-lg text-xs outline-none cursor-pointer shadow-sm"
                         >
                             <option value="">Seçilenleri Gruba Ata ({selectedFirms.length})...</option>
                             {firmGroups.map(g => <option key={g} value={g}>{g}</option>)}
                             <option value="__CLEAR__">Gruptan Çıkar</option>
                         </select>

                         {statusFilter !== 'PASSIVE' ? (
                             <button type="button" onClick={() => handleBulkTogglePassive(true)} className="bg-amber-700 hover:bg-amber-600 text-white px-3 py-2 rounded-lg text-xs flex items-center gap-1 transition-colors shadow-sm">
                                 <PauseCircle className="w-3.5 h-3.5" />
                                 Pasife Al ({selectedFirms.length})
                             </button>
                         ) : (
                             <button type="button" onClick={() => handleBulkTogglePassive(false)} className="bg-emerald-600 hover:bg-emerald-500 text-white px-3 py-2 rounded-lg text-xs flex items-center gap-1 transition-colors shadow-sm">
                                 <PlayCircle className="w-3.5 h-3.5" />
                                 Aktife Al ({selectedFirms.length})
                             </button>
                         )}

                         <button onClick={handleBulkDelete} className="bg-rose-600 hover:bg-rose-700 text-white px-3 py-2 rounded-lg text-xs flex items-center gap-1 transition-colors shadow-sm">
                             <Trash2 className="w-3.5 h-3.5" />
                             Sil ({selectedFirms.length})
                         </button>
                     </div>
                 )}
             </div>
        </div>
        
        <div className="overflow-hidden">
            <table className="w-full text-left table-fixed text-[10px] sm:text-xs">
                <thead>
                    <tr className="bg-slate-900 border-b border-slate-700">
                        <th className="p-2 w-8 sm:w-10">
                            <button onClick={toggleSelectAll} className="text-slate-400 hover:text-white">
                                {selectedFirms.length === filteredFirms.length && filteredFirms.length > 0 ? <CheckSquare className="w-4 h-4 sm:w-5 sm:h-5" /> : <Square className="w-4 h-4 sm:w-5 sm:h-5" />}
                            </button>
                        </th>
                        <th className="p-2 text-slate-400">Firma Adı</th>
                        <th className="p-2 text-slate-400 w-16 sm:w-20">Tip</th>
                        <th className="p-2 text-slate-400 text-right w-20 sm:w-24">Taban</th>
                        <th className="p-2 text-slate-400 text-center w-16 sm:w-24">Hizmet</th>
                        <th className="p-2 text-slate-400 text-center w-10 sm:w-16">KDV</th>
                        <th className="p-2 text-slate-400 text-center w-16 sm:w-24">İşlem</th>
                    </tr>
                </thead>
                <tbody className="divide-y divide-slate-700">
                    {filteredFirms.slice((Math.min(firmListPage, Math.max(1, Math.ceil(filteredFirms.length / FIRM_PAGE_SIZE))) - 1) * FIRM_PAGE_SIZE, Math.min(firmListPage, Math.max(1, Math.ceil(filteredFirms.length / FIRM_PAGE_SIZE))) * FIRM_PAGE_SIZE).map(firm => (
                        <tr key={firm.id} className={`hover:bg-slate-700/50 ${selectedFirms.includes(firm.id) ? 'bg-blue-900/20' : ''}`}>
                            <td className="p-2 text-center">
                                <button onClick={() => toggleSelect(firm.id)} className="text-slate-500 hover:text-blue-400">
                                    {selectedFirms.includes(firm.id) ? <CheckSquare className="w-4 h-4 sm:w-5 sm:h-5 text-blue-500" /> : <Square className="w-4 h-4 sm:w-5 sm:h-5" />}
                                </button>
                            </td>
                            <td className="p-2 text-slate-200 font-medium overflow-hidden">
                                <div className="truncate flex items-center gap-1.5" title={firm.name}>
                                    <span className={`truncate ${firm.isPassive ? 'line-through text-slate-400' : ''}`}>{firm.name}</span>
                                    {firm.isPassive && (
                                        <span className="text-[9px] bg-rose-500/20 text-rose-300 px-1.5 py-0.5 rounded border border-rose-500/40 shrink-0 font-bold">
                                            PASİF
                                        </span>
                                    )}
                                    {firm.group && (
                                        <span className="text-[9px] bg-amber-500/20 text-amber-300 px-1.5 py-0.5 rounded border border-amber-500/30 shrink-0 font-normal">
                                            {firm.group}
                                        </span>
                                    )}
                                </div>
                                {firm.parentFirmId && <span className="text-[9px] text-slate-500 bg-slate-800 px-1 py-0.5 rounded border border-slate-700 mt-1 inline-block">Şube</span>}
                            </td>
                            <td className="p-2 text-slate-400 text-sm">
                                {firm.defaultInvoiceType === InvoiceType.E_FATURA ? (
                                    <span className="text-[8px] sm:text-[10px] bg-indigo-500/20 text-indigo-400 px-1 sm:px-2 py-0.5 sm:py-1 rounded border border-indigo-500/30 truncate block text-center">E-FATURA</span>
                                ) : (
                                    <span className="text-[8px] sm:text-[10px] bg-orange-500/20 text-orange-400 px-1 sm:px-2 py-0.5 sm:py-1 rounded border border-orange-500/30 truncate block text-center">E-ARŞİV</span>
                                )}
                            </td>
                            <td className="p-2 text-slate-400 text-right truncate" title={tryCurrencyFormatter.format(firm.baseFee || 0)}>{tryCurrencyFormatter.format(firm.baseFee || 0)}</td>
                            <td className="p-2 text-center">
                                {firm.serviceType === ServiceType.EXPERT_ONLY ? (
                                    <span className="text-[9px] sm:text-xs bg-blue-500/10 text-blue-400 px-1 sm:px-2 py-0.5 sm:py-1 rounded block truncate">Uzman</span>
                                ) : firm.serviceType === ServiceType.DOCTOR_ONLY ? (
                                    <span className="text-[9px] sm:text-xs bg-purple-500/10 text-purple-400 px-1 sm:px-2 py-0.5 sm:py-1 rounded block truncate">Hekim</span>
                                ) : (
                                    <span className="text-[9px] sm:text-xs bg-emerald-500/10 text-emerald-400 px-1 sm:px-2 py-0.5 sm:py-1 rounded block truncate">Tümü</span>
                                )}
                            </td>
                            <td className="p-2 text-center text-[9px] sm:text-xs">
                                {firm.isKdvExcluded ? <span className="text-yellow-500 font-bold block truncate">HARİÇ</span> : <span className="text-slate-500 block truncate">DAHİL</span>}
                            </td>
                            <td className="p-2 text-center">
                                <div className="flex items-center justify-center gap-1">
                                     <button 
                                        type="button"
                                        onClick={() => handleTogglePassive(firm)}
                                        className={`p-1.5 rounded-lg transition-colors ${firm.isPassive ? 'text-emerald-400 hover:bg-emerald-500/10' : 'text-amber-400 hover:bg-amber-500/10'}`}
                                        title={firm.isPassive ? 'Aktife Al (Fatura & Sevk Aç)' : 'Pasife Al (Anlaşması Bitti)'}
                                    >
                                        {firm.isPassive ? <PlayCircle className="w-4 h-4 sm:w-5 sm:h-5" /> : <PauseCircle className="w-4 h-4 sm:w-5 sm:h-5" />}
                                    </button>
                                     <button 
                                        onClick={() => handleEdit(firm)}
                                        className="p-1.5 text-blue-500 hover:bg-blue-500/10 rounded-lg transition-colors"
                                        title="Düzenle"
                                    >
                                        <Edit className="w-4 h-4 sm:w-5 sm:h-5" />
                                    </button>
                                     <button 
                                        onClick={() => handleDelete(firm.id, firm.name)}
                                        className="p-1.5 text-rose-500 hover:bg-rose-500/10 rounded-lg transition-colors"
                                        title="Sil"
                                    >
                                        <Trash2 className="w-4 h-4 sm:w-5 sm:h-5" />
                                    </button>
                                </div>
                            </td>
                        </tr>
                    ))}
                    {filteredFirms.length === 0 && <tr><td colSpan={7} className="p-8 text-center text-slate-500">Kayıtlı firma bulunamadı.</td></tr>}
                </tbody>
            </table>
            {filteredFirms.length > FIRM_PAGE_SIZE && (() => {
                const totalFirmPages = Math.max(1, Math.ceil(filteredFirms.length / FIRM_PAGE_SIZE));
                const safeFirmPage = Math.min(firmListPage, totalFirmPages);
                return (
                    <div className="flex items-center justify-between px-4 py-3 bg-slate-900/80 border-t border-slate-700 text-xs">
                        <span className="text-slate-400">
                            Toplam <b>{filteredFirms.length}</b> firma • Sayfa <b>{safeFirmPage}</b> / {totalFirmPages}
                        </span>
                        <div className="flex items-center gap-2">
                            <button
                                type="button"
                                onClick={() => setFirmListPage(p => Math.max(1, p - 1))}
                                disabled={safeFirmPage <= 1}
                                className="px-3 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 disabled:opacity-40"
                            >
                                Önceki
                            </button>
                            <button
                                type="button"
                                onClick={() => setFirmListPage(p => Math.min(totalFirmPages, p + 1))}
                                disabled={safeFirmPage >= totalFirmPages}
                                className="px-3 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 disabled:opacity-40"
                            >
                                Sonraki
                            </button>
                        </div>
                    </div>
                );
            })()}
        </div>
      </div>

      {/* Firma Grupları Yönetim Modalı */}
      <GroupManagerModal
          isOpen={isGroupModalOpen}
          onClose={() => setIsGroupModalOpen(false)}
          onGroupsUpdated={() => {
              setFirmGroups(db.getFirmGroups());
              setExistingFirms(db.getFirms());
          }}
      />

      {/* Yetkili Telefon Onaylı Firma Silme Modalı */}
      {deleteOtpTarget && (
          <ActionOtpModal
              isOpen={true}
              actionType="DELETE_DATA"
              title="Firma Silme Yetkili Onayı"
              reasonDetail={deleteOtpTarget.reasonDetail}
              onClose={() => setDeleteOtpTarget(null)}
              onVerified={() => {
                  if (deleteOtpTarget.mode === 'single') {
                      db.deleteFirm(deleteOtpTarget.ids[0]);
                  } else {
                      db.deleteFirmsBulk(deleteOtpTarget.ids);
                      setSelectedFirms([]);
                  }
                  loadFirms();
              }}
          />
      )}
    </div>
  );
};

export default FirmRegistration;
