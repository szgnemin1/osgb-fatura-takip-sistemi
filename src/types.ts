/* Copyright (c) 2026 Mehmet Emin Sezgin (szgn_emin) <m.e.sezgin04@gmail.com>. Lisans: PolyForm Noncommercial 1.0.0 — Kaynak kod açıktır; yazılı izin olmadan satılamaz, ticari amaçla kullanılamaz veya ücretli bir sisteme dahil edilemez. */

export enum PricingModel {
  STANDARD = 'STANDART',
  TOLERANCE = 'TOLERANSLI',
  TIERED = 'KADEMELI'
}

export interface PricingTier {
  min: number;
  max: number;
  price: number;
}

export enum ServiceType {
  BOTH = 'BOTH',
  EXPERT_ONLY = 'EXPERT_ONLY',
  DOCTOR_ONLY = 'DOCTOR_ONLY'
}

export interface Firm {
  id: string;
  name: string;
  basePersonLimit: number;
  baseFee: number;
  extraPersonFee: number;
  expertPercentage: number;
  doctorPercentage: number;
  defaultInvoiceType: InvoiceType;
  
  // Extended properties for Advanced Pricing & Features
  parentFirmId?: string;
  taxNumber?: string;
  sgkNumber?: string; // Hizmet Alan İşyeri SGK/DETSİS No
  address?: string;
  phone?: string;
  email?: string;
  contactPerson?: string;
  yearlyFee?: number;
  pricingModel: PricingModel;
  tolerancePercentage?: number;
  tiers?: PricingTier[];
  serviceType?: ServiceType;
  isKdvExcluded?: boolean;
  savedPoolConfig?: string[];
  dangerClass?: string; // e.g. "Az Tehlikeli", "Tehlikeli", "Çok Tehlikeli"

  // Secondary Model Configuration
  hasSecondaryModel?: boolean;
  secondaryPricingModel?: PricingModel;
  secondaryBaseFee?: number;
  secondaryBasePersonLimit?: number;
  secondaryExtraPersonFee?: number;
  secondaryTiers?: PricingTier[];

  // Tetkik Takip & Sertifika Integration Fields
  shortName?: string; // Sertifika dosya adı kısa ünvanı
  assignedDoctor?: string;
  assignedSpecialist?: string;
  defaultExams?: string[];
  defaultPaymentMethod?: 'CASH' | 'POS' | 'INVOICE';

  // Quote Workflow
  quoteStatus?: 'BEKLIYOR' | 'ONAYDA' | 'ONAYLANDI';
  proposedBasePersonLimit?: number;
  proposedBaseFee?: number;
  proposedExtraPersonFee?: number;

  // Firma Gruplama (Grup 1, Grup 2 vb.)
  group?: string;

  // Pasif Firma Durumu (Anlaşması bitmiş firmalar faturada ve sevkte görünmez)
  isPassive?: boolean;
  passiveDate?: string;
}

export enum TransactionType {
  INVOICE = 'FATURA',
  PAYMENT = 'TAHSİLAT',
  CHEQUE = 'ÇEK'
}

export type ChequeStatus = 'PORTFOY' | 'PENDING_APPROVAL' | 'COLLECTED';

export enum InvoiceType {
  E_FATURA = 'E-Fatura',
  E_ARSIV = 'E-Arşiv'
}

export type TransactionStatus = 'PENDING' | 'APPROVED';

export interface Transaction {
  id: string;
  firmId: string;
  date: string;
  type: TransactionType;
  invoiceType?: InvoiceType;
  category?: string;
  description: string;
  debt: number;
  credit: number;
  month: number;
  year: number;
  status: TransactionStatus;
  dueDate?: string;
  chequeNumber?: string;
  bankName?: string;
  chequeStatus?: ChequeStatus;
  calculatedDetails?: {
    employeeCount?: number;
    extraItemAmount?: number;
    expertShare?: number;
    doctorShare?: number;
    serviceAmount?: number;
    yearlyFeeAmount?: number;
    isHealthOnlyInvoice?: boolean;
    healthTotal?: number;
    healthCount?: number;
    externalHealthRecordIds?: string[];
    recordsSummary?: any[];
  };
}

export interface PreparationItem {
  firmId: string;
  currentEmployeeCount: number;
  extraItemAmount: number;
  addYearlyFee?: boolean;
  externalHealthRecordIds?: string[];
  manualExtraOverride?: boolean;
}

export interface GlobalSettings {
  expertPercentage: number;
  doctorPercentage: number;
  vatRateExpert: number;
  vatRateDoctor: number;
  vatRateHealth: number;
  reportEmail?: string;
  bankInfo: string;
  simpleDebtMode?: boolean;
    companyLogo?: string;
    quoteIntroTemplate?: string;
    quoteFooterTemplate?: string; // YENİ: Sadeleştirilmiş Borç Modu
    firmGroups?: string[]; // Dinamik Firma Grupları (Grup 1, Grup 2 vb.)
    reconciliationManagerPhone?: string; // Mutabakat yanıtlarının iletileceği yönetici WhatsApp numarası
    managerPhone?: string;
    ignoredSgkNumbers?: string[]; // Excel yüklemesinde "Bir daha sorma" denilen SGK sicil numaraları
}

export interface LogEntry {
  id: string;
  action: string;
  details: string;
  timestamp: string;
  deviceInfo: string;
}

// --- GİDER YÖNETİMİ TİPLERİ ---
export interface ExpenseCategory {
  id: string;
  name: string;
  taxNumber?: string;
  phone?: string;
  iban?: string;
  notes?: string;
}

export type ExpenseEntryType = 'INVOICE' | 'PAYMENT';
export type ExpensePaymentStatus = 'UNPAID' | 'PARTIAL' | 'PAID';

export interface Expense {
  id: string;
  categoryId: string;
  date: string;
  amount: number;
  description: string;
  month: number;
  year: number;
  entryType?: ExpenseEntryType;
  invoiceDate?: string;
  paymentDate?: string;
  dueDate?: string;
  invoiceNo?: string;
  paymentMethod?: string;
  status?: ExpensePaymentStatus;
  linkedInvoiceId?: string;
  legacyPaid?: boolean;
}

// --- KULLANICI YÖNETİMİ TİPLERİ ---
export interface AppUser {
  id: number | string;
  username: string;
  role: 'admin' | 'user';
  phone?: string;
  twoFactorEnabled?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

// --- TELEGRAM BOT TİPLERİ ---
export interface TelegramConfig {
  isConfigured: boolean;
  isActive: boolean;
  botUsername: string;
  maskedToken: string;
  isPollingRunning: boolean;
  allowedUsers: TelegramAllowedUser[];
}

export interface TelegramAllowedUser {
  id: number;
  telegram_id: string;
  name: string;
  created_at: string;
}

// --- CARİ MUTABAKAT & ÇOKLU KANAL (WHATSAPP + E-POSTA) TİPLERİ ---
export type ReconciliationStatus = 'PENDING_SEND' | 'SENT' | 'APPROVED' | 'DISPUTED';
export type ReconciliationStage = 'INITIAL' | 'REMINDER_1' | 'REMINDER_2' | 'FINAL_NOTICE';

export interface QuarterStageInfo {
  stage: ReconciliationStage;
  name: string;
  targetDate: string;
  targetDesc: string;
  ruleDesc: string;
  timeSlot: string;
  adjustedDate: string;
  weekendNote: string;
}

export interface QuarterScheduleInfo {
  quarterKey: 'Q1' | 'Q2' | 'Q3' | 'Q4';
  quarterName: string;
  cutoffDate: string;
  followupMonth: number;
  followupMonthName: string;
  stages: QuarterStageInfo[];
}

export interface ReconciliationItem {
  id: string;
  firm_id: string;
  firm_name: string;
  period: string;
  balance: number;
  total_billed: number;
  total_paid: number;
  status: ReconciliationStatus;
  phone: string;
  email?: string;
  sent_channels?: 'WHATSAPP' | 'EMAIL' | 'BOTH' | null;
  token: string;
  sent_at?: string;
  response_at?: string;
  response_status?: 'MUTABIK' | 'FARK_VAR';
  response_balance?: number;
  response_note?: string;
  responder_name?: string;
  responder_title?: string;
  client_ip?: string;
  created_at: string;
  updated_at?: string;
  current_balance?: number;
  is_latest?: boolean;
  dispute_file_path?: string;
  dispute_file_name?: string;
  reminder_stage?: ReconciliationStage;
  reminder_count?: number;
}

export interface ReconciliationStats {
  total: number;
  sent: number;
  approved: number;
  disputed: number;
  pending: number;
  allPendingCount?: number;
  allApprovedCount?: number;
  allDisputedCount?: number;
  hasPhone: number;
  hasEmail: number;
  hasBoth: number;
  missingContact: number;
}

export interface SmtpConfig {
  configured?: boolean;
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from_address: string;
}

export interface WhatsAppStatus {
  isConnected: boolean;
  qrCode: string | null;
  phoneNumber?: string;
  name?: string;
}

export interface WhatsAppInboxMessage {
  id: string;
  firm_id?: string | null;
  firm_name?: string | null;
  phone: string;
  clean_phone: string;
  direction: 'INCOMING' | 'OUTGOING';
  message_type: 'TEXT' | 'DOCUMENT' | 'IMAGE' | 'RECONCILIATION' | 'INVOICE' | 'REMINDER' | 'OTP';
  content: string;
  media_url?: string | null;
  media_name?: string | null;
  system: string;
  timestamp: string;
  is_read: number;
  metadata?: any;
}

export interface WhatsAppInboxThread {
  clean_phone: string;
  phone: string;
  firm_id?: string | null;
  firm_name?: string | null;
  last_content: string;
  last_direction: 'INCOMING' | 'OUTGOING';
  last_message_type: string;
  last_timestamp: string;
  unread_count: number;
  total_messages: number;
}

export interface AutopilotStatus {
  autopilotActive: boolean;
  today: string;
  connections: {
    whatsapp: {
      connected: boolean;
      phoneNumber?: string | null;
    };
    smtp: {
      configured: boolean;
      host?: string | null;
      user?: string | null;
    };
    telegram: {
      configured: boolean;
      botUsername?: string | null;
      allowedUsersCount: number;
    };
    managerPhone?: string | null;
  };
  nextScheduledEvent?: {
    quarterKey: 'Q1' | 'Q2' | 'Q3' | 'Q4';
    quarterName: string;
    cutoffDate: string;
    stage: ReconciliationStage;
    stageName: string;
    targetDate: string;
    daysRemaining: number;
    isToday: boolean;
    ruleDesc: string;
  } | null;
  recentLogs: Array<{
    id: number;
    trigger_key: string;
    period: string;
    stage: string;
    stage_name?: string;
    target_date: string;
    executed_at: string;
    status: 'SUCCESS' | 'WARNING_CONNECTION' | 'ERROR';
    sent_count: number;
    details?: string;
  }>;
}


