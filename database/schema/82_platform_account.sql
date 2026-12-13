-- ============================================================================
-- 82 独立平台账号表（2026-12-11）
--
-- 背景：平台身份原先借用平台库的 sys_user。121 的平台库就是日晖业务库，
-- 导致农标用户的平台记录出现在日晖用户表里，且平台/租户 user_id 强行对齐时会撞号。
--
-- 本脚本在平台库执行（121 = erp_db；独立平台库环境 = erp_platform）。
--  1) 新建 sys_platform_account：平台登录身份独立存放，用户名允许跨公司重名；
--  2) 从 sys_user 复制全部平台身份，保留原 user_id 作为 account_id（旧 token 不失效）；
--  3) 成员关系补 tenant_user_id（指向租户库真实用户）；
--  4) 同一公司内一个租户用户只能有一条成员关系。
--
-- 注意：不删除 sys_user 中任何历史行。121 的 28–36 历史行还有日晖员工/角色引用，
-- 是否清理必须逐账号核对后再处理，不能在本脚本里一刀切。
-- ============================================================================

CREATE TABLE IF NOT EXISTS sys_platform_account (
    account_id BIGSERIAL PRIMARY KEY,
    user_code VARCHAR(50) UNIQUE,
    username VARCHAR(100) NOT NULL,
    password VARCHAR(200),
    real_name VARCHAR(100),
    email VARCHAR(200),
    mobile_phone VARCHAR(20),
    is_admin SMALLINT NOT NULL DEFAULT 0,
    is_enabled SMALLINT NOT NULL DEFAULT 1,
    status VARCHAR(20) NOT NULL DEFAULT '启用',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP
);

INSERT INTO sys_platform_account
    (account_id, user_code, username, password, real_name, email, mobile_phone,
     is_admin, is_enabled, status, created_at, updated_at)
SELECT user_id, user_code, username, password, real_name, email, mobile_phone,
       COALESCE(is_admin, 0), COALESCE(is_enabled, 1), COALESCE(status, '启用'),
       COALESCE(created_at, CURRENT_TIMESTAMP), updated_at
FROM sys_user
ON CONFLICT (account_id) DO NOTHING;

SELECT setval(pg_get_serial_sequence('sys_platform_account', 'account_id'),
              (SELECT COALESCE(MAX(account_id), 1) FROM sys_platform_account));

CREATE INDEX IF NOT EXISTS idx_sys_platform_account_username
    ON sys_platform_account (LOWER(username));

ALTER TABLE sys_user_tenant
    ADD COLUMN IF NOT EXISTS tenant_user_id BIGINT;

-- 历史成员关系按旧口径回填：旧版平台 user_id 与租户 user_id 对齐
UPDATE sys_user_tenant
SET tenant_user_id = user_id
WHERE tenant_user_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uk_sys_user_tenant_tuser
    ON sys_user_tenant (tenant_id, tenant_user_id)
    WHERE tenant_user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_sys_user_tenant_tuser
    ON sys_user_tenant (tenant_user_id);

COMMENT ON TABLE sys_platform_account IS '平台登录身份（独立于任何租户 sys_user；用户名允许跨公司重名）';
COMMENT ON COLUMN sys_user_tenant.tenant_user_id IS '租户库 sys_user.user_id（业务外键用它；平台账号 ID 不再与租户库对齐）';
