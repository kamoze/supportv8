/**
 * Sophia's phone calls through Voice (docsv8 docs/architecture/2026-12-09-voice-call-paths-and-call-separation.md, sections 6
 * to 8 and slice 6; cutover R7d). Voice answers the call and asks Support, through Work Delegation, for each thing Sophia may
 * do (decision 7, owner 2026-12-09):
 *
 *  - `supportv8.voice_call_turn` (Work Delegation id `cap_supportv8_voice_call_turn`): look up the ticket the caller gives the
 *    reference for, search help articles, open a ticket, add a note to the caller's ticket. Nothing else.
 *  - `supportv8.voice_call_record` (`cap_supportv8_voice_call_record`): attach the call's summary and transcript to the ticket
 *    the call opened or updated, once per call id.
 *
 * The inputs and outputs are Registry's contracts (servicev8-registry contracts/support-voice-calls/v1). Work Delegation has
 * already checked the input against the input schema; it is parsed again here, strictly, because this is the domain boundary.
 * Caller speech is personal data: nothing here logs a request, a reference, a note, a summary or a transcript.
 */
import { createHash } from 'node:crypto';
import type { ConsumerHandlers, Evidence, Job, Reporter } from '@/lib/work-delegation/client';
import { canonicalize } from '@/lib/work-delegation/client/canonical';

export const VOICE_CALL_TURN = 'supportv8.voice_call_turn';
export const VOICE_CALL_RECORD = 'supportv8.voice_call_record';
/** Work Delegation's capability id for a manifest capability: `cap_` and the name with its dot as an underscore. */
export const capabilityIdOf = (capability: string) => `cap_${capability.replace(/\./g, '_')}`;
export const VOICE_CALL_TURN_ID = capabilityIdOf(VOICE_CALL_TURN);
export const VOICE_CALL_RECORD_ID = capabilityIdOf(VOICE_CALL_RECORD);
/** The only employee Support answers calls for. */
export const SOPHIA = 'sophia';
/** How a caller with no name is shown on a ticket a call opened. */
export const UNNAMED_CALLER = 'Phone caller';

const REF = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;
const HANDLE = /^[a-z][a-z0-9_-]{0,31}$/;
const NO_CONTROLS = /^[^\u0000-\u001f\u007f]*$/;

export type TurnRequest =
  | { action: 'ticket_lookup'; reference: string }
  | { action: 'help_search'; query: string }
  | { action: 'ticket_open'; subject: string; description: string; callerName?: string }
  | { action: 'ticket_note'; reference: string; note: string };
export type TurnInput = { callId: string; routeId: string; employee: string; turnKey: string; request: TurnRequest };
export type RecordInput = { callId: string; routeId: string; employee: string; ticketReference: string; summary: string;
  transcript: Array<{ speaker: 'caller' | 'employee'; text: string }>; startedAt?: string; endedAt: string };

type Row = Record<string, unknown>;
const obj = (v: unknown): Row | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Row : null);
const only = (r: Row, keys: readonly string[]) => Object.keys(r).every((k) => keys.includes(k));
const str = (v: unknown, max: number, pattern?: RegExp, min = 1): string | null =>
  typeof v === 'string' && v.length >= min && v.length <= max && (!pattern || pattern.test(v)) ? v : null;

/** The turn input, exactly as the contract allows it, or null. */
export function parseTurnInput(raw: unknown): TurnInput | null {
  const r = obj(raw);
  if (!r || !only(r, ['call_id', 'route_id', 'employee', 'turn_key', 'caller_phone', 'request'])) return null;
  const callId = str(r.call_id, 200, REF), routeId = str(r.route_id, 200, REF), employee = str(r.employee, 32, HANDLE), turnKey = str(r.turn_key, 200, REF);
  if (!callId || !routeId || !employee || !turnKey) return null;
  if (r.caller_phone !== undefined && !str(r.caller_phone, 16, /^\+[0-9]{7,15}$/)) return null;
  const q = obj(r.request);
  if (!q) return null;
  let request: TurnRequest | null = null;
  if (q.action === 'ticket_lookup' && only(q, ['action', 'reference'])) {
    const reference = str(q.reference, 64, REF);
    if (reference) request = { action: 'ticket_lookup', reference };
  } else if (q.action === 'help_search' && only(q, ['action', 'query'])) {
    const query = str(q.query, 500, NO_CONTROLS);
    if (query?.trim()) request = { action: 'help_search', query: query.trim() };
  } else if (q.action === 'ticket_open' && only(q, ['action', 'subject', 'description', 'caller_name'])) {
    const subject = str(q.subject, 200, NO_CONTROLS), description = str(q.description, 4000);
    const callerName = q.caller_name === undefined ? undefined : str(q.caller_name, 120, NO_CONTROLS);
    if (subject?.trim() && description?.trim() && callerName !== null) {
      request = { action: 'ticket_open', subject: subject.trim(), description: description.trim(), ...(callerName?.trim() ? { callerName: callerName.trim() } : {}) };
    }
  } else if (q.action === 'ticket_note' && only(q, ['action', 'reference', 'note'])) {
    const reference = str(q.reference, 64, REF), note = str(q.note, 4000);
    if (reference && note?.trim()) request = { action: 'ticket_note', reference, note: note.trim() };
  }
  // The caller's number is accepted (the contract allows it) but never kept or used: the call id ties the turns together.
  return request ? { callId, routeId, employee, turnKey, request } : null;
}

/** The record input, exactly as the contract allows it, or null. */
export function parseRecordInput(raw: unknown): RecordInput | null {
  const r = obj(raw);
  if (!r || !only(r, ['call_id', 'route_id', 'employee', 'ticket_reference', 'summary', 'transcript', 'started_at', 'ended_at'])) return null;
  const callId = str(r.call_id, 200, REF), routeId = str(r.route_id, 200, REF), employee = str(r.employee, 32, HANDLE);
  const ticketReference = str(r.ticket_reference, 64, REF), summary = str(r.summary, 4000), endedAt = str(r.ended_at, 64);
  const startedAt = r.started_at === undefined ? undefined : str(r.started_at, 64, undefined, 0);
  if (!callId || !routeId || !employee || !ticketReference || !summary?.trim() || !endedAt || startedAt === null) return null;
  if (!Array.isArray(r.transcript) || r.transcript.length > 2000) return null;
  const transcript: RecordInput['transcript'] = [];
  for (const item of r.transcript) {
    const t = obj(item);
    if (!t || !only(t, ['speaker', 'text']) || (t.speaker !== 'caller' && t.speaker !== 'employee')) return null;
    const text = str(t.text, 4000);
    if (!text) return null;
    transcript.push({ speaker: t.speaker, text });
  }
  return { callId, routeId, employee, ticketReference, summary: summary.trim(), transcript, ...(startedAt ? { startedAt } : {}), endedAt };
}

/** The workspace a job is for: the Support installation's own Runtime workspace in the job's tenant. */
export type CallWorkspace = { nativeTenantId: string; accountId: string };
export type CallTicket = { reference: string; status: string; subject: string };

/** What the capabilities need from Support's database. Every method acts inside one workspace's row-level-security scope. */
export interface VoiceCallStore {
  workspace(installationId: string, registryTenantId: string): Promise<CallWorkspace | null>;
  /** The ticket with this reference, recorded against the call (so a later note may name it), or null. */
  lookupTicket(ws: CallWorkspace, call: { callId: string; turnKey: string }, reference: string): Promise<CallTicket | null>;
  searchHelp(ws: CallWorkspace, query: string): Promise<Array<{ title: string; summary: string }>>;
  /** Opens a ticket once per (call, turn key); a retry returns the same ticket. */
  openTicket(ws: CallWorkspace, call: { callId: string; turnKey: string }, input: { subject: string; description: string; callerName: string }): Promise<CallTicket>;
  /**
   * Adds the note once per (call, turn key), only to a ticket this call already looked up or opened ("the caller's ticket").
   * 'not_found': no such ticket; 'refused': the ticket is not this call's.
   */
  noteTicket(ws: CallWorkspace, call: { callId: string; turnKey: string }, reference: string, note: string): Promise<CallTicket | 'not_found' | 'refused'>;
  /**
   * Attaches the summary and transcript once per call id, only to a ticket this call opened or added a note to.
   * 'refused' otherwise; `replayed` when the call was already attached.
   */
  attachRecord(ws: CallWorkspace, input: RecordInput): Promise<{ ticketReference: string; replayed: boolean } | 'refused'>;
}

export type AdmitReason = 'resource_not_authorized' | 'input_invalid' | 'deadline_unachievable' | 'capability_retired' | 'other';
type Log = (event: string, fields: Record<string, string | number | boolean>) => void;

const sha256 = (value: unknown) => createHash('sha256').update(canonicalize(value)).digest('hex');
const evidenceOf = (type: string, ref: string, output: Record<string, unknown>): Evidence =>
  ({ type, ref, sha256: sha256(output), media: 'application/json' });

/**
 * The consumer handlers for one Support installation in one tenant. Admission checks only what can be known without
 * touching a ticket (capability, input, employee, deadline, workspace); the run does the one action and reports it with
 * its JSON evidence. Outcomes are reason codes only.
 */
export function voiceCallHandlers(input: {
  tenantId: string; installationId: string; store: VoiceCallStore; now?: () => number; log?: Log;
}): Pick<ConsumerHandlers, 'admit' | 'run' | 'resume'> {
  const now = input.now ?? Date.now;
  const log: Log = input.log ?? ((event, fields) => console.log(JSON.stringify({ event, component: 'voice-calls', ...fields })));
  const parse = (job: Job) => job.capability_id === VOICE_CALL_TURN_ID ? { kind: 'turn' as const, turn: parseTurnInput(job.input) }
    : job.capability_id === VOICE_CALL_RECORD_ID ? { kind: 'record' as const, record: parseRecordInput(job.input) } : null;
  const workspace = () => input.store.workspace(input.installationId, input.tenantId);

  async function admit(job: Job): Promise<{ accept: true; runId: string } | { accept: false; reason: AdmitReason }> {
    const parsed = parse(job);
    if (!parsed) return reject(job, 'capability_retired');
    const employee = parsed.kind === 'turn' ? parsed.turn?.employee : parsed.record?.employee;
    if (parsed.kind === 'turn' ? !parsed.turn : !parsed.record) return reject(job, 'input_invalid');
    if (employee !== SOPHIA) return reject(job, 'resource_not_authorized');
    const completeBy = Date.parse(job.deadline?.complete_by ?? '');
    if (Number.isFinite(completeBy) && completeBy <= now()) return reject(job, 'deadline_unachievable');
    if (!(await workspace())) return reject(job, 'resource_not_authorized');
    return { accept: true, runId: `spt_vc_${job.dispatch_id.slice(4).toLowerCase()}` };
  }
  function reject(job: Job, reason: AdmitReason): { accept: false; reason: AdmitReason } {
    log('voice_calls.admit', { capability: job.capability_id, outcome: 'rejected', reason });
    return { accept: false, reason };
  }

  async function run(job: Job, report: Reporter): Promise<void> {
    const parsed = parse(job);
    const ws = parsed ? await workspace() : null;
    if (!parsed || !ws) { await report.failed('resource_not_authorized'); return; }
    if (parsed.kind === 'turn') {
      if (!parsed.turn) { await report.failed('input_invalid'); return; }
      const output = await turn(ws, parsed.turn);
      log('voice_calls.turn', { action: output.action, outcome: output.outcome });
      await report.succeeded(output, [evidenceOf('support_voice_turn',
        `supportv8://voice-calls/${encodeURIComponent(parsed.turn.callId)}/turns/${encodeURIComponent(parsed.turn.turnKey)}`, output)]);
      return;
    }
    if (!parsed.record) { await report.failed('input_invalid'); return; }
    const attached = await input.store.attachRecord(ws, parsed.record);
    if (attached === 'refused') {
      log('voice_calls.record', { outcome: 'refused' });
      await report.failed('resource_not_authorized', 'The ticket is not one this call opened or updated');
      return;
    }
    const output = { call_id: parsed.record.callId, ticket_reference: attached.ticketReference, attached: true as const, ...(attached.replayed ? { replayed: true } : {}) };
    log('voice_calls.record', { outcome: attached.replayed ? 'replayed' : 'attached' });
    await report.succeeded(output, [evidenceOf('support_voice_record', `supportv8://voice-calls/${encodeURIComponent(parsed.record.callId)}/record`, output)]);
  }

  async function turn(ws: CallWorkspace, t: TurnInput): Promise<Record<string, unknown> & { action: string; outcome: string }> {
    const call = { callId: t.callId, turnKey: t.turnKey };
    const ticketOut = (x: CallTicket) => ({ reference: x.reference.slice(0, 64), status: x.status.slice(0, 64), subject: x.subject.slice(0, 200) });
    switch (t.request.action) {
      case 'ticket_lookup': {
        const found = await input.store.lookupTicket(ws, call, t.request.reference);
        return found ? { action: 'ticket_lookup', outcome: 'done', ticket: ticketOut(found) } : { action: 'ticket_lookup', outcome: 'not_found' };
      }
      case 'help_search': {
        const articles = (await input.store.searchHelp(ws, t.request.query)).slice(0, 5)
          .map((a) => ({ title: a.title.slice(0, 200), summary: a.summary.slice(0, 1000) })).filter((a) => a.title);
        return articles.length ? { action: 'help_search', outcome: 'done', articles } : { action: 'help_search', outcome: 'not_found' };
      }
      case 'ticket_open': {
        const opened = await input.store.openTicket(ws, call, { subject: t.request.subject, description: t.request.description,
          callerName: t.request.callerName ?? UNNAMED_CALLER });
        return { action: 'ticket_open', outcome: 'done', ticket: ticketOut(opened) };
      }
      case 'ticket_note': {
        const noted = await input.store.noteTicket(ws, call, t.request.reference, t.request.note);
        return noted === 'not_found' || noted === 'refused' ? { action: 'ticket_note', outcome: noted } : { action: 'ticket_note', outcome: 'done', ticket: ticketOut(noted) };
      }
    }
  }

  // Each run is one short database action. After a restart the client hands back only the dispatch, not its input, so an
  // interrupted run is reported failed: Voice treats a turn that does not finish as "I'll pass that on", and every effect is
  // keyed by call and turn, so nothing is done twice.
  return { admit, run, resume: async (_job, _runId, report) => { log('voice_calls.resume', { outcome: 'interrupted' }); await report.failed('interrupted'); } };
}
