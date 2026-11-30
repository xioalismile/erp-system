# L1 通用能力标准 · A/B 组

> A 组 18 份（单据核心）+ B 组 10 份（列表与查询），按 `09-组件文档规范.md` v2（12 节）编写。
> 状态：**初版，待用户逐份审批**。审批通过后作为权威标准；改代码命中“代码入口”，同一 commit 必须改对应文档。
> 最后核对 commit：65a560d

| 编号 | 标准 | 代码入口 | 状态 |
|---|---|---|---|
| A01 | [单据状态机](A01-单据状态机.md) | `common/bill/AbstractBillService` | 初版 |
| A02 | [单据动作条](A02-单据动作条.md) | `BillActions.vue` / `useBillActions.js` | 初版 |
| A03 | [行级动作](A03-行级动作.md) | `BillRowActions.vue` | 初版 |
| A04 | [页头动作](A04-页头动作.md) | `BillHeaderActions.vue` | 初版 |
| A05 | [批量操作](A05-批量操作.md) | `BillBatchBar.vue` / `useBillBatch.js` | 初版 |
| A06 | [审批引擎](A06-审批引擎.md) | `approval/*` / `ApprovalGateHelper` | 初版 |
| A07 | [审批流程配置](A07-审批流程配置.md) | `ApprovalFlowList.vue` / `ApprovalFlowService` | 初版 |
| A08 | [单据复制](A08-单据复制.md) | `useCopyBill.js` | 初版 |
| A09 | [来源/去向](A09-来源去向.md) | `BillLinkRegistry` / `BillLinkPanel.vue` | 初版 |
| A10 | [下推](A10-下推.md) | `PushDownButton.vue` / `PushGuard` | 初版 |
| A11 | [级联删除](A11-级联删除.md) | `BillCascadeDeleteService` | 初版 |
| A12 | [单据影响/库存对冲](A12-单据影响与库存对冲.md) | `BillImpactHandler` | 初版 |
| A13 | [下游校验](A13-下游校验.md) | `DownstreamBillValidator` | 初版 |
| A14 | [自动编号](A14-自动编号.md) | `useAutoDocCode.js` / `serialno` | 初版 |
| A15 | [币种/汇率](A15-币种与汇率.md) | `BillCurrencyDefaultAspect` | 初版 |
| A16 | [多单位换算](A16-多单位换算.md) | `useUnitConvert.js` / `BillItemUnitFields` | 初版 |
| A17 | [明细行库存](A17-明细行库存.md) | `useBillLineStock.js` | 初版 |
| A18 | [行级 BOM](A18-行级BOM.md) | `useLineBom.js` / `bomAutoFill.js` | 初版 |

## B 组（列表与查询）

| 编号 | 标准 | 代码入口 | 状态 |
|---|---|---|---|
| B01 | [标准列表页](B01-标准列表页.md) | `BillListPage.vue` | 初版 |
| B02 | [基础资料列表](B02-基础资料列表.md) | `CrudTable.vue` | 初版 |
| B03 | [声明式搜索栏](B03-声明式搜索栏.md) | `BillSearchBar.vue` | 初版 |
| B04 | [筛选条件自定义](B04-筛选条件自定义.md) | `FilterSettingPanel.vue` / `useFilterSetting.js` | 初版 |
| B05 | [统计卡片](B05-统计卡片.md) | `StatCards.vue` | 初版 |
| B06 | [列设置](B06-列设置.md) | `ColumnSettingDrawer.vue` / `useColumnSetting.js` | 初版 |
| B07 | [表格排序](B07-表格排序.md) | `useTableSort.js` | 初版 |
| B08 | [汇总/明细双视图](B08-汇总明细双视图.md) | `billDetailView.js` / `useBillDetailView.js` | 初版 |
| B09 | [明细报表页](B09-明细报表页.md) | `BillDetailReportPage.vue` / `report/detail` | 初版 |
| B10 | [导出列选择](B10-导出列选择.md) | `ExportColumnDialog.vue` | 初版 |

## 审阅顺序建议

1. A01 状态机（所有单据的地基）；
2. A02–A05 动作/批量；
3. A06–A07 审批；
4. A08–A10 复制/关系/下推；
5. A11–A13 删除/影响/下游；
6. A14–A18 编号/币种/单位/库存/BOM；
7. B01–B10 列表/搜索/卡片/列设置/双视图/报表/导出。

## 维护

- 每份标准末尾有变更记录；
- 改代码后：同一 commit 改文档，版本 +1；
- 代码与标准冲突：按缺陷处理；要改标准，先改文档。
