-- 206_drop_account_legacy.sql
-- Remove deprecated account (accounting subject) feature leftovers from existing databases. Idempotent.

DO $$
BEGIN
  IF to_regclass('public.sys_role_permission') IS NOT NULL THEN
    IF to_regclass('public.sys_menu') IS NOT NULL THEN
      DELETE FROM sys_role_permission
       WHERE menu_id::text IN (
         SELECT menu_id::text FROM sys_menu
          WHERE menu_code = 'account' OR route_path = '/basedata/account'
       );
    END IF;
    DELETE FROM sys_role_permission
     WHERE menu_id::text = '/basedata/account'
        OR menu_id::text = 'basedata:account'
        OR menu_id::text LIKE 'basedata:account:%';
  END IF;

  IF to_regclass('public.sys_menu') IS NOT NULL THEN
    DELETE FROM sys_menu
     WHERE menu_code = 'account' OR route_path = '/basedata/account';
  END IF;

  IF to_regclass('public.sys_config') IS NOT NULL THEN
    UPDATE sys_config
       SET config_value = regexp_replace(regexp_replace(config_value, '"account",\s*', '', 'g'), ',\s*"account"', '', 'g')
     WHERE config_key = 'sys.basedata.duplicate.scope'
       AND config_value LIKE '%"account"%';
  END IF;

  IF to_regclass('public.sys_role_data_rule') IS NOT NULL THEN
    DELETE FROM sys_role_data_rule WHERE object_code = 'account';
  END IF;

  IF to_regclass('public.sys_employee_data_rule') IS NOT NULL THEN
    DELETE FROM sys_employee_data_rule WHERE object_code = 'account';
  END IF;
END $$;

DROP TABLE IF EXISTS public.account CASCADE;
