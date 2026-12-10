import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { clientStoreDdl, type Job, type Reporter } from '@/lib/work-delegation/client';
import { parseRecordInput, parseTurnInput, voiceCallHandlers, VOICE_CALL_RECORD_ID, VOICE_CALL_TURN_ID, type CallWorkspace, type RecordInput,
  type VoiceCallStore } from '@/lib/voice-calls/capabilities';
import { clientCredentialsToken, readVoiceCallSetting, startVoiceCallConsumer, VOICE_CALL_CLIENT_LAYOUT } from '@/lib/voice-calls/consumer';

const root = new URL('../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');

describe('vendored Work Delegation client', () => {
  it('matches its pin', () => {
    const pin = JSON.parse(read('contracts/work-delegation-client-owner.json')) as { files: Array<{ target: string; sha256: string }> };
    for (const file of pin.files) expect(createHash('sha256').update(readFileSync(new URL(file.target, root))).digest('hex'), file.target).toBe(file.sha256);
  });

  it('migration 017 carries exactly the generated client tables', () => {
    const sql = read('migrations/017_voice_call_delegation.sql');
    const block = sql.split('-- BEGIN GENERATED WORK DELEGATION CLIENT DDL\n')[1]!.split('\n-- END GENERATED WORK DELEGATION CLIENT DDL')[0]!;
    expect(block.trim()).toBe(clientStoreDdl(VOICE_CALL_CLIENT_LAYOUT).trim());
    expect(sql).toContain('FORCE ROW LEVEL SECURITY');
  });
});

describe('switch and settings', () => {
  const full = { SUPPORT_VOICE_CALLS_ENABLED: 'true', SUPPORT_WORK_DELEGATION_URL: 'https://wd.example.test', SUPPORT_WORK_DELEGATION_TOKEN_URL: 'https://id.example.test/token',
    SUPPORT_WORK_DELEGATION_CLIENT_ID: 'supportv8-work-delegation', SUPPORT_WORK_DELEGATION_CLIENT_SECRET: 'x', SUPPORT_WORK_DELEGATION_RECEIPT_PRIVATE_KEY_PEM: 'k',
    DATABASE_URL: 'postgres://127.0.0.1/x' };
  it('is off unless exactly "true"', async () => {
    expect(readVoiceCallSetting({})).toEqual({ enabled: false });
    expect(readVoiceCallSetting({ ...full, SUPPORT_VOICE_CALLS_ENABLED: 'TRUE' })).toEqual({ enabled: false });
    expect(await startVoiceCallConsumer({ env: {} })).toBeUndefined();
  });
  it('names the first missing setting and starts nothing', async () => {
    expect(readVoiceCallSetting({ ...full, SUPPORT_WORK_DELEGATION_URL: '' })).toEqual({ enabled: true, reason: 'work_delegation_url_missing' });
    expect(readVoiceCallSetting({ ...full, SUPPORT_WORK_DELEGATION_CLIENT_SECRET: ' ' })).toEqual({ enabled: true, reason: 'client_missing' });
    expect(readVoiceCallSetting({ ...full, SUPPORT_WORK_DELEGATION_RECEIPT_PRIVATE_KEY_PEM: undefined })).toEqual({ enabled: true, reason: 'receipt_key_missing' });
    const logged: unknown[] = [];
    expect(await startVoiceCallConsumer({ env: full, log: (event, fields) => logged.push({ event, fields }) })).toBeUndefined();
    expect(logged).toEqual([{ event: 'voice_calls.disabled', fields: { reason: 'receipt_key_invalid' } }]);
    expect(JSON.stringify(logged)).not.toContain('supportv8-work-delegation');
  });
  it('caches the workload token', async () => {
    let calls = 0;
    const token = clientCredentialsToken({ tokenUrl: 'https://id.example.test/token', clientId: 'c', clientSecret: 's',
      fetcher: (async () => { calls++; return new Response(JSON.stringify({ access_token: 'tok', expires_in: 120 })); }) as typeof fetch });
    expect(await token()).toBe('tok');
    expect(await token()).toBe('tok');
    expect(calls).toBe(1);
  });
});

const turn = (request: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  ({ call_id: 'call_1', route_id: 'route_1', employee: 'sophia', turn_key: 'turn_1', request, ...extra });

describe('contract inputs', () => {
  it('accepts each of the four actions and nothing else', () => {
    expect(parseTurnInput(turn({ action: 'ticket_lookup', reference: 'SV8-1' }))?.request).toEqual({ action: 'ticket_lookup', reference: 'SV8-1' });
    expect(parseTurnInput(turn({ action: 'help_search', query: 'reset password' }))?.request.action).toBe('help_search');
    expect(parseTurnInput(turn({ action: 'ticket_open', subject: 'Login', description: 'Cannot sign in' }))?.request).toEqual(
      { action: 'ticket_open', subject: 'Login', description: 'Cannot sign in' });
    expect(parseTurnInput(turn({ action: 'ticket_note', reference: 'SV8-1', note: 'Called back' }))?.request.action).toBe('ticket_note');
    expect(parseTurnInput(turn({ action: 'ticket_close', reference: 'SV8-1' }))).toBeNull();
    expect(parseTurnInput(turn({ action: 'ticket_lookup', reference: 'SV8-1', extra: 1 }))).toBeNull();
    expect(parseTurnInput(turn({ action: 'ticket_lookup', reference: 'SV8-1' }, { tenant_id: 't' }))).toBeNull();
    expect(parseTurnInput(turn({ action: 'ticket_lookup', reference: 'SV8-1' }, { caller_phone: '555' }))).toBeNull();
  });
  it('accepts a record only with a summary, an end time and caller or employee lines', () => {
    const record = { call_id: 'call_1', route_id: 'route_1', employee: 'sophia', ticket_reference: 'SV8-1', summary: 'Asked about login.',
      transcript: [{ speaker: 'caller', text: 'Hi' }, { speaker: 'employee', text: 'Hello' }], ended_at: '2026-12-10T10:00:00Z' };
    expect(parseRecordInput(record)?.transcript).toHaveLength(2);
    expect(parseRecordInput({ ...record, summary: ' ' })).toBeNull();
    expect(parseRecordInput({ ...record, transcript: [{ speaker: 'agent', text: 'x' }] })).toBeNull();
  });
});

function fakeStore(over: Partial<VoiceCallStore> = {}): VoiceCallStore & { calls: string[] } {
  const calls: string[] = [];
  const ticket = { reference: 'SV8-CALL-1', status: 'open', subject: 'Login' };
  return {
    calls,
    async workspace(installationId, tenantId) { calls.push(`workspace:${installationId}:${tenantId}`); return { nativeTenantId: 'tenant_a', accountId: 'acct' }; },
    async lookupTicket(_ws, _call, reference) { calls.push(`lookup:${reference}`); return reference === 'SV8-CALL-1' ? ticket : null; },
    async searchHelp() { return [{ title: 'Reset your password', summary: 'Use the link.' }]; },
    async openTicket(_ws: CallWorkspace, call) { calls.push(`open:${call.turnKey}`); return ticket; },
    async noteTicket(_ws, _call, reference) { return reference === 'SV8-CALL-1' ? ticket : 'refused'; },
    async attachRecord(_ws, input: RecordInput) { return input.ticketReference === 'SV8-CALL-1' ? { ticketReference: 'SV8-CALL-1', replayed: false } : 'refused'; },
    ...over,
  };
}

function job(capability: string, input: unknown, completeBy = '2999-01-01T00:00:00Z'): Job {
  return { dispatch_id: 'dsp_01JABCDEFGHJKMNPQRSTVWXYZ0', job_id: 'job_01JABCDEFGHJKMNPQRSTVWXYZ0', capability_id: capability, capability_version: '1.0.0',
    origin_ref: { type: 'voice.call_turn', id: 'x' }, input: input as Record<string, unknown>, allowed_effects: ['read', 'write'], tiers: {}, evidence_required: [],
    deadline: { complete_by: completeBy }, spec_digest: 'sha256:x' } as unknown as Job;
}

function reporter() {
  const seen: Array<{ kind: string; output?: Record<string, unknown>; evidence?: unknown[]; code?: string }> = [];
  const r = {
    succeeded: async (output?: Record<string, unknown>, evidence?: unknown[]) => { seen.push({ kind: 'succeeded', ...(output ? { output } : {}), ...(evidence ? { evidence } : {}) }); },
    failed: async (code: string) => { seen.push({ kind: 'failed', code }); },
  } as unknown as Reporter;
  return { r, seen };
}

describe('handlers', () => {
  const handlers = (store = fakeStore()) => voiceCallHandlers({ tenantId: 'reg_t', installationId: 'inst_support', store, log: () => undefined });

  it('admits a Sophia turn in its own workspace', async () => {
    const store = fakeStore();
    expect(await handlers(store).admit(job(VOICE_CALL_TURN_ID, turn({ action: 'ticket_lookup', reference: 'SV8-1' })))).toEqual({ accept: true, runId: expect.stringMatching(/^spt_vc_/) });
    expect(store.calls).toContain('workspace:inst_support:reg_t');
  });

  it('refuses another capability, bad input, another employee, a missed deadline and a missing workspace', async () => {
    const ok = turn({ action: 'ticket_lookup', reference: 'SV8-1' });
    expect(await handlers().admit(job('cap_supportv8_something_else', ok))).toEqual({ accept: false, reason: 'capability_retired' });
    expect(await handlers().admit(job(VOICE_CALL_TURN_ID, { ...ok, request: { action: 'refund' } }))).toEqual({ accept: false, reason: 'input_invalid' });
    expect(await handlers().admit(job(VOICE_CALL_TURN_ID, { ...ok, employee: 'vivian' }))).toEqual({ accept: false, reason: 'resource_not_authorized' });
    expect(await handlers().admit(job(VOICE_CALL_TURN_ID, ok, '2000-01-01T00:00:00Z'))).toEqual({ accept: false, reason: 'deadline_unachievable' });
    expect(await handlers(fakeStore({ workspace: async () => null })).admit(job(VOICE_CALL_TURN_ID, ok))).toEqual({ accept: false, reason: 'resource_not_authorized' });
  });

  it('runs each action and reports its output with JSON evidence', async () => {
    const run = async (request: Record<string, unknown>) => { const { r, seen } = reporter(); await handlers().run(job(VOICE_CALL_TURN_ID, turn(request)), r); return seen[0]!; };
    const lookup = await run({ action: 'ticket_lookup', reference: 'SV8-CALL-1' });
    expect(lookup.output).toEqual({ action: 'ticket_lookup', outcome: 'done', ticket: { reference: 'SV8-CALL-1', status: 'open', subject: 'Login' } });
    expect(lookup.evidence).toEqual([expect.objectContaining({ type: 'support_voice_turn', media: 'application/json', sha256: expect.stringMatching(/^[0-9a-f]{64}$/) })]);
    expect((await run({ action: 'ticket_lookup', reference: 'NOPE' })).output).toEqual({ action: 'ticket_lookup', outcome: 'not_found' });
    expect((await run({ action: 'help_search', query: 'password' })).output).toEqual({ action: 'help_search', outcome: 'done',
      articles: [{ title: 'Reset your password', summary: 'Use the link.' }] });
    expect((await run({ action: 'ticket_open', subject: 'Login', description: 'Cannot sign in' })).output).toMatchObject({ action: 'ticket_open', outcome: 'done' });
    expect((await run({ action: 'ticket_note', reference: 'OTHER', note: 'x' })).output).toEqual({ action: 'ticket_note', outcome: 'refused' });
  });

  it('attaches a record once, only to the call\'s ticket', async () => {
    const record = { call_id: 'call_1', route_id: 'route_1', employee: 'sophia', ticket_reference: 'SV8-CALL-1', summary: 'Login help.',
      transcript: [{ speaker: 'caller', text: 'Hi' }], ended_at: '2026-12-10T10:00:00Z' };
    let { r, seen } = reporter();
    await handlers().run(job(VOICE_CALL_RECORD_ID, record), r);
    expect(seen[0]).toMatchObject({ kind: 'succeeded', output: { call_id: 'call_1', ticket_reference: 'SV8-CALL-1', attached: true } });
    ({ r, seen } = reporter());
    await handlers().run(job(VOICE_CALL_RECORD_ID, { ...record, ticket_reference: 'SOMEONE-ELSES' }), r);
    expect(seen[0]).toEqual({ kind: 'failed', code: 'resource_not_authorized' });
    ({ r, seen } = reporter());
    await handlers(fakeStore({ attachRecord: async () => ({ ticketReference: 'SV8-CALL-1', replayed: true }) })).run(job(VOICE_CALL_RECORD_ID, record), r);
    expect(seen[0]?.output).toEqual({ call_id: 'call_1', ticket_reference: 'SV8-CALL-1', attached: true, replayed: true });
  });

  it('never logs what was said', async () => {
    const lines: string[] = [];
    const h = voiceCallHandlers({ tenantId: 'reg_t', installationId: 'inst_support', store: fakeStore(), log: (e, f) => lines.push(JSON.stringify({ e, f })) });
    const { r } = reporter();
    await h.run(job(VOICE_CALL_TURN_ID, turn({ action: 'ticket_open', subject: 'Secret subject', description: 'Private words' })), r);
    expect(lines.join('\n')).not.toMatch(/Secret subject|Private words|call_1/);
  });
});
