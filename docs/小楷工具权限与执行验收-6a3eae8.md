# 小楷工具权限与执行验收

基于 6a3eae8 工作树及本地变更。结论为离线回归通过，真实 ERP 联调未验收。本轮没有部署、访问业务库或产生真实单据。

## 结果

后端定向编译通过，8 个测试类共 56 项通过，失败 0 项。前端 13 项通过，失败 0 项。严格对账相对已审核基线差异 0 项。对账只检查登记变化，不能证明所有功能可用。

| 验收场景 | 判定条件和观察结果 | 证据 |
|---|---|---|
| 通用工具推荐 | 加载 88 个对象，管理员、销售、只读角色逐项对比可见性与调用权限。只读账号无通用写工具。关闭写开关后重新推荐立即生效 | registeredCatalogMatchesExecutionRulesAcrossRolesAndSwitchChanges |
| 开关读取 | 同一轮通用工具推荐只读取一次写总开关和一次通用开关。确认时重新读取 | 同上及 receiptWorkflowRechecksVisibilityAndPermissionsThenReportsOnlyActualSuccess |
| 生产入库 | 模拟单据 41 和 42。撤权、关闭批量、取消均不调用服务。只关闭批量时仍列出单张提交。模拟 42 质检拒绝，返回成功 1 张、失败 1 张，重复确认不重做 | receiptWorkflowRechecksVisibilityAndPermissionsThenReportsOnlyActualSuccess |
| 动作匹配 | 在用 45 类单据 377 个动作全部找到对应方法和参数类型。代理禁止执行实际业务 | everyRegisteredBillActionResolvesToItsServiceSignature |
| 引用拒绝 | 模拟组装单下游已引用，保留拒绝信息。撤销权限后不再调用删除服务 | assemblyDeletePropagatesBusinessRefusalAndRechecksRevocation |

## 复验入口和边界

后端用例位于 backend/src/test/java/com/erp/ai/agent/XkCapabilityTest.java。以本地已有后端包和离线依赖编译本轮源码，使用 JUnit 运行。工具注册、权限解析、确认缓存及单张和批量调度使用实际实现。身份、配置、数据范围查询和业务服务按用例模拟。本轮未做全量打包或 Spring 启动验收。

在 frontend 目录运行以下命令复验前端及登记变化。

~~~sh
node --test tests/xiaokai-audit.test.mjs tests/xiaokai-command.test.mjs tests/xiaokai-bill.test.mjs
node scripts/check-xiaokai.cjs --strict
~~~

仍需在独立测试租户用虚构记录验证真实登录、权限刷新、跨部门和租户隔离、审批流、质检、库存流水、删除事务与审计读回。当前工具目录没有配置隔离 ERP 实例。未执行的项目不得按通过处理。

[查看完整待核清单](功能体检-小楷对账.html)
