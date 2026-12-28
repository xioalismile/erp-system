package com.erp.basedata;

import com.erp.export.service.ExcelServiceImpl;
import java.util.HashMap;
import com.erp.basedata.entity.*;
import com.erp.basedata.mapper.*;
import com.erp.basedata.service.*;
import com.erp.config.BusinessException;
import com.erp.masterdata.service.BaseDataDedupService;
import com.erp.serialno.service.SysSerialNoConfigService;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.util.ReflectionTestUtils;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

/** 纯单元测试，使用替身，不启动 Spring，不连接业务库。 */
class BaseArchiveSaveTest {
    @Test void importsRespectIndividualRulesAndKeepLabels() {
        var rules = mock(SysSerialNoConfigService.class);
        var excel = mock(ExcelServiceImpl.class, CALLS_REAL_METHODS);
        ReflectionTestUtils.setField(excel, "serialNoConfigService", rules);
        var cache = new HashMap<String, Object>();
        cache.put("settlementMode", mock(SettlementModeMapper.class));
        cache.put("priceLevel", mock(PriceLevelMapper.class));
        ReflectionTestUtils.setField(excel, "mapperCache", cache);
        when(rules.isAutoGenerate("BD_SETTLE_MODE")).thenReturn(true);
        when(rules.generateSerialNo(eq("BD_SETTLE_MODE"), any(), any())).thenReturn("SETTLE002");
        assertEquals(Boolean.TRUE, ReflectionTestUtils.invokeMethod(excel, "isAutoCodeEnabled", "settlementMode"));
        assertEquals(Boolean.FALSE, ReflectionTestUtils.invokeMethod(excel, "isAutoCodeEnabled", "priceLevel"));
        assertEquals(Boolean.TRUE, ReflectionTestUtils.invokeMethod(excel, "isAutoCodeEnabled", "location"));
        var row = new SettlementMode();
        ReflectionTestUtils.invokeMethod(excel, "fillAutoCode", "settlementMode", row);
        assertEquals("SETTLE002", row.getSettleModeCode());
        var loc = new Location();
        ReflectionTestUtils.invokeMethod(excel, "fillAutoCode", "location", loc);
        assertTrue(loc.getBinCode().startsWith("HW"));
        loc.setBinCode("A-55");
        ReflectionTestUtils.invokeMethod(excel, "fillAutoCode", "location", loc);
        assertEquals("A-55", loc.getBinCode());
        when(rules.isAutoGenerate("BD_PRICE_LEVEL")).thenReturn(true);
        assertEquals(Boolean.TRUE, ReflectionTestUtils.invokeMethod(excel, "isAutoCodeEnabled", "priceLevel"));
        assertThrows(IllegalStateException.class, () ->
                ReflectionTestUtils.invokeMethod(excel, "fillAutoCode", "priceLevel", new PriceLevel()));
        when(rules.generateSerialNo(eq("BD_PRICE_LEVEL"), any(), any())).thenReturn("PL001");
        var level = new PriceLevel();
        ReflectionTestUtils.invokeMethod(excel, "fillAutoCode", "priceLevel", level);
        assertEquals("PL001", level.getPriceLevelCode());
    }

    @Test void warehouseUsesInventoryNumberingOnce() {
        var inventory = mock(com.erp.inventory.service.WarehouseService.class);
        var service = new WarehouseServiceImpl(inventory);
        var row = new Warehouse();
        when(inventory.save(row)).thenReturn(true);
        assertTrue(service.save(row));
        verify(inventory).save(row);
    }

    @Test void locationKeepsLabelsAndAssignsDistinctInternalCodes() {
        var service = new LocationServiceImpl();
        var mapper = mock(LocationMapper.class);
        ReflectionTestUtils.setField(service, "baseMapper", mapper);
        when(mapper.insert(any(Location.class))).thenReturn(1);
        var first = new Location();
        var second = new Location();
        second.setBinCode("   ");
        var label = new Location();
        label.setBinCode("A-01");
        assertTrue(service.save(first));
        assertTrue(service.save(second));
        assertTrue(service.save(label));
        assertTrue(first.getBinCode().startsWith("HW"));
        assertNotEquals(first.getBinCode(), second.getBinCode());
        assertEquals("A-01", label.getBinCode());
        first.setBinCode(" ");
        assertThrows(BusinessException.class, () -> service.updateById(first));
    }

    @Test void departmentRejectsBlankBeforeAllocatingNumber() {
        var rules = mock(SysSerialNoConfigService.class);
        var service = new DepartmentServiceImpl(rules);
        var row = new Department();
        row.setDeptName("   ");
        assertThrows(BusinessException.class, () -> service.save(row));
        assertThrows(BusinessException.class, () -> service.updateById(row));
        verifyNoInteractions(rules);
    }

    @Test void inventoryLocationAlsoUsesTheInternalNumber() {
        var service = new com.erp.inventory.service.LocationServiceImpl(mock(com.erp.inventory.service.WarehouseService.class));
        var mapper = mock(com.erp.inventory.mapper.LocationMapper.class);
        ReflectionTestUtils.setField(service, "baseMapper", mapper);
        var row = new com.erp.inventory.entity.Location();
        service.save(row);
        assertTrue(row.getBinCode().startsWith("HW"));
        row.setBinCode("A-2");
        service.save(row);
        assertEquals("A-2", row.getBinCode());
        row.setBinCode(" ");
        assertThrows(BusinessException.class, () -> service.updateById(row));
    }

    @Test void locationRejectsDuplicate() {
        var mapper = mock(LocationMapper.class);
        var service = new LocationServiceImpl();
        ReflectionTestUtils.setField(service, "baseMapper", mapper);
        when(mapper.exists(any())).thenReturn(true);
        assertThrows(BusinessException.class, () -> service.save(new Location()));
        verify(mapper, never()).insert(any(Location.class));
    }

    @Test void settlementBlankFollowsOnlyItsOwnRule() {
        var rules = mock(SysSerialNoConfigService.class);
        var mapper = mock(SettlementModeMapper.class);
        var service = new SettlementModeServiceImpl(rules);
        ReflectionTestUtils.setField(service, "baseMapper", mapper);
        var row = new SettlementMode();
        row.setSettleModeCode("   ");
        assertThrows(BusinessException.class, () -> service.save(row));
        when(rules.isAutoGenerate("BD_SETTLE_MODE")).thenReturn(true);
        when(rules.generateSerialNo(eq("BD_SETTLE_MODE"), any(), any())).thenReturn("SETTLE001");
        service.save(row);
        assertEquals("SETTLE001", row.getSettleModeCode());
        row.setSettleModeCode("OLD-01");
        service.save(row);
        assertEquals("OLD-01", row.getSettleModeCode());
        verify(rules).generateSerialNo(eq("BD_SETTLE_MODE"), any(), any());
    }

    private MaterialCategory category(long id, Long parent) {
        var row = new MaterialCategory();
        row.setCategoryId(id);
        row.setParentId(parent);
        row.setCategoryCode("C" + id);
        row.setCategoryLevel(99);
        return row;
    }

    @Test void categoryUsesActualAncestorChain() {
        var m = mock(MaterialCategoryMapper.class);
        var service = new MaterialCategoryServiceImpl(mock(SysSerialNoConfigService.class));
        ReflectionTestUtils.setField(service, "baseMapper", m);
        var root = category(1, null);
        service.save(root);
        assertEquals(1, root.getCategoryLevel());
        when(m.selectById(1L)).thenReturn(root);
        when(m.selectById(2L)).thenReturn(category(2, 1L));
        var child = category(3, 2L);
        service.save(child);
        assertEquals(3, child.getCategoryLevel());
        assertThrows(BusinessException.class, () -> service.save(category(4, 404L)));
    }

    @Test void categoryCannotMoveUnderItselfOrChild() {
        var m = mock(MaterialCategoryMapper.class);
        var service = new MaterialCategoryServiceImpl(mock(SysSerialNoConfigService.class));
        ReflectionTestUtils.setField(service, "baseMapper", m);
        when(m.selectById(1L)).thenReturn(category(1, null));
        when(m.selectById(2L)).thenReturn(category(2, 1L));
        assertThrows(BusinessException.class, () -> service.updateById(category(1, 1L)));
        assertThrows(BusinessException.class, () -> service.updateById(category(1, 2L)));
        verify(m, never()).updateById(any(MaterialCategory.class));
    }

    @Test void movingToRootRecalculatesDescendants() {
        var m = mock(MaterialCategoryMapper.class);
        var service = new MaterialCategoryServiceImpl(mock(SysSerialNoConfigService.class));
        ReflectionTestUtils.setField(service, "baseMapper", m);
        when(m.selectById(2L)).thenReturn(category(2, 1L));
        when(m.update(any(MaterialCategory.class), any())).thenReturn(1);
        when(m.selectList(any())).thenReturn(List.of(category(3, 2L)), List.of());
        when(m.update(isNull(), any())).thenReturn(1);
        var row = category(2, 0L);
        assertTrue(service.updateById(row));
        assertNull(row.getParentId());
        assertEquals(1, row.getCategoryLevel());
        verify(m).update(isNull(), argThat(w -> w.getSqlSet().contains("category_level")));
    }

    @Test void concurrentMoveCannotSilentlySkipAChild() {
        var m = mock(MaterialCategoryMapper.class);
        var service = new MaterialCategoryServiceImpl(mock(SysSerialNoConfigService.class));
        ReflectionTestUtils.setField(service, "baseMapper", m);
        when(m.selectById(2L)).thenReturn(category(2, 1L));
        when(m.update(any(MaterialCategory.class), any())).thenReturn(1);
        when(m.selectList(any())).thenReturn(List.of(category(3, 2L), category(4, 2L)));
        when(m.update(isNull(), any())).thenReturn(1);
        var error = assertThrows(BusinessException.class, () -> service.updateById(category(2, 0L)));
        assertTrue(error.getMessage().contains("下级分类"));
    }

    @Test void movingRequiresFreshNameCheckEvenWhenNameUnchanged() {
        var jdbc = mock(JdbcTemplate.class);
        var dedup = spy(new BaseDataDedupService(jdbc));
        doReturn(true).when(dedup).isNameCheckEnabled("material_category");
        when(jdbc.queryForMap(anyString(), eq(3L))).thenReturn(Map.of("parent_key", 1L, "c", "C3", "n", "样板甲"));
        when(jdbc.queryForObject(contains("BTRIM(category_name)"),eq(Integer.class),eq("样板甲"),eq(2L),eq(3L))).thenReturn(1);
        var row = category(3, 1L);
        row.setCategoryName("样板甲");
        assertNull(dedup.validate(row, 3L));
        row.setParentId(2L);
        assertNotNull(dedup.validate(row, 3L));
    }

    private PriceLevel priceLevel(String rate) {
        var level = new PriceLevel();
        level.setPriceAdjustRate(new java.math.BigDecimal(rate));
        return level;
    }

    @Test void negativeLevelBeforeNumber() {
        var rules = mock(SysSerialNoConfigService.class);
        var target = new PriceLevelServiceImpl(rules);
        var mapper = mock(PriceLevelMapper.class);
        ReflectionTestUtils.setField(target, "baseMapper", mapper);
        assertThrows(BusinessException.class, () -> target.save(priceLevel("-0.0001")));
        verifyNoInteractions(rules, mapper);
    }

    @Test void negativeLevelCannotBeIntroducedOrChangedOnUpdate() {
        var target = new PriceLevelServiceImpl(mock(SysSerialNoConfigService.class));
        var mapper = mock(PriceLevelMapper.class);
        ReflectionTestUtils.setField(target, "baseMapper", mapper);
        var level = priceLevel("-10");
        level.setPriceLevelId(7L);
        when(mapper.selectById(7L)).thenReturn(priceLevel("0"), priceLevel("-5"));
        assertThrows(BusinessException.class, () -> target.updateById(level));
        assertThrows(BusinessException.class, () -> target.updateById(level));
        verify(mapper,never()).updateById(any(PriceLevel.class));
    }

    @Test void legacyLevelCanBeDisabledAndCorrected() {
        var target = new PriceLevelServiceImpl(mock(SysSerialNoConfigService.class));
        var mapper = mock(PriceLevelMapper.class);
        ReflectionTestUtils.setField(target, "baseMapper", mapper);
        var level = priceLevel("-5");
        level.setStatus("停用");
        level.setPriceLevelId(7L);
        when(mapper.selectById(7L)).thenReturn(priceLevel("-5.0000"));
        var rates = new java.util.ArrayList<java.math.BigDecimal>();
        when(mapper.updateById(any(PriceLevel.class))).thenAnswer(call -> {
            rates.add(call.getArgument(0,PriceLevel.class).getPriceAdjustRate());
            return 1;
        });
        assertTrue(target.updateById(level));
        assertNull(rates.get(0));
        assertEquals(-1, level.getPriceAdjustRate().signum());
        level.setPriceAdjustRate(java.math.BigDecimal.ZERO);
        assertTrue(target.updateById(level));
        assertEquals(java.math.BigDecimal.ZERO,rates.get(1));
    }

    @Test void mixedPricesRespectImportCountsAndNumbering() {
        for (boolean custom : new boolean[]{false,true}) {
            var rules = mock(SysSerialNoConfigService.class);
            var excel = mock(ExcelServiceImpl.class, CALLS_REAL_METHODS);
            var mapper = mock(PriceLevelMapper.class);
            ReflectionTestUtils.setField(excel,"mapperCache",new java.util.concurrent.ConcurrentHashMap<>(Map.of("priceLevel",mapper)));
            ReflectionTestUtils.setField(excel,"serialNoConfigService",rules);
            when(rules.isAutoGenerate("BD_PRICE_LEVEL")).thenReturn(true);
            var invalid = priceLevel("-1");
            var valid = priceLevel("0.1234");
            valid.setPriceLevelCode("QA-VALID");
            var rows = List.of(invalid,valid);
            var result = new com.erp.export.dto.ImportResultDTO();
            result.setSuccessCount(2);
            if (custom) ReflectionTestUtils.invokeMethod(excel,"saveEntitiesWithCustomFields","priceLevel",rows,List.of(),result);
            else ReflectionTestUtils.invokeMethod(excel,"saveEntities","priceLevel",rows,result);
            assertEquals(1,result.getSuccessCount());
            assertEquals(1,result.getFailCount());
            assertTrue(result.getErrors().get(0).getMessage().contains("价格调整率不能为负数"));
            assertNull(invalid.getPriceLevelCode());
            verify(mapper).insert(valid);
            verify(mapper,never()).insert(invalid);
            verify(rules,never()).generateSerialNo(eq("BD_PRICE_LEVEL"),any(),any());
        }
    }
}
