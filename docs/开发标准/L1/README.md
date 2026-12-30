# L1 通用能力标准 · A/B/C 组

> **当前状态：A01 单据状态机–A11 级联删除 已核实（路线矩阵待补），其余 33 份为草案**（代码已读，运行核实未完成）。按 [00-标准验收规范](../00-标准验收规范.md) 核实通过并经用户批准后，才能升为“权威”。
>
> A 组 19 份（单据核心）+ B 组 10 份（列表与查询）+ C 组 15 份（编辑与表单），按 `09-组件文档规范.md` v2.1（13 节）编写。
> 状态：**草案 / 已批准**（见下表）；按 [00-标准验收规范](../00-标准验收规范.md) 逐份核实、审批；覆盖检查通过后升“权威”。
> 覆盖检查：`npm run check:std-coverage`（frontend 目录），报告输出 [覆盖检查](../覆盖检查.md)。
> 最后核对 commit：65a560d

## 代号说明

- 代号只表示**分组 + 顺序**，不表示优先级；**每次提到代号都要带名称**，如“A08 单据复制”，不要只写 A08。
- A = 单据核心（A01–A19）、B = 列表与查询（B01–B10）、C = 编辑与表单（C01–C15）。每个代号对应的名称就是下方各表「标准」列。
- L2/L3/L4 不是 A/B/C 代号：L2 = 单据页面（40 张）、L3 = 接口模块、L4 = 后端控制器，按模块名登记，见 [03-页面接口清单](../03-页面接口清单-全量.md)。

| 编号 | 标准 | 代码入口 | 状态 |
|---|---|---|---|
| A01 | [单据状态机](A01-单据状态机.md) | `common/bill/AbstractBillService` | **已核实（路线矩阵未全覆盖）** |
| A02 | [单据动作条](A02-单据动作条.md) | `BillActions.vue` / `useBillActions.js` | **已核实（路线矩阵未全覆盖）** |
| A03 | [行级动作](A03-行级动作.md) | `BillItemsTable.vue`（操作列） | **已核实（路线矩阵未全覆盖）** |
| A04 | [页头动作](A04-页头动作.md) | `BillHeaderActions.vue` | **已核实（路线矩阵未全覆盖）** |
| A05 | [批量操作](A05-批量操作.md) | `BillBatchBar.vue` / `useBillBatch.js` | **已核实（路线矩阵未全覆盖）** |
| A06 | [审批引擎](A06-审批引擎.md) | `approval/*` / `ApprovalGateHelper` | **已核实（路线矩阵未全覆盖）** |
| A07 | [审批流程配置](A07-审批流程配置.md) | `KgwApproval.vue` / `ApprovalFlowService` | **已核实（路线矩阵未全覆盖）** |
| A08 | [单据复制](A08-单据复制.md) | `useCopyBill.js` | **已核实（路线矩阵未全覆盖）** |
| A09 | [来源/去向](A09-来源去向.md) | `BillLinkRegistry` / `BillLinkPanel.vue` | **已核实（路线矩阵未全覆盖）** |
| A10 | [下推](A10-下推.md) | `PushDownButton.vue` / `PushGuard` | **已核实（路线矩阵未全覆盖）** |
| A11 | [级联删除](A11-级联删除.md) | `BillCascadeDeleteService` | **已核实（路线矩阵未全覆盖）** |
| A12 | [单据影响/库存对冲](A12-单据影响与库存对冲.md) | `BillImpactHandler` | **已核实（待批准）** |
| A13 | [下游校验](A13-下游校验.md) | `DownstreamBillValidator` | 草案 |
| A14 | [自动编号](A14-自动编号.md) | `useAutoDocCode.js` / `serialno` | 草案 |
| A15 | [币种/汇率](A15-币种与汇率.md) | `BillCurrencyDefaultAspect` | 草案 |
| A16 | [多单位换算](A16-多单位换算.md) | `useUnitConvert.js` / `BillItemUnitFields` | 草案 |
| A17 | [明细行库存](A17-明细行库存.md) | `useBillLineStock.js` | 草案 |
| A18 | [行级 BOM](A18-行级BOM.md) | `useLineBom.js` / `bomAutoFill.js` | 草案 |
| A19 | [数量台账](A19-数量台账.md) | `common/bill/quantity/*` / `AbstractBillService.sourceOccupancy` | 草案 |

## B 组（列表与查询）

| 编号 | 标准 | 代码入口 | 状态 |
|---|---|---|---|
| B01 | [标准列表页](B01-标准列表页.md) | `BillListPage.vue` | 草案 |
| B02 | [基础资料列表](B02-基础资料列表.md) | `CrudTable.vue` | 草案 |
| B03 | [声明式搜索栏](B03-声明式搜索栏.md) | `BillSearchBar.vue` | 草案 |
| B04 | [筛选条件自定义](B04-筛选条件自定义.md) | `FilterSettingPanel.vue` / `useFilterSetting.js` | 草案 |
| B05 | [统计卡片](B05-统计卡片.md) | `StatCards.vue` | 草案 |
| B06 | [列设置](B06-列设置.md) | `ColumnSettingDrawer.vue` / `useColumnSetting.js` | 草案 |
| B07 | [表格排序](B07-表格排序.md) | `useTableSort.js` | 草案 |
| B08 | [汇总/明细双视图](B08-汇总明细双视图.md) | `billDetailView.js` / `useBillDetailView.js` | 草案 |
| B09 | [明细报表页](B09-明细报表页.md) | `BillDetailReportPage.vue` / `report/detail` | 草案 |
| B10 | [导出列选择](B10-导出列选择.md) | `ExportColumnDialog.vue` | 草案 |

## C 组（编辑与表单）

| 编号 | 标准 | 代码入口 | 状态 |
|---|---|---|---|
| C01 | [标准编辑页](C01-标准编辑页.md) | `BaseEdit.vue` | 草案 |
| C02 | [单据明细表格](C02-单据明细表格.md) | `BillItemsTable.vue` | 草案 |
| C03 | [物料选择器](C03-物料选择器.md) | `MaterialPickerDialog.vue` | 草案 |
| C04 | [表单校验](C04-表单校验.md) | `billValidation.js` / `FieldRequiredPermissionService` | 草案 |
| C05 | [自定义字段](C05-自定义字段.md) | `useCustomField.js` / `customfield/*` | 草案 |
| C06 | [自定义字段搜索](C06-自定义字段搜索.md) | `CustomFieldSearchBar.vue` / `useCustomFieldSearch.js` | 草案 |
| C07 | [字段权限](C07-字段权限.md) | `useFieldPermission.js` / `permission/*` | 草案 |
| C08 | [附件上传](C08-附件上传.md) | `FileUploader.vue` / `FileUploadController` | 草案 |
| C09 | [签名](C09-签名.md) | `SignatureDialog.vue` | 草案 |
| C10 | [来源选择](C10-来源选择.md) | `SourcePicker.vue` | 草案 |
| C11 | [下拉/字典](C11-下拉与字典.md) | `DictSelect.vue` / `useDict.js` | 草案 |
| C12 | [含税/外币开关](C12-含税与外币开关.md) | `useCommercialSwitches.js` | 草案 |
| C13 | [取价](C13-取价.md) | `usePriceFetch.js` | 草案 |
| C14 | [精度/税额](C14-精度与税额.md) | `usePrecision.js` / `PrecisionUtil` / `TaxUtil` | 草案 |
| C15 | [公式计算](C15-公式计算.md) | `formulaEvaluator.js` | 草案 |

## 审阅顺序建议

1. A01 单据状态机（所有单据的地基）；
2. A02 单据动作条、A03 行级动作、A04 页头动作、A05 批量操作；
3. A06 审批引擎、A07 审批流程配置；
4. A08 单据复制、A09 来源/去向、A10 下推；
5. A11 级联删除、A12 单据影响/库存对冲、A13 下游校验；
6. A14 自动编号、A15 币种/汇率、A16 多单位换算、A17 明细行库存、A18 行级 BOM；
7. B01 标准列表页、B02 基础资料列表、B03 声明式搜索栏、B04 筛选条件自定义、B05 统计卡片、B06 列设置、B07 表格排序、B08 汇总/明细双视图、B09 明细报表页、B10 导出列选择；
8. C01 标准编辑页、C02 单据明细表格、C03 物料选择器、C04 表单校验、C05 自定义字段、C06 自定义字段搜索、C07 字段权限、C08 附件上传、C09 签名、C10 来源选择、C11 下拉/字典、C12 含税/外币开关、C13 取价、C14 精度/税额、C15 公式计算。

## 维护

- 每份标准末尾有变更记录；
- 改代码后：同一 commit 改文档，版本 +1；
- 代码与标准冲突：按缺陷处理；要改标准，先改文档。

## 界面展示图

- 目录：`docs/开发标准/images/`；
- 抓取：本地前后端启动后，在 frontend 目录运行
  `PW_EXE=<chromium.exe 路径> node scripts/capture-std-screenshots.cjs`；
- 截图来自真实运行系统，客户名称、金额、电话等敏感内容已做模糊处理；
- 页面 UI 改动后重跑脚本覆盖图片。
