import type { QueryCategory } from './corpus'

export interface HitSummary {
  key: string
  title: string
  score: number
  via: { keyword: boolean; semantic: boolean }
  snippet: string
}

export interface QueryEvalResult {
  id: string
  category: QueryCategory
  query: string
  note: string
  expectedKeys: string[]
  mustContain?: string
  hits: HitSummary[]
  recallAt3: boolean
  recallAt8: boolean
  /** 1 / rank of first expected key, or 0 if not in top 8. */
  rr: number
  /** Whether mustContain appeared in top-3 returned chunk text (null if N/A). */
  caveatHit: boolean | null
  /** For negative queries: true if retrieval returned ANY hit (false positive). */
  falsePositive: boolean
  /** FTS-only (no semantic) Recall@3 for direct comparison. */
  ftsRecallAt3: boolean
  ftsFalsePositive: boolean
  /** UI similarNotes() Recall@3 / FalsePositive (when applicable). */
  similarRecallAt3: boolean
  similarFalsePositive: boolean
}

export interface CategoryMetrics {
  category: QueryCategory
  count: number
  recallAt3: number
  recallAt8: number
  mrr: number
  caveatRate: number | null
  falsePositiveRate: number | null
  ftsRecallAt3: number
  similarRecallAt3: number
  similarFpr: number | null
}

export interface ThresholdPoint {
  threshold: number
  positiveRecallAt3: number
  negativeFpr: number
  f1: number
}

export interface WorkflowResult {
  id: string
  name: string
  description: string
  calls: number
  inputTokens: number
  outputTokens: number
  /** Realistic multi-turn session tokens assuming 45K existing repo context & 90% prompt caching. */
  sessionCostUnits: number
  success: boolean
}

export interface SafetyReport {
  protectedLeaks: number
  skillLeaks: number
  scopeLeaks: number
  passed: boolean
}

export interface BenchmarkSnapshot {
  version: 1
  label: string
  timestamp: string
  commit: string
  branch: string
  chunksVersion: number
  corpusStats: {
    totalNotes: number
    regularNotes: number
    skills: number
    protectedNotes: number
    totalChunks: number
    totalQueries: number
  }
  summary: {
    positiveCount: number
    negativeCount: number
    recallAt3: number
    recallAt8: number
    mrr: number
    caveatRate: number
    negativeFpr: number
    ftsRecallAt3: number
    ftsNegativeFpr: number
    similarRecallAt3: number
    similarNegativeFpr: number
    avgWorkflowCalls: number
    totalWorkflowInputTokens: number
    totalWorkflowOutputTokens: number
    totalWorkflowSessionUnits: number
  }
  categories: CategoryMetrics[]
  thresholdSweep: ThresholdPoint[]
  workflows: WorkflowResult[]
  safety: SafetyReport
  queries: QueryEvalResult[]
}
