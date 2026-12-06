-- Prospects that have already won a deal
-- ======================================
-- From now on OneSpace turns a Prospect into a Current Customer the moment one
-- of its deals is marked Closed Won. This catches up the accounts that won
-- before that rule existed (StarTree AI was the one that showed it): they say
-- Prospect, so they drop out of the Accounts page's "Ours" tab and get
-- searched for, not found, and created again.
--
-- What each one becomes:
--   Current Customer  - won a deal in the last 18 months, or has an active or
--                       on-hold project
--   Previous Customer - every won deal is older than that and no live project
--
-- Paste into the Supabase SQL Editor. Run STEP 1 on its own first and read
-- the list; STEP 2 changes the accounts. Safe to re-run: once changed, an
-- account is no longer a Prospect and is left alone.

-- ---------------------------------------------------------------------------
-- STEP 1 - PREVIEW. Read-only. One row per account that would change.
-- ---------------------------------------------------------------------------
with won as (
  select d."clientId",
         count(*)          as won_deals,
         max(d."closeDate") as last_won
  from onespace."Deal" d
  where d."isWon"
  group by d."clientId"
),
live as (
  select p."clientId", count(*) as live_projects
  from onespace."Project" p
  where p.status in ('ACTIVE', 'ON_HOLD') and p."clientId" is not null
  group by p."clientId"
)
select c.name,
       won.won_deals,
       won.last_won::date,
       coalesce(live.live_projects, 0) as live_projects,
       case
         when won.last_won >= now() - interval '18 months'
           or coalesce(live.live_projects, 0) > 0
         then 'CURRENT_CUSTOMER'
         else 'PREVIOUS_CUSTOMER'
       end as becomes
from onespace."Client" c
join won on won."clientId" = c.id
left join live on live."clientId" = c.id
where c."accountType" = 'PROSPECT'
order by becomes, won.last_won desc nulls last, c.name;


-- ---------------------------------------------------------------------------
-- STEP 2 - CHANGE. Backs up what it touches, changes it, prints the result.
-- ---------------------------------------------------------------------------
begin;

create table if not exists onespace."_backup_prospects_won" as
  select id, name, "accountType", now() as backed_up_at
  from onespace."Client" where false;

insert into onespace."_backup_prospects_won" (id, name, "accountType", backed_up_at)
select c.id, c.name, c."accountType", now()
from onespace."Client" c
where c."accountType" = 'PROSPECT'
  and exists (select 1 from onespace."Deal" d where d."clientId" = c.id and d."isWon");

update onespace."Client" c
set "accountType" = case
      when exists (
             select 1 from onespace."Deal" d
             where d."clientId" = c.id and d."isWon"
               and d."closeDate" >= now() - interval '18 months')
        or exists (
             select 1 from onespace."Project" p
             where p."clientId" = c.id and p.status in ('ACTIVE', 'ON_HOLD'))
      then 'CURRENT_CUSTOMER'::onespace."AccountType"
      else 'PREVIOUS_CUSTOMER'::onespace."AccountType"
    end
where c."accountType" = 'PROSPECT'
  and exists (select 1 from onespace."Deal" d where d."clientId" = c.id and d."isWon");

select c."accountType", count(*) as accounts
from onespace."Client" c
join onespace."_backup_prospects_won" b on b.id = c.id
group by c."accountType";

commit;


-- ---------------------------------------------------------------------------
-- UNDO - puts every account this script changed back to Prospect.
-- ---------------------------------------------------------------------------
-- update onespace."Client" c
-- set "accountType" = b."accountType"
-- from onespace."_backup_prospects_won" b
-- where b.id = c.id;
