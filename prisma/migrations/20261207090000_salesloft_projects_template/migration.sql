-- Link the three Salesloft projects brought over from Asana to the
-- "Salesloft — Do-It-For-You Onboarding" template.
--
-- 20261006150000_salesloft_projects created them without a template, so the
-- meeting log offered them the Outreach Engage and Amplify milestone calls.
-- With the link they get the Salesloft list, as a project made from the
-- template does.
--
-- Only the template link changes: no task, section or hour is touched, and a
-- project that already has a template keeps it. Safe to re-run; does nothing
-- if the template or the projects aren't there.

UPDATE onespace."Project" p
   SET "templateId" = t.id,
       "updatedAt"  = now()
  FROM onespace."ProjectTemplate" t
 WHERE t.name = 'Salesloft — Do-It-For-You Onboarding'
   AND p."templateId" IS NULL
   AND p.name IN (
     'D2L "Do It For You" Salesloft Implementation',
     'Great Minds | "DIFY" Salesloft Implementation',
     'Great Minds Training Hours'
   );
