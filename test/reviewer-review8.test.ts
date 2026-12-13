import {describe,it,expect,beforeEach,afterEach,vi} from 'vitest';
import {NextRequest} from 'next/server';
import {GET as tickets} from '../src/app/api/runtime/tickets/route';
import {POST as scenarios} from '../src/app/api/scenarios/route';
import {POST as marketplace} from '../src/app/api/marketplace/route';
import {signRuntimeEmployeeToken,clearRuntimeRecordsStateForTesting,setTenantTicketsForTesting} from '../src/lib/platform/runtime-records';
import {handleAppAcquisition,handleAppLaunch,clearAcquisitionState,setPlanEligibilityFact} from '../src/lib/platform/acquisition';
import {signRuntimeSupportSession,setCustomRuntimeAccessResolverForTesting,RUNTIME_SUPPORT_COOKIE} from '../src/lib/service-app/runtime-session';
import {clearConversationStoreForTesting,getThreadTurnHistory} from '../src/lib/platform/conversation';
import {clearScenarioStoreForTesting} from '../src/lib/platform/scenarios';
import {ragIngestion} from '../src/lib/services/rag-ingestion-service';
const secret='review-only-fixture-not-production';
function req(path:string,body:any,cap:'support:manage'|'support:read'='support:manage',actor='review-owner-a') {
 const workspaceId='tenant_rt_'+'a'.repeat(48);
 const token=signRuntimeSupportSession({accountId:'acct-a',tenantId:workspaceId,workspaceId,verticalId:'runtime',installationId:'fixture-install-a',sub:actor,roleCap:cap,tenantDomain:'tenant-a'},secret);
 return new NextRequest('https://tenant-a.support.servicev8.com'+path,{method:'POST',headers:{host:'tenant-a.support.servicev8.com',cookie:`${RUNTIME_SUPPORT_COOKIE}=${token}`,'content-type':'application/json'},body:JSON.stringify(body)});
}

import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {marketplaceService} from '../src/lib/services/marketplace-service';
import { activeSupportWorkforceForTesting, setSupportWorkforceForTesting } from '@/lib/workforce/registry-workforce';
let folder:string;
beforeEach(()=>{folder=mkdtempSync(join(tmpdir(),'support-r8-'));process.env.SUPPORTV8_RUNTIME_SESSION_SECRET=secret;process.env.SUPPORTV8_CONVERSATION_FILE=join(folder,'conversations.json');delete process.env.DATABASE_URL;clearAcquisitionState();clearConversationStoreForTesting();clearScenarioStoreForTesting();setCustomRuntimeAccessResolverForTesting(async scope=>({...scope,capability:'support:manage',email:'review@example.test',domain:'tenant-a'} as any));});
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();delete process.env.DATABASE_URL;delete process.env.MARKETPLACE_URL;delete process.env.SUPPORTV8_CONVERSATION_FILE;setCustomRuntimeAccessResolverForTesting(null);rmSync(folder,{recursive:true,force:true});});
it.each([{status:'rejected',reason:'plan_denied'},{status:'accepted',installationId:'foreign-installation81',tenantId:'foreign-tenant81',accountId:'foreign-account81'}])('SP81 HTTP200 owner body $status cannot create an active installation',async ownerBody=>{setPlanEligibilityFact('tenant-a','starter');process.env.MARKETPLACE_URL='https://synthetic-marketplace.invalid';const calls:any[]=[];vi.stubGlobal('fetch',async(url:any,options:any)=>{calls.push({url:String(url),body:JSON.parse(options.body),headers:options.headers});return Response.json(ownerBody)});const r=await marketplace(req('/api/marketplace',{action:'app_acquire',offerId:'servicev8.service-app.supportv8',clientAcquisitionId:randomUUID()}));const body=await r.json();console.log('SP81',{ownerBody,status:r.status,body,calls});expect(r.status).toBeGreaterThanOrEqual(400);});
it('SP82 catalog-listed hire is not acquired scenario execution',async()=>{setSupportWorkforceForTesting(async()=>activeSupportWorkforceForTesting(['emp_support_lead']));const saved=await scenarios(req('/api/scenarios',{action:'save',scenarioId:'sc_support_triage',name:'R8',participants:['emp_support_lead']}));const config=await saved.json();const r=await scenarios(req('/api/scenarios',{action:'run',configId:config.data.id,idempotencyKey:randomUUID()}));console.log('SP82',{status:r.status,body:await r.clone().json()});expect(r.status).toBeGreaterThanOrEqual(400);});
