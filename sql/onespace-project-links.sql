-- Projects with no account or no deal, since OneSpace launched
-- ============================================================
-- Read-only. Changes nothing, safe to run any time.
--
-- For the Salesforce migration audit: every project created since launch that
-- is not linked to a deal, why, and the account and deal it most likely
-- belongs to. A row with a single matching deal is a clean backfill. The rest
-- need someone who knows the work to decide.
--
-- WHY THERE ARE SO MANY
--
--   1. Until December 3 there was no way to link a project to a deal. The
--      only link is Deal.projectId, and nothing in the app, the Salesforce
--      importer or any script ever wrote it. So every project created before
--      then has no deal, however carefully it was set up.
--   2. Account was always optional. The New project form had "No client" at
--      the top of the list, so a project could be saved with no account.
--   3. Name matching only. The Salesforce import treats a hand-typed client
--      as that account only when the names match exactly (ignoring case).
--      "Acme" and "Acme, Inc." stay two clients. A project filed under the
--      hand-typed one looks like it has an account, but that account has no
--      Salesforce id and no deals.
--
-- LAUNCH DATE
--
-- Worked out as the day after the last day with 10 or more projects created
-- in one day (the Asana and Everhour bulk imports). To set it yourself,
-- replace `null` on the marked line with a date, e.g. date '2026-09-15'.
--
-- COLUMNS
--
--   problem           no account / hand-typed client, not the SF account /
--                     on the SF account, no deal
--   likely_account    the Salesforce account it should be on: its own client
--                     if that came from Salesforce; else the SF account whose
--                     name matches the client's (ignoring punctuation and
--                     Inc/LLC/Corp); else the SF account matching the start of
--                     the project name ("Acme | Amplify Starter" -> Acme)
--   likely_deal       the best unlinked deal on that account, its parent or
--                     its child accounts: won deals before open ones, then
--                     the close date nearest the project's start. Lost deals
--                     and deals already linked to a project are left out.
--   candidates        how many deals were in the running for likely_deal
--   next_step         what to do with the row

with
settings as (
  select coalesce(
    null::date,   -- <- launch date override goes here
    (select b.day + 1
       from (select "createdAt"::date as day
               from onespace."Project"
              group by 1
             having count(*) >= 10) b
      order by b.day desc
      limit 1),
    date '2026-09-07'
  ) as launch
),

-- Every client, with its name boiled down for matching.
clients as (
  select c.id, c.name, c."sfdcId", c."parentId", c."archivedAt",
         nullif(regexp_replace(
           regexp_replace(lower(c.name),
             '\m(inc|llc|ltd|corp|corporation|co|company|the)\M', '', 'g'),
           '[^a-z0-9]', '', 'g'), '') as key
  from onespace."Client" c
),
sf as (
  select * from clients where "sfdcId" is not null
),

-- Projects since launch that no deal points at.
unlinked as (
  select p.id, p.name, p."createdAt", p."startDate", p.status,
         p."billingType", p."clientId", u.name as owner_name,
         pt.name as partner_name,
         -- "Acme | Amplify Starter" -> "acme"
         nullif(regexp_replace(
           regexp_replace(
             lower(trim(regexp_replace(p.name, '(\s*(\||:)|\s+(-|–|—))\s.*$', ''))),
             '\m(inc|llc|ltd|corp|corporation|co|company|the)\M', '', 'g'),
           '[^a-z0-9]', '', 'g'), '') as name_key
  from onespace."Project" p
  cross join settings s
  left join onespace."User" u on u.id = p."ownerId"
  left join onespace."Partner" pt on pt.id = p."partnerId"
  where p."createdAt" >= s.launch
    and not exists (select 1 from onespace."Deal" d where d."projectId" = p.id)
),

-- Which Salesforce account each one most likely belongs to.
targeted as (
  select x.*,
         case
           when c.id is null then '1. No account'
           when c."sfdcId" is null then '2. Hand-typed client, not the SF account'
           else '3. On the SF account, no deal'
         end as problem,
         c.name as current_client,
         coalesce(
           case when c."sfdcId" is not null then c.id end,
           (select s.id from sf s where s.key = c.key
             order by s."archivedAt" nulls first limit 1),
           (select s.id from sf s where s.key = x.name_key
             order by s."archivedAt" nulls first limit 1)
         ) as target_id
  from unlinked x
  left join clients c on c.id = x."clientId"
)

select
  t.problem,
  t.name                                   as project,
  t."createdAt"::date                      as created,
  t.owner_name                             as owner,
  t.status,
  t."billingType"                          as billing,
  t.partner_name                           as partner,
  coalesce(t.current_client, '-')          as current_client,
  coalesce(a.name, '-')                    as likely_account,
  coalesce(best.name || ' (' || best.stage || ', closed ' ||
           coalesce(best."closeDate"::date::text, '?') ||
           coalesce(', $' || to_char(best.amount, 'FM999,999,990'), '') || ')',
           '-')                            as likely_deal,
  coalesce(cand.n, 0)                      as candidates,
  case
    when t.target_id is null and t."billingType" = 'NON_BILLABLE'
      then 'Internal work? No account needed - leave it'
    when t.target_id is null
      then 'No Salesforce account found by name - find it in the CRM, or it is missing from the export'
    when coalesce(cand.n, 0) = 0
      then 'No unlinked deal on this account - check the partner''s account, a deal that closed after the export, or one never entered'
    when cand.n = 1 and t.problem like '3.%'
      then 'Clean backfill: link this deal'
    when cand.n = 1
      then 'Move to the SF account, then link this deal'
    else 'Several deals - pick which one'
  end                                      as next_step,
  t.id                                     as project_id,
  t.target_id                              as account_id,
  best.id                                  as deal_id
from targeted t
left join clients a on a.id = t.target_id
left join lateral (
  select count(*) as n
  from onespace."Deal" d
  where d."projectId" is null
    and d.stage <> 'CLOSED_LOST'
    and d."clientId" in (
      select t.target_id
      union select a."parentId" where a."parentId" is not null
      union select k.id from onespace."Client" k where k."parentId" = t.target_id
    )
) cand on true
left join lateral (
  select d.id, d.name, d.stage, d."closeDate", d.amount
  from onespace."Deal" d
  where d."projectId" is null
    and d.stage <> 'CLOSED_LOST'
    and d."clientId" in (
      select t.target_id
      union select a."parentId" where a."parentId" is not null
      union select k.id from onespace."Client" k where k."parentId" = t.target_id
    )
  order by d."isWon" desc,
           abs(extract(epoch from
             coalesce(d."closeDate", d."createdAt")
             - coalesce(t."startDate", t."createdAt"))) asc
  limit 1
) best on true
order by t.problem, next_step, t."createdAt";

