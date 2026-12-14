import type { WarmVoiceTransferPacket, WorkforceEmployeeIdentity } from "./types";

export class WarmVoiceTransferEngine {
  /**
   * Constructs a warm voice transfer packet with whisper metadata for the Registry hire on the call.
   * It carries only what the caller supplied and what Registry holds: no invented supervisor, extension or voice tuning.
   */
  static buildTransferPacket(params: {
    callSid: string;
    callerNumber: string;
    customerName: string;
    tenantId: string;
    employee: WorkforceEmployeeIdentity;
    sentimentScore: number;
    issueSummary: string;
    suggestedAction: string;
  }): WarmVoiceTransferPacket {
    const whisperSummary = `Caller ${params.customerName} (${params.callerNumber}) on line. Sentiment: ${Math.round(
      params.sentimentScore * 100
    )}%. Issue: ${params.issueSummary}. Suggested: ${params.suggestedAction}.`;

    return {
      callSid: params.callSid,
      callerNumber: params.callerNumber,
      customerName: params.customerName,
      sentimentScore: params.sentimentScore,
      summaryWhisper: whisperSummary,
      suggestedAction: params.suggestedAction,
      sipHeaders: {
        "X-ServiceV8-CallSid": params.callSid,
        "X-ServiceV8-Tenant": params.tenantId,
        "X-ServiceV8-Employee": params.employee.name,
        "X-ServiceV8-Installation": params.employee.installationId,
        "X-ServiceV8-Whisper": encodeURIComponent(whisperSummary),
      },
    };
  }
}
