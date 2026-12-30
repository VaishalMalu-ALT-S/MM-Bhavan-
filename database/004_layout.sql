-- Floor layout editor: tables keep a position once a manager has placed them.
alter table dining_tables add column if not exists placed boolean not null default false;
alter table floor_areas add column if not exists height int not null default 380 check (height between 240 and 1600);
