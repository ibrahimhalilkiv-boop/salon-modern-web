CREATE UNIQUE INDEX services_active_name_key ON public.services (name) WHERE active;
ALTER TABLE public.services DROP CONSTRAINT services_name_key;
