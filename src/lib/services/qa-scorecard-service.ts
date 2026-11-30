/**
 * supportV8 Automated QA & AI Compliance Scorecard Service
 * Multi-dimensional quality auditing across Technical Accuracy, Tone/Empathy,
 * Policy Compliance, FCR completeness, and AI Hallucination/Drift detection.
 */

import type { QaScorecard } from "../types/cx-types";

export interface QaMetrics {
  overallQaAverage: number;
  aiEmployeeAverage: number;
  humanAgentAverage: number;
  hallucinationRate: number;
  fcrAverage: number;
  scorecards: QaScorecard[];
}

const average = (values: number[]) =>
  values.length > 0 ? Math.round(values.reduce((sum, v) => sum + v, 0) / values.length) : 0;

export class QaScorecardService {
  // Scorecards per workspace. Empty until a real evaluation records one.
  private scorecards: Map<string, QaScorecard[]> = new Map();

  public getQaMetrics(tenantSlug: string): QaMetrics {
    const cards = this.scorecards.get(tenantSlug.toLowerCase().trim()) || [];
    const total = cards.length;
    const hallucinations = cards.filter((s) => s.hallucinationDetected).length;

    return {
      overallQaAverage: average(cards.map((s) => s.overallScore)),
      aiEmployeeAverage: average(
        cards.filter((s) => s.evaluatedEntity.type === "ai_employee").map((s) => s.overallScore)
      ),
      humanAgentAverage: average(
        cards.filter((s) => s.evaluatedEntity.type === "human_agent").map((s) => s.overallScore)
      ),
      hallucinationRate: total > 0 ? Number(((hallucinations / total) * 100).toFixed(1)) : 0,
      fcrAverage: average(cards.map((s) => s.resolutionCompletenessScore)),
      scorecards: [...cards],
    };
  }

  /** Store a scorecard produced by a real evaluation of one of this workspace's conversations. */
  public recordScorecard(tenantSlug: string, scorecard: QaScorecard): QaScorecard {
    const key = tenantSlug.toLowerCase().trim();
    this.scorecards.set(key, [scorecard, ...(this.scorecards.get(key) || [])]);
    return scorecard;
  }
}

export const qaSynthesizer = new QaScorecardService();
