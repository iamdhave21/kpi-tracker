-- rca_records (Root Cause Analysis) had RLS enabled with no policies, so
-- every read and write from the portal would silently return nothing.
-- Same recurring pattern as resources, directory_links, announcements, etc.
-- Visibility scoping for Team Leads is done in the query (components/RcaForm.tsx).

alter table rca_records enable row level security;

drop policy if exists "Allow read" on rca_records;
create policy "Allow read" on rca_records for select using (true);

drop policy if exists "Allow insert" on rca_records;
create policy "Allow insert" on rca_records for insert with check (true);

drop policy if exists "Allow update" on rca_records;
create policy "Allow update" on rca_records for update using (true) with check (true);

drop policy if exists "Allow delete" on rca_records;
create policy "Allow delete" on rca_records for delete using (true);
