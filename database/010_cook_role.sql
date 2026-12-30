-- Separates "cook" (start and finish dishes) from "supervise" (watch the kitchen, mark urgent, bring back).
-- Cooks are kitchen staff. Managers supervise. Waiters and cashiers can see ready orders and serve them.
update roles set permissions = permissions || '{"cook":"E"}'::jsonb where key='kitchen' and not is_custom;
update roles set permissions = permissions || '{"cook":"F"}'::jsonb where key='head_office' and not is_custom;
update roles set permissions = permissions || '{"cook":"V"}'::jsonb where key='auditor' and not is_custom;
update roles set permissions = permissions || '{"kds":"V"}'::jsonb where key in ('cashier','captain') and not is_custom and coalesce(permissions->>'kds','')='';
-- Existing custom roles that could change the kitchen screen keep working as cooks.
update roles set permissions = permissions || '{"cook":"E"}'::jsonb where is_custom and permissions->>'kds' in ('E','A','F') and coalesce(permissions->>'cook','')='';
-- Kitchen sections are no longer limited to four fixed names.
alter table menu_items drop constraint if exists menu_items_station_check;
