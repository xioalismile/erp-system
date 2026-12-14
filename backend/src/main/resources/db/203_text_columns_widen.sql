-- =====================================================
-- 203 文本列长度基线修复（2026-12-12）
--
-- 病根：2026-08-19 旧 DDL 把大批列建成 VARCHAR(255)（Hibernate 默认长度），
-- 之后的建表脚本全部是 CREATE TABLE IF NOT EXISTS —— 表已存在时只检查存在性，
-- 永远不会纠正列类型，导致"设计声明 TEXT/JSONB、库里仍是 255"的设计长期不落地。
-- 典型症状：自定义字段配置 8 个左右下拉选项即报"对于可变字符类型来说，值太长了(255)"。
--
-- 本脚本做两件事（幂等，可重复执行）：
--   1) 设计基线：db/*.sql 声明为 TEXT/JSONB 但实际未落地的列，按声明纠正；
--   2) 自由输入列：备注/内容/地址/规格/附件 URL/JSON 快照等用户可自由输入的文本列统一放宽为 TEXT。
--
-- PostgreSQL 9.1+ 的 varchar -> text 为 binary coercible：不重写表、不重建索引，
-- 存量数据无损，执行秒级；重复执行零副作用。
--
-- 覆盖：主库 + 全部租户独立库 + 租户模板库（模板库是克隆源，不修则新租户继续继承旧结构）。
-- 应用启动时 SchemaUpgradeEnsurer.ensureFreeTextColumnsOn 会按同一规则逐库自愈；
-- 本脚本用于生产环境手工兜底（发布前/发布后各执行一次均可）。
-- =====================================================

-- ---------- 1. 设计基线：声明 TEXT 但实际不是 text 的列 ----------
DO $$
DECLARE
    t record;
BEGIN
    FOR t IN
        SELECT * FROM (VALUES
            ('acquisition_task',        'error_message'),
            ('acquisition_task',        'keywords'),
            ('acquisition_task',        'login_cookie'),
            ('acquisition_result',      'business_scope'),
            ('acquisition_result',      'ai_raw_result'),
            ('sys_config',              'config_value'),
            ('crm_complaint',           'complaint_content'),
            ('crm_follow_up',           'content'),
            ('crm_survey',              'criticism_content'),
            ('crm_survey',              'improvement_plan'),
            ('crm_survey',              'praise_content'),
            ('customer',                'customer_demand'),
            ('customer',                'customer_preference'),
            ('customer',                'family_background'),
            ('customer_segment',        'rule_json'),
            ('purchase_contract',       'attachment_urls'),
            ('sale_contract',           'attachment_urls'),
            ('sys_custom_field',        'field_options'),
            ('sys_custom_field',        'formula_deps'),
            ('sys_custom_field',        'formula_expr'),
            ('sys_custom_field_value',  'field_value'),
            ('sys_i18n',                'text'),
            ('sys_notification',        'content'),
            ('sys_operate_log',         'operate_content'),
            ('sys_operate_log',         'request_params'),
            ('sys_operate_log_detail',  'new_value'),
            ('sys_operate_log_detail',  'old_value'),
            ('sys_role_permission',     'field_permissions'),
            ('ai_audit_log',            'after_data'),
            ('ai_audit_log',            'before_data'),
            ('ai_audit_log',            'input_prompt'),
            ('ai_audit_log',            'llm_raw_params'),
            ('crm_quote',               'quote_content'),
            ('data_version_record',     'before_snapshot'),
            ('data_version_record',     'after_snapshot'),
            ('sys_tenant_license',      'license_content')
        ) AS v(table_name, column_name)
    LOOP
        IF EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = current_schema()
              AND table_name = t.table_name
              AND column_name = t.column_name
              AND data_type <> 'text'
        ) THEN
            EXECUTE format('ALTER TABLE %I ALTER COLUMN %I TYPE TEXT',
                           t.table_name, t.column_name);
        END IF;
    END LOOP;
END $$;

-- ---------- 2. 设计基线：customer.ext_data 应为 JSONB（其余 62 张表已是） ----------
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = current_schema()
          AND table_name = 'customer'
          AND column_name = 'ext_data'
          AND data_type <> 'jsonb'
    ) THEN
        -- 空串不能直接转 jsonb：统一 NULL 化；存量非法 JSON 会让本语句报错并回滚，
        -- 说明该库存在脏数据，需要先人工确认（本地/主库已核对为合法 JSON）。
        ALTER TABLE customer
            ALTER COLUMN ext_data TYPE JSONB
            USING NULLIF(ext_data, '')::jsonb;
    END IF;
END $$;

-- ---------- 3. 自由输入列统一放宽为 TEXT ----------
-- 只处理"值由人自由填写"的列：备注/说明/内容/原因/地址/规格/附件 URL/JSON 快照等。
-- 状态、编码、单号、类型、名称、系统键等短标识列不在此列（保留短长度用于约束数据质量）。
DO $$
DECLARE
    r record;
    changed int := 0;
BEGIN
    FOR r IN
        SELECT table_name, column_name
        FROM information_schema.columns
        WHERE table_schema = current_schema()
          AND data_type IN ('character varying', 'character')
          AND table_name NOT LIKE 'bak\_%'
          AND column_name <> 'ip_address'
          AND column_name ~* '(^|_)(remark|remarks|note|notes|description|content|reason|address|attachment_url|attachment_urls|spec|specification|spec_property|demand|preference|background|requirement|requirements|keywords|login_cookie|error_message|request_params|new_value|old_value|operate_content|field_options|field_value|formula_expr|formula_deps|ext_data|rule_json|complaint_content|praise_content|criticism_content|improvement_plan|quote_content|comment|comments|terms|condition|conditions|filter|rule|script|html|body|message|detail|source_detail|delivery_address|receive_address|customer_demand|customer_preference|family_background)$'
    LOOP
        EXECUTE format('ALTER TABLE %I ALTER COLUMN %I TYPE TEXT',
                       r.table_name, r.column_name);
        changed := changed + 1;
    END LOOP;
    RAISE NOTICE '203: 自由输入列放宽为 TEXT，本库共 % 列', changed;
END $$;

-- 核对：执行后本库不应再有上述语义列是 character varying
SELECT table_name, column_name, data_type || coalesce('(' || character_maximum_length || ')', '') AS actual
FROM information_schema.columns
WHERE table_schema = current_schema()
  AND data_type IN ('character varying', 'character')
  AND table_name NOT LIKE 'bak\_%'
  AND column_name <> 'ip_address'
  AND column_name ~* '(^|_)(remark|remarks|note|notes|description|content|reason|address|attachment_url|attachment_urls|spec|specification|spec_property|demand|preference|background|requirement|requirements|keywords|login_cookie|error_message|request_params|new_value|old_value|operate_content|field_options|field_value|formula_expr|formula_deps|ext_data|rule_json|complaint_content|praise_content|criticism_content|improvement_plan|quote_content|comment|comments|terms|condition|conditions|filter|rule|script|html|body|message|detail|source_detail|delivery_address|receive_address|customer_demand|customer_preference|family_background)$'
ORDER BY 1, 2;
