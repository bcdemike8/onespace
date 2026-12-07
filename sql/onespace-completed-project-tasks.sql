-- Open tasks left behind on Completed and Archived projects (READ-ONLY)
-- =====================================================================
-- Marking a project Completed or Archived does not close its tasks. Anything
-- nobody ticked off stays open, on purpose: reopen the project and its tasks
-- are all still there. No view treats them as due or overdue while the
-- project is closed (My Work, the Slack digest, /onespace today, the
-- timesheet and the weekly report all skip Completed and Archived projects).
--
-- This file changes nothing. Run it in the Supabase SQL Editor to see what is
-- sitting on closed projects.

-- 1. Totals: how many, and how many are past due.
select
  count(*)                                                    as open_tasks,
  count(*) filter (where t."dueDate" < now())                 as overdue,
  count(*) filter (where t."dueDate" >= now())                as due_later,
  count(*) filter (where t."dueDate" is null)                 as no_due_date,
  count(*) filter (where t."assigneeId" is null)              as unassigned,
  count(distinct t."projectId")                               as projects
from onespace."Task" t
join onespace."Project" p on p.id = t."projectId"
where p.status in ('COMPLETED', 'ARCHIVED')
  and t.status <> 'DONE';

-- 2. By person: whose My Work these are cluttering.
select
  coalesce(u.name, '(unassigned)')                            as assignee,
  count(*)                                                    as open_tasks,
  count(*) filter (where t."dueDate" < now())                 as overdue
from onespace."Task" t
join onespace."Project" p on p.id = t."projectId"
left join onespace."User" u on u.id = t."assigneeId"
where p.status in ('COMPLETED', 'ARCHIVED')
  and t.status <> 'DONE'
group by u.name
order by overdue desc, open_tasks desc;

-- 3. By project.
select
  coalesce(c.name, '(no client)')                             as client,
  p.name                                                      as project,
  p.status                                                    as project_status,
  count(*)                                                    as open_tasks,
  count(*) filter (where t."dueDate" < now())                 as overdue,
  min(t."dueDate")::date                                      as oldest_due
from onespace."Task" t
join onespace."Project" p on p.id = t."projectId"
left join onespace."Client" c on c.id = p."clientId"
where p.status in ('COMPLETED', 'ARCHIVED')
  and t.status <> 'DONE'
group by c.name, p.name, p.status
order by overdue desc, open_tasks desc;

-- 4. Every task, oldest due first. Export this from the results pane to go
--    through it line by line.
select
  coalesce(c.name, '(no client)')                             as client,
  p.name                                                      as project,
  p.status                                                    as project_status,
  t.name                                                      as task,
  t.status                                                    as task_status,
  coalesce(u.name, '(unassigned)')                            as assignee,
  t."dueDate"::date                                           as due,
  case when t."dueDate" < now()
       then (now()::date - t."dueDate"::date) end             as days_overdue,
  (t."parentId" is not null)                                  as is_subtask
from onespace."Task" t
join onespace."Project" p on p.id = t."projectId"
left join onespace."Client" c on c.id = p."clientId"
left join onespace."User" u on u.id = t."assigneeId"
where p.status in ('COMPLETED', 'ARCHIVED')
  and t.status <> 'DONE'
order by t."dueDate" nulls last, c.name, p.name;
