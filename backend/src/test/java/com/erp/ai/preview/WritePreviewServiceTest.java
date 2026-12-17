package com.erp.ai.preview;

import com.erp.ai.dto.EntityCrudConfig;
import com.erp.ai.service.AiCrudAgentService;
import com.erp.basedata.entity.MaterialCategory;
import com.erp.masterdata.entity.Bom;
import com.erp.masterdata.entity.Material;
import com.erp.masterdata.service.ReferenceCheckService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.jdbc.core.JdbcTemplate;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.when;

class WritePreviewServiceTest {

    private AiCrudAgentService crud;
    private ReferenceCheckService referenceCheck;
    private WritePreviewService service;

    @BeforeEach
    void setUp() {
        crud = Mockito.mock(AiCrudAgentService.class);
        referenceCheck = Mockito.mock(ReferenceCheckService.class);
        JdbcTemplate jdbc = Mockito.mock(JdbcTemplate.class);
        when(jdbc.queryForObject(anyString(), Mockito.eq(Long.class), any())).thenReturn(28L);
        service = new WritePreviewService(crud, referenceCheck, jdbc);
    }

    private EntityCrudConfig materialConfig() {
        return EntityCrudConfig.builder()
                .intentPrefix("BASEDATA_MATERIAL")
                .entityClass(Material.class)
                .primaryKeyField("materialId")
                .nameField("materialName")
                .codeField("materialCode")
                .build();
    }

    @SuppressWarnings("unchecked")
    private List<Map<String, Object>> firstBlockRows(Map<String, Object> preview) {
        List<Map<String, Object>> blocks = (List<Map<String, Object>>) preview.get("blocks");
        assertNotNull(blocks);
        Map<String, Object> block = blocks.get(0);
        return (List<Map<String, Object>>) block.get("rows");
    }

    @Test
    void deleteMaterialPreviewShowsRealRecordAndReferenceCheck() {
        when(crud.resolveIntent("basedata_material")).thenReturn("QUERY_BASEDATA_MATERIAL");
        when(crud.getEntityConfigForPreview("QUERY_BASEDATA_MATERIAL")).thenReturn(materialConfig());
        when(crud.intentLabel("QUERY_BASEDATA_MATERIAL")).thenReturn("物料");
        Material m = new Material();
        m.setMaterialId(42L);
        m.setMaterialCode("MAT000011");
        m.setMaterialName("10位探测器");
        m.setMaterialType("成品");
        m.setStatus("正常");
        m.setCategoryName("外壳");
        Map<String, Object> params = new LinkedHashMap<>();
        params.put("materialId", 42L);
        when(crud.findEntityForPreview(Mockito.eq("QUERY_BASEDATA_MATERIAL"), any())).thenReturn(m);
        when(referenceCheck.checkMaterial(42L)).thenReturn("物料已被业务数据引用，无法删除：BOM清单(1条)");

        Map<String, Object> preview = service.build("delete_basedata_material", params, null,
                "⚠ 删除后不可恢复\n删除物料 #42");

        assertEquals("server", preview.get("source"));
        assertTrue(String.valueOf(preview.get("title")).contains("待删除清单"));
        assertTrue(String.valueOf(preview.get("warning")).contains("不可恢复"));
        List<Map<String, Object>> rows = firstBlockRows(preview);
        assertEquals(1, rows.size());
        assertEquals("MAT000011", rows.get(0).get("code"));
        assertEquals("10位探测器", rows.get(0).get("name"));
        assertTrue(String.valueOf(rows.get(0).get("extra")).contains("成品"));
        assertTrue(String.valueOf(rows.get(0).get("check")).contains("无法删除"));
        assertEquals("danger", rows.get(0).get("tone"));
    }

    @Test
    void taskPlanPreviewListsEachStepWithResolvedTarget() {
        when(crud.resolveIntent("production_bom")).thenReturn("QUERY_PRODUCTION_BOM");
        when(crud.resolveIntent("basedata_materialcategory")).thenReturn("QUERY_BASEDATA_MATERIALCATEGORY");
        when(crud.intentLabel("QUERY_PRODUCTION_BOM")).thenReturn("物料清单BOM");
        when(crud.intentLabel("QUERY_BASEDATA_MATERIALCATEGORY")).thenReturn("物料分类");
        when(crud.getEntityConfigForPreview("QUERY_PRODUCTION_BOM")).thenReturn(EntityCrudConfig.builder()
                .intentPrefix("PRODUCTION_BOM").entityClass(Bom.class)
                .primaryKeyField("bomId").nameField("materialName").codeField("bomCode").build());
        when(crud.getEntityConfigForPreview("QUERY_BASEDATA_MATERIALCATEGORY")).thenReturn(EntityCrudConfig.builder()
                .intentPrefix("BASEDATA_MATERIALCATEGORY").entityClass(MaterialCategory.class)
                .primaryKeyField("categoryId").nameField("categoryName").codeField("categoryCode").build());
        Bom bom = new Bom();
        bom.setBomId(17L);
        bom.setBomCode("BOM-20261217-0001");
        bom.setMaterialCode("MAT000011");
        bom.setMaterialName("10位探测器");
        bom.setStatus("草稿");
        when(crud.findEntityForPreview(Mockito.eq("QUERY_PRODUCTION_BOM"), any())).thenReturn(bom);
        MaterialCategory cat = new MaterialCategory();
        cat.setCategoryId(44L);
        cat.setCategoryCode("FL001");
        cat.setCategoryName("外壳");
        cat.setStatus("正常");
        when(crud.findEntityForPreview(Mockito.eq("QUERY_BASEDATA_MATERIALCATEGORY"), any())).thenReturn(cat);

        Map<String, Object> step1 = new LinkedHashMap<>();
        step1.put("title", "删除BOM BOM-20261217-0001");
        step1.put("tool", "delete_production_bom");
        step1.put("params", new LinkedHashMap<>(Map.of("bomId", 17)));
        Map<String, Object> step2 = new LinkedHashMap<>();
        step2.put("title", "删除分类 FL001");
        step2.put("tool", "delete_basedata_materialcategory");
        step2.put("params", new LinkedHashMap<>(Map.of("categoryId", 44)));
        Map<String, Object> step3 = new LinkedHashMap<>();
        step3.put("title", "删除依赖前置记录的物料");
        step3.put("tool", "delete_basedata_material");
        step3.put("params", new LinkedHashMap<>(Map.of("materialId", "{{1.id}}")));
        Map<String, Object> params = new LinkedHashMap<>();
        params.put("goal", "清理误导入");
        params.put("steps", List.of(step1, step2, step3));

        Map<String, Object> preview = service.build("task_plan_execute", params, null, "多步骤任务");

        assertTrue(String.valueOf(preview.get("title")).contains("3 步"));
        assertTrue(String.valueOf(preview.get("warning")).contains("包含删除操作"));
        List<Map<String, Object>> rows = firstBlockRows(preview);
        assertEquals(3, rows.size());
        assertEquals("BOM-20261217-0001", rows.get(0).get("code"));
        assertEquals("10位探测器", rows.get(0).get("name"));
        assertEquals("FL001", rows.get(1).get("code"));
        assertEquals("外壳", rows.get(1).get("name"));
        assertEquals("待前置步骤执行后确定", rows.get(2).get("check"));
    }

    @Test
    void batchCreatePreviewListsEntries() {
        when(crud.resolveIntent("basedata_material")).thenReturn("QUERY_BASEDATA_MATERIAL");
        when(crud.intentLabel("QUERY_BASEDATA_MATERIAL")).thenReturn("物料");
        Map<String, Object> e1 = new LinkedHashMap<>();
        e1.put("entity", "basedata_material");
        e1.put("data", new LinkedHashMap<>(Map.of("materialName", "上壳", "materialType", "原材料")));
        Map<String, Object> params = new LinkedHashMap<>();
        params.put("entries", List.of(e1));

        Map<String, Object> preview = service.build("batch_create_records", params, null, "批量创建");

        assertTrue(String.valueOf(preview.get("title")).contains("1 条"));
        List<Map<String, Object>> rows = firstBlockRows(preview);
        assertEquals(1, rows.size());
        assertEquals("物料", rows.get(0).get("type"));
        assertEquals("上壳", rows.get(0).get("name"));
    }

    @Test
    void fallbackPreviewAlwaysProvidesKeyValueBlock() {
        Map<String, Object> params = new LinkedHashMap<>();
        params.put("reportName", "销售月报");
        params.put("password", "should-not-show");

        Map<String, Object> preview = service.build("setting_some_unknown_tool", params, null, "未知写操作");

        assertNotNull(preview.get("blocks"));
        List<?> blocks = (List<?>) preview.get("blocks");
        assertEquals(1, blocks.size());
        Map<?, ?> block = (Map<?, ?>) blocks.get(0);
        assertEquals("kv", block.get("type"));
        String text = String.valueOf(block.get("items"));
        assertTrue(text.contains("未知写操作"));
        assertTrue(text.contains("销售月报"));
        assertTrue(!text.contains("should-not-show"));
    }

    @Test
    void updatePreviewShowsBeforeAndAfterDiff() {
        when(crud.resolveIntent("basedata_material")).thenReturn("QUERY_BASEDATA_MATERIAL");
        when(crud.getEntityConfigForPreview("QUERY_BASEDATA_MATERIAL")).thenReturn(materialConfig());
        when(crud.intentLabel("QUERY_BASEDATA_MATERIAL")).thenReturn("物料");
        Material old = new Material();
        old.setMaterialId(42L);
        old.setMaterialCode("MAT000011");
        old.setMaterialName("旧名称");
        when(crud.findEntityForPreview(Mockito.eq("QUERY_BASEDATA_MATERIAL"), any())).thenReturn(old);
        Map<String, Object> params = new LinkedHashMap<>();
        params.put("materialId", 42L);
        params.put("data", new LinkedHashMap<>(Map.of("materialName", "新名称")));

        Map<String, Object> preview = service.build("update_basedata_material", params, null, "修改物料");

        List<Map<String, Object>> rows = firstBlockRows(preview);
        assertEquals(1, rows.size());
        assertEquals("物料名称", rows.get(0).get("field"));
        assertEquals("旧名称", rows.get(0).get("before"));
        assertEquals("新名称", rows.get(0).get("after"));
    }

}
