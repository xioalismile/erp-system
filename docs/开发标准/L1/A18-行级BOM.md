# A18 行级 BOM（STD-L1-A18）

> 标准编号：STD-L1-A18
> 版本：1.0
> 生效日期：2026-12-01
> 适用对象：带物料明细、需要按 BOM 带子件的单据
> 代码入口：`frontend/src/composables/useLineBom.js`、`frontend/src/utils/bomAutoFill.js`
> 最后核对 commit：65a560d
> 维护人：用户 + AI
> 关联标准：STD-L1-A16（多单位）、STD-L1-C02（明细表格）

---

> **状态：草案**（2026-12-01；代码已读，运行核实未完成；验收标准见 [00-标准验收规范](../00-标准验收规范.md)）
>
> 未核实项：运行步骤、反向场景、字段运行回读；核实通过前不得作为权威。

## 1. 概述

明细行选物料/改数量时，按物料主 BOM 自动带出行级子件（用量、损耗等），只读展示，供生产/领料参考。

## 2. 适用范围 / 不适用

**适用**：生产工单、领料、委外等需要 BOM 展开的明细。

**不适用**：无 BOM 概念的单据/主档。

## 3. 结构与调用链

```mermaid
flowchart LR
  Row[明细行] --> Ensure[ensureBoms]
  Ensure --> BOM[物料主 BOM]
  Row --> Fill[fillRowBom]
  BOM --> Fill
  Fill --> Columns[LINE_BOM_COLUMNS]
```

## 4. 代码入口

| 项 | 作用 |
|---|---|
| `useLineBom()` | 返回 `ensureBoms`、`fillRowBom`、`LINE_BOM_COLUMNS` |
| `ensureBoms()` | 批量预取 BOM |
| `fillRowBom(row)` | 按行物料/数量填子件 |
| `utils/bomAutoFill.js` | BOM 自动填充规则 |

## 5. 入参

| 参数 | 业务含义 | 类型 | 必填 |
|---|---|---|---|
| `row` | 明细行（含物料、数量） | Object | 是 |

## 6. 出参（返回什么）

写回行级 BOM 字段（子件、用量、损耗等），由 `LINE_BOM_COLUMNS` 渲染。无 BOM 时保持空白。

## 7. 字段类型约定

| 业务类型 | 类型 | 说明 |
|---|---|---|
| 物料主键 | Long | 查 BOM |
| 用量 | BigDecimal | 子件用量 |
| 损耗率 | BigDecimal | % |
| 子件 | Array | 只读 |

## 8. 依赖

- 物料主 BOM；
- 明细行物料/数量；
- 明细表格列定义。

## 9. 调用示例

```js
const { fillRowBom, ensureBoms } = useLineBom()
await ensureBoms()
fillRowBom(row)
```

## 10. 排查路径

```
现象：BOM 不展开 / 子件数量不对 / 改了数量不更新
→ 先查：物料是否有主 BOM；
→ 再查：是否调用了 fillRowBom/ensureBoms；
→ 再查：数量变化是否触发重算；
→ 验证：选有 BOM 的物料→出现子件；改数量→子件用量按比例更新
```

## 11. 自检表

- [ ] 有 BOM 的物料展开子件；
- [ ] 无 BOM 显示空白；
- [ ] 改数量后重算；
- [ ] 子件只读，不影响库存；
- [ ] 多行物料各自展开。

## 12. 变更记录

| 版本 | 日期 | 改了什么 | commit |
|---|---|---|---|
| 1.0 | 2026-12-01 | 初版 | 65a560d |


## 13. 界面展示

![明细行级 BOM 列](../images/20-sale-order-edit-full.png)

> 截图来自本地运行系统（2026-12-01）；客户名称、金额、电话等敏感内容已模糊处理。
