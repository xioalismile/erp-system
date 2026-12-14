-- 105_i18n_widen_text.sql
-- sys_i18n.text 英文长文案（工具提示、审批说明）超过 VARCHAR(500)，扩到 4000。
-- 幂等；老库执行本脚本，新库直接用 62_i18n.sql 的新列宽。
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.tables
               WHERE table_schema = 'public' AND table_name = 'sys_i18n') THEN
        ALTER TABLE sys_i18n ALTER COLUMN text TYPE VARCHAR(4000);
    END IF;
END $$;
