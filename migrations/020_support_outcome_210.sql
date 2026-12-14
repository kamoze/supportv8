-- One immutable successor per permanent installation. Never re-pin prior outbox rows.
CREATE TABLE supportv8.outcome_qualifications (
 installation_id varchar(128) PRIMARY KEY,
 acquisition_id varchar(128) NOT NULL, account_id varchar(128) NOT NULL,
 registry_tenant_id varchar(128) NOT NULL, native_workspace_id varchar(64) NOT NULL UNIQUE,
 pin jsonb NOT NULL CHECK(jsonb_typeof(pin)='object' AND octet_length(pin::text)<=4096),
 certificate jsonb NOT NULL CHECK(jsonb_typeof(certificate)='object' AND octet_length(certificate::text)<=32768),
 qualified_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(installation_id,acquisition_id,account_id,registry_tenant_id,native_workspace_id)
 REFERENCES supportv8.runtime_support_workspaces(installation_id,operation_id,account_id,registry_tenant_id,native_tenant_id)
);
ALTER TABLE supportv8.outcome_qualifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE supportv8.outcome_qualifications FORCE ROW LEVEL SECURITY;
CREATE POLICY operational_qualification_read ON supportv8.outcome_qualifications FOR SELECT
 USING(native_workspace_id=current_setting('app.current_tenant_id',true));
CREATE TRIGGER immutable_operational_qualification BEFORE UPDATE OR DELETE ON supportv8.outcome_qualifications
 FOR EACH ROW EXECUTE FUNCTION supportv8.deny_operational_evidence_mutation();

REVOKE ALL ON supportv8.outcome_qualifications FROM PUBLIC;
DO $evidence_grants$ DECLARE role_name text; BEGIN
 FOREACH role_name IN ARRAY ARRAY['supportv8_app','supportv8_relay','supportv8_scaler'] LOOP
  IF to_regrole(role_name) IS NOT NULL THEN
   EXECUTE format('REVOKE ALL ON supportv8.outcome_qualifications FROM %I',role_name);
  END IF;
 END LOOP;
END $evidence_grants$;
ALTER TABLE supportv8.outcome_qualifications ADD CONSTRAINT support_outcome_version
 CHECK ((pin->>'productVersion') IS NOT DISTINCT FROM '2.1.0');

-- Preserve the ACLs, lease and tenant checks from 011. No backfill of guessed outcomes.
CREATE OR REPLACE FUNCTION supportv8.qualify_operational_source(worker varchar,installation varchar,expected_pin jsonb,observed_certificate jsonb) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,supportv8 AS $$
DECLARE w supportv8.runtime_support_workspaces; existing jsonb; lease_deadline timestamptz;
BEGIN
 SELECT m.* INTO w FROM supportv8.runtime_support_workspaces m
 JOIN supportv8.tenants t ON t.id=m.native_tenant_id AND t.domain=m.native_domain AND t.servicev8_account_id=m.account_id
 JOIN supportv8.managed_support_registration_jobs j ON j.installation_id=m.installation_id AND j.acquisition_id=m.operation_id AND j.account_id=m.account_id AND j.registry_tenant_id=m.registry_tenant_id AND j.native_workspace_id=m.native_tenant_id
 WHERE m.installation_id=installation AND m.state='workspace_created' AND m.deleted_at IS NULL AND j.state='ready' AND j.desired_state='active' AND j.observed_generation=0 AND j.lease_owner=worker AND j.lease_expires_at>clock_timestamp() FOR SHARE OF m,t,j;
 IF NOT FOUND THEN RAISE EXCEPTION 'operational qualification lease or owner lost' USING ERRCODE='40001'; END IF;
 -- The row lock can wait past expiry; transaction now() is not a lease clock.
 SELECT lease_expires_at INTO lease_deadline FROM supportv8.managed_support_registration_jobs WHERE installation_id=installation;
 IF lease_deadline IS NULL OR lease_deadline<=clock_timestamp() THEN RAISE EXCEPTION 'operational qualification lease or owner lost' USING ERRCODE='40001'; END IF;
 IF coalesce(observed_certificate->>'productVersion','') NOT IN ('1.0.0','1.1.0','2.1.0')
 OR observed_certificate->'descriptor'->>'productVersion' IS DISTINCT FROM observed_certificate->>'productVersion'
 OR expected_pin IS DISTINCT FROM jsonb_build_object('contract','servicev8.operational-provenance.v1','accountId',w.account_id,'tenantId',w.registry_tenant_id,'installationId',w.installation_id,'productId','servicev8.service-app.supportv8','productVersion',observed_certificate->>'productVersion','target',jsonb_build_object('kind','service','targetAppId','runtime'),'sourceBinding','urn:servicev8:app:supportv8','workspaceId',w.native_tenant_id,'baseManifestDigest',observed_certificate->>'baseManifestDigest','descriptorDigest',observed_certificate->>'descriptorDigest','nativeBinding',jsonb_build_object('kind','support-permanent-tuple'))
 OR expected_pin->>'baseManifestDigest' !~ '^sha256:[a-f0-9]{64}$'
 OR expected_pin->>'descriptorDigest' IS DISTINCT FROM 'sha256:'||encode(sha256(convert_to(supportv8.operational_canonical_json(observed_certificate->'descriptor'),'UTF8')),'hex')
 OR observed_certificate->>'status' IS DISTINCT FROM 'supported'
 OR observed_certificate->'installation' IS DISTINCT FROM jsonb_build_object('accountId',w.account_id,'tenantId',w.registry_tenant_id,'installationId',w.installation_id,'productId','servicev8.service-app.supportv8','productVersion',observed_certificate->>'productVersion','target',jsonb_build_object('kind','service','targetAppId','runtime'))
 THEN RAISE EXCEPTION 'invalid operational qualification'; END IF;
 SELECT pin INTO existing FROM supportv8.outcome_qualifications WHERE installation_id=installation;
 IF NOT FOUND AND observed_certificate->>'productVersion'<>'2.1.0' THEN
 SELECT pin INTO existing FROM supportv8.operational_qualifications WHERE installation_id=installation;
 END IF;
 IF FOUND THEN
 IF existing IS DISTINCT FROM expected_pin THEN RAISE EXCEPTION 'immutable operational qualification conflict'; END IF;
 IF lease_deadline<=clock_timestamp() THEN RAISE EXCEPTION 'operational qualification lease or owner lost' USING ERRCODE='40001'; END IF;
 RETURN false; END IF;
 IF observed_certificate->>'productVersion'='2.1.0' THEN
  IF (SELECT array_agg(e->>'type' ORDER BY e->>'type') FROM jsonb_array_elements(observed_certificate->'descriptor'->'events') e)
     IS DISTINCT FROM ARRAY['com.servicev8.business.support.ticket-created.v2','com.servicev8.business.support.ticket-reopened.v2',
                            'com.servicev8.business.support.ticket-resolved.v2','com.servicev8.business.support.ticket-routed.v2']
  THEN RAISE EXCEPTION 'incomplete Support outcome qualification'; END IF;
 INSERT INTO supportv8.outcome_qualifications(installation_id,acquisition_id,account_id,registry_tenant_id,native_workspace_id,pin,certificate) SELECT w.installation_id,w.operation_id,w.account_id,w.registry_tenant_id,w.native_tenant_id,expected_pin,observed_certificate WHERE lease_deadline>clock_timestamp();
 ELSE
 INSERT INTO supportv8.operational_qualifications(installation_id,acquisition_id,account_id,registry_tenant_id,native_workspace_id,pin,certificate) SELECT w.installation_id,w.operation_id,w.account_id,w.registry_tenant_id,w.native_tenant_id,expected_pin,observed_certificate WHERE lease_deadline>clock_timestamp();
 END IF;
 IF NOT FOUND THEN RAISE EXCEPTION 'operational qualification lease or owner lost' USING ERRCODE='40001'; END IF;
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION supportv8.capture_operational_issue() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,supportv8 AS $$
DECLARE w supportv8.runtime_support_workspaces; q supportv8.operational_qualifications; pin jsonb; captured_pin jsonb; data jsonb; envelope jsonb; eid uuid; suffix text; transitions text[]:=ARRAY[]::text[]; occurred timestamptz; reason text; version text:='v1'; routed boolean:=false; reopened boolean:=false;
 elapsed bigint; intake text; action_reason text;
BEGIN
 IF current_setting('app.current_tenant_id',true) IS DISTINCT FROM NEW.tenant_id THEN RAISE EXCEPTION 'operational tenant context required' USING ERRCODE='42501'; END IF;
 IF TG_OP='UPDATE' AND ROW(NEW.id,NEW.tenant_id) IS DISTINCT FROM ROW(OLD.id,OLD.tenant_id) THEN RAISE EXCEPTION 'native issue identity is immutable'; END IF;
 IF TG_OP='INSERT' THEN transitions:=array_append(transitions,'ticket-created'); occurred:=NEW.created_at;
 ELSE occurred:=statement_timestamp(); END IF;
 IF (TG_OP='INSERT' AND NEW.priority='urgent') OR (TG_OP='UPDATE' AND ((NEW.priority='urgent' AND OLD.priority IS DISTINCT FROM NEW.priority) OR (NEW.source_status='escalated' AND OLD.source_status IS DISTINCT FROM NEW.source_status))) THEN transitions:=array_append(transitions,'ticket-escalated'); END IF;
 IF TG_OP='UPDATE' AND NEW.source_status IN('resolved','closed') AND OLD.source_status NOT IN('resolved','closed') THEN transitions:=array_append(transitions,'ticket-resolved'); END IF;
 IF TG_OP='UPDATE' THEN
  routed:=(nullif(btrim(NEW.assigned_to),'') IS NOT NULL AND NEW.assigned_to IS DISTINCT FROM OLD.assigned_to)
      OR (nullif(btrim(NEW.assigned_agent),'') IS NOT NULL AND NEW.assigned_agent IS DISTINCT FROM OLD.assigned_agent)
      OR (NEW.source_status='escalated' AND OLD.source_status IS DISTINCT FROM NEW.source_status);
  reopened:=OLD.source_status IN ('resolved','closed') AND NEW.source_status NOT IN ('resolved','closed');
 END IF;
 IF cardinality(transitions)=0 AND NOT routed AND NOT reopened AND NOT
   (TG_OP='UPDATE' AND (NEW.source_status='resolved' OR NEW.created_at IS DISTINCT FROM OLD.created_at)) THEN RETURN NEW; END IF;
 -- Lock local lifecycle while capturing, without a network call. NOWAIT contention
 -- holds this fact rather than disrupting the already authorized business write.
 BEGIN
 SELECT m.* INTO w FROM supportv8.runtime_support_workspaces m JOIN supportv8.tenants t ON t.id=m.native_tenant_id AND t.domain=m.native_domain AND t.servicev8_account_id=m.account_id
 JOIN supportv8.managed_support_registration_jobs j ON j.installation_id=m.installation_id AND j.acquisition_id=m.operation_id AND j.account_id=m.account_id AND j.registry_tenant_id=m.registry_tenant_id AND j.native_workspace_id=m.native_tenant_id
 WHERE m.native_tenant_id=NEW.tenant_id AND m.state='workspace_created' AND m.deleted_at IS NULL AND j.state='ready' AND j.desired_state='active' AND j.observed_generation=0 FOR SHARE OF m,t,j NOWAIT;
 IF FOUND THEN
  SELECT * INTO q FROM supportv8.outcome_qualifications WHERE installation_id=w.installation_id AND acquisition_id=w.operation_id AND account_id=w.account_id AND registry_tenant_id=w.registry_tenant_id AND native_workspace_id=w.native_tenant_id;
  IF NOT FOUND THEN
    SELECT * INTO q FROM supportv8.operational_qualifications WHERE installation_id=w.installation_id AND acquisition_id=w.operation_id AND account_id=w.account_id AND registry_tenant_id=w.registry_tenant_id AND native_workspace_id=w.native_tenant_id;
  END IF;
  IF FOUND THEN pin:=q.pin; ELSE reason:='qualification_absent'; END IF;
 ELSE reason:='native_binding_unavailable'; END IF;
 EXCEPTION WHEN lock_not_available THEN reason:='native_binding_busy'; pin:=NULL;
 END;
 -- Switch only on the immutable qualification. A legacy certificate keeps its
 -- original wire format. Urgency by itself never constitutes a routing action.
 IF pin->>'productVersion' IN ('1.1.0','2.1.0') THEN
  version:='v2';
  IF TG_OP='UPDATE' AND NEW.created_at IS DISTINCT FROM OLD.created_at THEN
   RAISE EXCEPTION 'qualified issue intake time is immutable';
  END IF;
  transitions:=ARRAY[]::text[];
  IF TG_OP='INSERT' THEN transitions:=array_append(transitions,'ticket-created'); END IF;
  IF routed THEN transitions:=array_append(transitions,'ticket-routed'); END IF;
  IF reopened THEN transitions:=array_append(transitions,'ticket-reopened'); END IF;
  IF TG_OP='UPDATE' AND NEW.source_status='resolved' AND OLD.source_status<>'resolved' THEN
   transitions:=array_append(transitions,'ticket-resolved');
  END IF;
  elapsed:=ceil(extract(epoch FROM occurred-NEW.created_at))::bigint;
  intake:=to_char(NEW.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
 END IF;
 captured_pin:=pin;
 FOREACH suffix IN ARRAY transitions LOOP
  pin:=captured_pin;
  reason:=CASE WHEN pin IS NOT NULL THEN NULL ELSE reason END;
  eid:=gen_random_uuid();
  IF version='v2' THEN
   action_reason:=CASE suffix WHEN 'ticket-created' THEN 'intake' WHEN 'ticket-resolved' THEN 'resolution'
    WHEN 'ticket-reopened' THEN 'reopen' ELSE CASE WHEN NEW.source_status='escalated' THEN 'escalation' ELSE 'assignment' END END;
   data:=jsonb_build_object('ticketId',NEW.id,'priority',NEW.priority,'status',NEW.source_status,
    'intakeAt',intake,'durationSeconds',elapsed,'reason',action_reason);
   IF suffix='ticket-created' THEN data:=data||jsonb_build_object('eligibleCount',(NEW.priority='urgent')::int); END IF;
   IF suffix='ticket-resolved' THEN data:=data||jsonb_build_object('resolvedWithinFourHours',(elapsed BETWEEN 0 AND 14400)::int); END IF;
   IF suffix='ticket-reopened' THEN data:=data||jsonb_build_object('invalidatesResult',1); END IF;
   -- Bind the native transition, source and qualification, without publishing assignee identities.
   data:=data||jsonb_build_object('proofOfDeliveryDigest','sha256:'||encode(sha256(convert_to(
    supportv8.operational_canonical_json(jsonb_build_array(eid,suffix,pin,occurred AT TIME ZONE 'UTC',data)),'UTF8')),'hex'));
  ELSE
  data:=jsonb_build_object('ticketId',NEW.id,'ticketRef',NEW.external_id);
  IF suffix IN('ticket-created','ticket-escalated') THEN data:=data||jsonb_build_object('priority',NEW.priority); END IF;
  IF suffix IN('ticket-created','ticket-resolved') THEN data:=data||jsonb_build_object('status',NEW.source_status); END IF;
  END IF;
  IF pin IS NOT NULL THEN data:=data||jsonb_build_object('accountId',w.account_id,'tenantId',w.registry_tenant_id,'installationId',w.installation_id,'workspaceId',w.native_tenant_id); END IF;
  -- A certificate may deliberately cover only a subset. Missing declarations hold
  -- this exact scalar fact without assigning or later changing its provenance.
  IF pin IS NOT NULL AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(q.certificate->'descriptor'->'events') e WHERE e->>'type'='com.servicev8.business.support.'||suffix||'.'||version) THEN pin:=NULL; reason:='event_unqualified'; END IF;
  envelope:=jsonb_build_object('specversion','1.0','id',eid::text,'source','urn:servicev8:app:supportv8','type','com.servicev8.business.support.'||suffix||'.'||version,'subject','ticket:'||NEW.id,'time',to_char(occurred AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'datacontenttype','application/json','data',data);
  INSERT INTO supportv8.operational_outbox(id,native_workspace_id,event,input_digest,provenance,state,last_error_code)
   VALUES(eid,NEW.tenant_id,envelope,'sha256:'||encode(sha256(convert_to(supportv8.operational_canonical_json(envelope),'UTF8')),'hex'),pin,CASE WHEN pin IS NULL THEN 'pending_authority' ELSE 'pending' END,reason);
 END LOOP;
 RETURN NEW; END $$;
