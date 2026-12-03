# 新看板 · 信息架构与接口映射

> 版本：2026-12-03
> 状态：视觉稿已确认，进入实现前对齐
> 说明：本文只列「现有能力怎么接」，不新造业务模块；标注「需新增聚合」的地方，是现有接口拿不到、但底层单据已经有了的派生数据。

---

## 1. 场景与角色

| 场景 | 默认角色 | 说明 |
|---|---|---|
| 生产现场 | 生产主管 / 生产员 | 车间现场、工序进度、质量与 SPC 摘要 |
| 销售看板 | 销售主管 / 销售员 | 客户城池、目标预测、商机漏斗、部门/个人排行 |
| 采购看板 | 采购主管 / 仓管 | 供应链在途、供应商、到货风险、价格、缺料 |
| 财务看板 | 财务主管 / 会计 | 资金河道、往来与资金占用、利润/费用分摊、发票与待办 |
| 订单流转 | 销售 / 跟单 | 订单阶段流转墙，卡单与瓶颈 |
| 公司沙盘 | 老板 / 管理员 | 五战区 + 经营结果带，钱是主线，业务保留 |

管理员可切换场景；普通角色按角色默认落到对应场景。旧看板保留，新看板独立入口。

---

## 2. 已确认的口径

1. **不做系统没有的模块**：资产负债、预算执行、经营健康分、税负率、DSO/DPO/现金周转都不做。
2. **成本是物料级**：成本核算单按物料算单位成本（材料 + 人工 + 制造费用）；看板上的「销售成本」是财务汇总口径，必须能点开看到物料明细，总成本 = 物料成本合计。
3. **SPC 摘要 + 独立 SPC 看板**：生产看板只放 Cpk、判异、失控检验项，完整控制图仍去 `/databoard/spc`，不重复实现公式。
4. **工序进度沿用工单页样式**：节点 + 连接线 + 工序卡，不另造矩阵；当前工序高亮、受阻红色、关键/质检标签保留。
5. **经营结果可下钻**：卖/买/成本/毛利/净利/年度增长都能点开明细，明细合计与头部总数对得上。
6. **不硬塞数字**：所有展示字段必须能对应到现有单据或标准派生计算；样例稿里的数字仅用于视觉，不作为口径。

---

## 3. 各场景数据源

### 3.1 生产现场

| 区块 | 数据来源 | 现状 |
|---|---|---|
| 在制工单 / 延期 / 今日产出 / 设备运行 / 合格率 | `/production-dashboard/overview`、`/production/dashboard`、`/production-dashboard/order-status-stats`、`/data-board/operation`（quality） | 已有 |
| KPI 带（计划达成、准时交付、产能利用率、人均产出、在制金额、OEE） | `/production-dashboard/overview`、`/production-dashboard/workshop-output-stats`；人均产出/在制金额为派生 | 部分需新增聚合 |
| 车间现场图 | `/production/workorders` + 工作中心/工位主档 + 工序状态 | 现有单据可支撑；需按车间/工位聚合 |
| 车间负载 | `/production-dashboard/workshop-output-stats` | 已有 |
| 异常呼叫 | `/production-dashboard/production-progress`、`/spc/analysis`、`/inventory/warning` | 已有 |
| 设备状态 | 设备模块现有接口（设备台账/状态） | 已有，需确认取数口径 |
| 工序进度（节点+连接线） | `/production/workorders/{id}/progress` 或 `work_order_operation`：operation_name、plan_quantity、reported_quantity、operation_status、assignee_name、plan_end_date、is_critical、is_qc_required | 已有字段；需按工单聚合 |
| 车间排行 | `/production-dashboard/workshop-output-stats` | 已有 |
| 质量与 SPC | `/spc/analysis`（Cpk、判异、失控项） | 已有 |
| 物料齐套 | `/inventory/warning`、`/data-board/inventory`（shortageList）、BOM/MRP | 已有；需按工单关联 |

### 3.2 销售看板

| 区块 | 数据来源 | 现状 |
|---|---|---|
| 本月签约 / 目标 / 回款率 / 商机储备 / 逾期应收 | `/data-board/sale`、`/crm/opportunity/dashboard` | 已有 |
| 目标预测（预测完成、商机覆盖、日均需） | `/data-board/sale` 的 targetAmount/targetRate/pipelineAmount + 销售目标 | 需新增派生 |
| 客户城池（重点客户、塔高、逾期） | `/data-board/sale`（topMaterials/overdueByCustomer）+ 客户档案 | 需新增按客户聚合 |
| 商机漏斗（阶段金额/数量/转化/卡住） | `/crm/opportunity/dashboard` 的 stageDist + 商机列表（nextFollowUpDate/probability/expectedCloseDate） | 已有数据；需新增聚合 |
| 部门完成 / 部门排行 | `/crm/sales-target/company|employee` + `/data-board/sale` | 已有目标数据；需按部门聚合 |
| 销售个人排行 | `/crm/sales-target/employee/page`、`/dashboard/employee-ranking` | 已有 |
| 订单全链路（八步/发货准入） | 销售订单 + 生产工单 + 质检 + 库存 + 物流 + 收付款 | 已有单据；需新增聚合 |
| 客户结构（TOP5 占比/新客/沉睡/逾期） | 客户档案：totalOrderAmount、lastContactDate、crmStatus、isBlacklist | 已有字段；需新增聚合 |
| 交付风险（卡生产/质检/入库/发货） | 同上订单链路 | 需新增聚合 |

### 3.3 采购看板

| 区块 | 数据来源 | 现状 |
|---|---|---|
| 本月采购额 / 订单数 / 待审 / 在途 / 缺料 / 供应商准时率 | `/purchase/dashboard`、`/data-board/operation`（purchase）、`/data-board/inventory` | 已有 |
| 供应链在途图 | `/purchase/orders`（deliveryDate/status）+ 供应商档案 + 采购入库 | 已有单据；需新增在途/位置聚合 |
| 供应商排行（采购额/准时率） | `/purchase/orders` + `/basedata/supplier/list` | 已有；准时率需按交期派算 |
| 到货风险 | 采购订单 deliveryDate + 库存缺料 | 已有；需新增聚合 |
| 本周到货日历 | 采购订单 deliveryDate | 已有；需按日聚合 |
| 价格趋势 | 采购订单明细历史单价（按物料/供应商） | 已有数据；需新增趋势聚合 |
| 缺料影响 | `/inventory/warning` + 工单/BOM | 已有；需按工单关联 |

### 3.4 财务看板

| 区块 | 数据来源 | 现状 |
|---|---|---|
| 营收 / 净利 / 毛利率 / 应收 / 现金 / 费用 | `/data-board/finance` | 已有 |
| 资金河道（回款→净流入→付款/费用/税金） | 收款单、付款单、费用单 | 已有；需按类别聚合 |
| 往来与资金占用（应收/应付/预收/预付/存货/净占用） | 应收（销售订单口径）、应付、预收单、预付单、库存 | 已有；需新增汇总 |
| 利润构成（毛利→费用→税金→净利） | `/data-board/finance` 的 netProfitDetail | 已有 |
| 费用分摊（已分摊/未分摊/去向） | `operation_expense` + `operation_expense_allocation`（order_type/order_no/amount/ratio） | 已有；需新增按去向聚合 |
| 成本构成（材料/人工/制造/外协） | `cost_calculation_item`：directMaterialCost/directLaborCost/manufacturingOverhead | 已有；需新增汇总 |
| 费用结构（销售/管理/财务/采购） | `/data-board/finance` 的 expenseStructure | 已有 |
| 发票与待办（销项/进项/税额差/未开票/未收票/待审批） | 销售发票、采购发票、审批待办 | 已有；需新增汇总 |
| 应收账龄 / 风险客户 | `/data-board/finance` 的 arAging、`/data-board/sale` 的 overdueByCustomer | 已有 |
| 30 天资金预测（按应收应付到期日） | 应收/应付到期日 | 已有数据；需新增派生 |
| 收款账户 | 收款单的收款账户（account/bankAccount） | 已有；需按账户聚合 |

### 3.5 订单流转

| 区块 | 数据来源 | 现状 |
|---|---|---|
| 线索→商机→报价→合同→订单→发货→回款阶段墙 | `/data-board/sale` + 商机/合同/报价/订单/发货/收款各列表 | 已有单据；需新增阶段卡片聚合 |
| 卡单 TOP / 阶段停留 | 各阶段单据时间、状态 | 已有字段；需新增停留天数派生 |

### 3.6 公司沙盘

| 区块 | 数据来源 | 现状 |
|---|---|---|
| 经营结果带（销售收入/采购金额/销售成本/毛利/净利润/年度增长） | `/data-board/sale` + `/purchase/dashboard` + `/data-board/finance` + 成本核算；同比需上年同期 | 已有本月数据；年度同比需新增聚合 |
| 五战区（销售/采购/生产/库存/财务） | 各角色看板聚合 | 复用 3.1–3.4 |
| 连线金额（回款/付款/在制/库存/费用+税金） | 收款、付款、工单、库存、费用/税金 | 已有；需新增聚合 |
| 今日异常热点 | 生产延期、逾期应收、设备故障、采购待审、缺料、长库龄 | 各模块已有；需统一事件模型 |
| 战区指标 | 销售目标达成、采购准时、生产准时、库存长库龄、财务逾期率 | 各看板已有 |
| 链路堵点（订单/资金/物料） | 订单/应收/采购在途/缺料 | 已有；需新增链路聚合 |
| 经营结果明细抽屉 | 销售订单、采购订单、成本核算明细、利润明细、上年同期 | 已有明细表；需按指标配置列与过滤 |

---

## 4. 需要新增的聚合接口（概念清单）

> 底层单据都有，只是现有接口没有按这些维度聚合。实现时可以做一个 `/api/new-board/*` 控制器，或先在前端组合现有接口，后续再下沉。

- `GET /new-board/production/operations`：工单→工序进度（工序名/计划/已报/状态/负责人/计划完成/关键/质检）。
- `GET /new-board/production/kit`：工单齐套率与缺料影响。
- `GET /new-board/sales/pipeline`：商机阶段金额/数量/转化/卡住天数。
- `GET /new-board/sales/customers`：客户城池 + TOP5 占比/新客/沉睡/逾期。
- `GET /new-board/sales/order-chain`：订单八步流转 + 发货准入检查。
- `GET /new-board/purchase/in-transit`：供应商→在途→仓库→产线 + ETA/迟到。
- `GET /new-board/purchase/arrivals`：本周到货日历。
- `GET /new-board/purchase/price-trend`：物料采购单价趋势与环比。
- `GET /new-board/finance/working-capital`：应收/应付/预收/预付/存货/净占用。
- `GET /new-board/finance/allocation`：费用分摊已分摊/未分摊/去向。
- `GET /new-board/finance/invoice-todo`：销项/进项/税额差/未开票/未收票/待审批。
- `GET /new-board/finance/cash-forecast`：按应收应付到期日的 30 天净流入。
- `GET /new-board/boss/result`：卖/买/成本/毛利/净利/年度增长（含同比与年累计）。
- `GET /new-board/boss/result/{metric}`：经营结果明细（销售/采购/成本/毛利/净利/增长）。

所有新接口必须复用 `DataScopeResolver`，与对应业务列表同一数据权限口径；金额用 BigDecimal，分页/上限明确。

---

## 5. 下钻映射

| 看板指标 | 下钻页面 |
|---|---|
| 销售收入 | `/sale/orders`（带期间/客户/产品过滤） |
| 采购金额 | `/purchase/orders`（带期间/供应商过滤） |
| 销售成本（物料级） | `/finance/cost-calculation`（按期间/物料） |
| 毛利 | `/sale/report/analysis` 或利润分析 |
| 净利润 | `/finance/report/analysis` |
| 年度增长 | `/sale/report/analysis`（同比/月度） |
| 应收逾期 | `/finance/report/ar-summary` |
| 费用分摊 | `/finance/operation-expense` |
| 发票/待办 | `/finance/receipt`、`/finance/payment`、`/sale/invoices`、`/purchase/invoices` |
| 工序进度 | `/production/workorders/{id}` |
| 工单延期 | `/production/workorders` |
| 缺料 | `/inventory/current?belowMinStock=1` |
| SPC | `/databoard/spc` |
| 订单全链路 | 销售订单详情 |

---

## 6. 实现顺序建议

1. **壳与角色**：新增 `/new-board` 路由与菜单；按角色默认场景；管理员可切换；旧看板保留。
2. **生产场景**：先接生产 overview / workshop / progress / SPC 摘要；工序进度复用 `work_order_operation`。
3. **销售场景**：销售看板接口 + 目标 + 商机 + 客户结构；订单全链路第二期。
4. **采购场景**：采购 dashboard + 在途 + 供应商 + 缺料。
5. **财务场景**：finance 接口 + 往来/资金占用 + 费用分摊 + 发票/待办 + 30 天预测。
6. **沙盘**：复用上面聚合；经营结果与明细抽屉最后接，保证总数与明细能对账。
7. **验证**：每个角色真实登录，空数据/无权限/边界金额，接口与页面回读一致。

---

## 7. 待确认

- 新看板入口名称用「新看板」还是「经营看板」；旧看板是否保留独立菜单。
- 年度同比的上年数据是否完整（历史订单是否都在系统里）。
- 销售部门/个人目标是否已配置（否则目标预测显示「未设置目标」）。
- 设备状态取数口径（设备模块台账/在线状态/故障记录）。
- 采购价格趋势是否按「采购订单明细单价」聚合即可，还是另有价格台账。
- 费用分摊的「去向」维度（销售订单/生产入库/采购入库/销售退货）是否满足老板视角。
