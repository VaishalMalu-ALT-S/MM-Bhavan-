-- Branch managers can work the kitchen screen (take, start, ready, call, recall), not only watch it.
update roles set permissions = jsonb_set(permissions, '{kds}', '"E"') where key = 'branch_manager' and not is_custom and permissions->>'kds' = 'V';
