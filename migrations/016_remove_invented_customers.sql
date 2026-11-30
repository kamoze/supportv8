-- Removes the fictional customers SupportV8 used to create by itself.
--
-- Two sources, both removed from the application in the same change:
--   1. Seven fixed records written to a workspace the first time its empty
--      customer list was read (fixed ids cust_apex_01 .. cust_sol_07).
--   2. Records created by the customer "sync" buttons from a fixed list while
--      being reported as synced from Stripe, Zendesk, Intercom, OrderV8 or
--      Shopify.
--
-- A row is deleted only when it still carries BOTH the fictional email and the
-- fictional external reference of the same record, or one of the seven fixed
-- ids. A customer someone created by hand with one of these emails has no such
-- reference and is kept. Nothing references supportv8.customers, so no other
-- table changes. Safe to run more than once.
--
-- Run as the migration owner (row security on this table is forced for
-- ordinary roles, and this must cover every workspace).

BEGIN;

DELETE FROM supportv8.customers
 WHERE id IN ('cust_apex_01', 'cust_vance_02', 'cust_north_03', 'cust_hyp_04', 'cust_zen_05', 'cust_emr_06', 'cust_sol_07');

DELETE FROM supportv8.customers c
 USING (VALUES
   ('elena.rostova@apexlogistics.com', 'cus_stripe_apex_01'),
   ('m.vance@vancebio.io',             'zd_usr_992144'),
   ('s.jenkins@northstar.co.uk',       'ov8_store_4402'),
   ('dchen@hyperioncloud.net',         'ic_lead_77192'),
   ('amara@zenithpay.africa',          'cus_stripe_zen_05'),
   ('liam@emeraldelectric.ie',         'loc_ref_6610'),
   ('sofia@solariadynamics.es',        'zd_usr_88301'),
   ('arthur@pendeltoncap.com',         'cus_stripe_pnd_8821'),
   ('rachel.zhang@quantumdx.com',      'cus_stripe_qdx_3391'),
   ('tariq@alnoorlogistics.ae',        'zd_usr_99812'),
   ('klara@nordicauto.se',             'zd_usr_77209'),
   ('c.beaumont@beaumontwatch.fr',     'ic_usr_33091'),
   ('mateo@milanocould.it',            'ic_usr_44120'),
   ('nico@alpinegear.at',              'ov8_cust_88019'),
   ('jackson@reedoverland.com',        'shpf_cust_99238')
 ) AS invented(email, external_ref)
 WHERE LOWER(c.email) = invented.email
   AND c.external_customer_ref = invented.external_ref;

COMMIT;
