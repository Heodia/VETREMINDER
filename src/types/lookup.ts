export type LookupStatus = 'found' | 'not_found' | 'policy_blocked';

export type SpeciesFilter = 'all' | 'dog' | 'cat';
export type LookupFocus = 'auto' | 'protocol' | 'drug';

export interface ProtocolStep {
  orderOrStage: string;
  relationTag?: string;
  purposeAndCondition: string;
  drugOrMethod: string;
  referenceDoseAndUnit: string;
  route: string;
  frequencyAndDuration: string;
  monitoringAndNotes: string;
  sourceRef: string;
}

export interface ProtocolResult {
  id: string;
  title: string;
  species: string;
  stageOrContext?: string;
  summary: string;
  steps: ProtocolStep[];
  monitoringNotes: string[];
  citations: string[];
  primarySource: string;
  pageRef?: string;
}

export interface DrugDoseRow {
  species: string;
  route: string;
  doseAndUnit: string;
  frequencyAndDuration: string;
  notes: string;
  sourceRef: string;
}

export interface DrugResult {
  id: string;
  name: string;
  pharmacologicalGroup?: string;
  dogDoseSummary?: string;
  catDoseSummary?: string;
  safetyWarning?: string;
  formulations?: string;
  action?: string;
  clinicalUse?: string;
  doses: DrugDoseRow[];
  contraindications?: string;
  adverseReactions?: string;
  drugInteractions?: string;
  safetyAndHandling?: string;
  citations: string[];
  primarySource: string;
  pageRef?: string;
}

export interface StructuredLookupData {
  kind: 'protocol' | 'drug';
  protocols?: ProtocolResult[];
  drugs?: DrugResult[];
}

export interface DrugSuggestion {
  name: string;
  displayName: string;
  matchedAlias?: string;
  matchType: 'exact' | 'prefix' | 'contains' | 'alias' | 'fuzzy';
  similarity: number;
}

export type LookupCategory = 'drug' | 'protocol' | 'other';

export interface LookupStats {
  totalLookups: number;
  currentTotalLookups: number;
  drugLookups: number;
  protocolLookups: number;
  currentDrugLookups: number;
  currentProtocolLookups: number;
  currentOtherLookups: number;
  legacyLookups: number;
  legacyDrugLookups: number;
  legacyProtocolLookups: number;
  legacyOtherLookups: number;
  updatedAt: string;
}

export interface PublicLookupResponse {
  status: LookupStatus;
  answer: string;
  totalLookups: number;
  lookupCategory?: LookupCategory;
  counted?: boolean;
  stats?: LookupStats;
  structured?: StructuredLookupData;
  suggestions?: DrugSuggestion[];
  relatedSuggestions?: DrugSuggestion[];
}


export type UsagePlatform = 'web' | 'pc' | 'android';

export interface UsageEvent {
  requestId: string;
  platform: UsagePlatform;
  appVersion: string;
  category: LookupCategory;
  status: LookupStatus;
  date: string; // YYYY-MM-DD in Asia/Saigon
}

export interface UsageDailyStats {
  date: string;
  total: number;
  web: number;
  pc: number;
  android: number;
  drug: number;
  protocol: number;
  other: number;
  found: number;
  notFound: number;
  policyBlocked: number;
  updatedAt: string;
}
