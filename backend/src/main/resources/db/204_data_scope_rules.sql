-- 统一数据权限：角色数据规则表 + 员工例外规则表
-- object_code = '*' 表示默认规则（作用于所有受控对象）；action = '*' 表示作用于全部动作
-- scope_type: ALL / DEPT_AND_CHILD / DEPT / SELF / SPECIFIC_DEPTS / SPECIFIC_RECORDS
-- action: VIEW / EDIT / DELETE / APPROVE / UNAPPROVE（'*' 为默认规则）

CREATE TABLE IF NOT EXISTS sys_role_data_rule (
    rule_id BIGSERIAL PRIMARY KEY,
    role_id BIGINT NOT NULL,
    object_code VARCHAR(64) NOT NULL DEFAULT '*',
    action VARCHAR(32) NOT NULL DEFAULT '*',
    scope_type VARCHAR(32) NOT NULL,
    scope_value TEXT,
    created_at TIMESTAMP DEFAULT NOW(),
    updated_at TIMESTAMP DEFAULT NOW(),
    UNIQUE (role_id, object_code, action)
);
CREATE INDEX IF NOT EXISTS idx_role_data_rule_role ON sys_role_data_rule(role_id);

CREATE TABLE IF NOT EXISTS sys_employee_data_rule (
    rule_id BIGSERIAL PRIMARY KEY,
    employee_id BIGINT NOT NULL,
    object_code VARCHAR(64) NOT NULL DEFAULT '*',
    action VARCHAR(32) NOT NULL DEFAULT '*',
    scope_type VARCHAR(32) NOT NULL,
    scope_value TEXT,
    created_at TIMESTAMP DEFAULT NOW(),
    updated_at TIMESTAMP DEFAULT NOW(),
    UNIQUE (employee_id, object_code, action)
);
CREATE INDEX IF NOT EXISTS idx_employee_data_rule_emp ON sys_employee_data_rule(employee_id);

-- 存量角色数据范围迁移为默认规则（幂等）
INSERT INTO sys_role_data_rule (role_id, object_code, action, scope_type, scope_value)
SELECT r.role_id,
       '*',
       '*',
       CASE
           WHEN COALESCE(r.data_scope, '') LIKE '%全部%' OR UPPER(COALESCE(r.data_scope, '')) LIKE '%ALL%' THEN 'ALL'
           WHEN COALESCE(r.data_scope, '') LIKE '%子部门%' THEN 'DEPT_AND_CHILD'
           WHEN COALESCE(r.data_scope, '') LIKE '%部门%' OR UPPER(COALESCE(r.data_scope, '')) LIKE '%DEPT%' THEN 'DEPT'
           ELSE 'SELF'
       END,
       NULL
FROM sys_role r
WHERE NOT EXISTS (
    SELECT 1 FROM sys_role_data_rule x
    WHERE x.role_id = r.role_id AND x.object_code = '*' AND x.action = '*'
);
