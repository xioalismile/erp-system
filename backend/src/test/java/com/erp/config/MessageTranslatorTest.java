package com.erp.config;

import com.baomidou.mybatisplus.core.conditions.Wrapper;
import com.erp.system.entity.SysI18n;
import com.erp.system.mapper.SysI18nMapper;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * 后端动态文案翻译：精确 / 前缀 / 动态模板 / 字段标题 / 中文直返。
 * 覆盖「随单据行号、ID、货品名变化」的动态消息，防止只翻静态文案。
 */
class MessageTranslatorTest {

    private MessageTranslator translator;

    private static SysI18n row(String key, String text) {
        SysI18n r = new SysI18n();
        r.setI18nKey(key);
        r.setLang("en");
        r.setText(text);
        return r;
    }

    @BeforeEach
    void setUp() {
        SysI18nMapper mapper = mock(SysI18nMapper.class);
        List<SysI18n> rows = List.of(
                row("text.操作成功", "Operation successful"),
                row("text.查询失败", "Query failed"),
                row("text.第{0}行物料不存在(materialId={1})，请重新选择物料",
                        "Material on line {0} does not exist (materialId={1}); please select it again"),
                row("text.第{0}行[{1}]数量必须大于0",
                        "The quantity of [{1}] on line {0} must be greater than 0"),
                row("text.物料名称", "Material Name"),
                row("field.数量", "Qty")
        );
        when(mapper.selectList(any(Wrapper.class))).thenReturn(rows);
        translator = new MessageTranslator(mapper);
    }

    @AfterEach
    void tearDown() {
        LangContext.clear();
    }

    @Test
    void chineseRequestReturnsOriginal() {
        LangContext.set("zh-CN");
        assertEquals("操作成功", translator.translate("操作成功"));
    }

    @Test
    void exactMessageIsTranslated() {
        LangContext.set("en");
        assertEquals("Operation successful", translator.translate("操作成功"));
    }

    @Test
    void prefixWithDetailKeepsDetail() {
        LangContext.set("en-US,en;q=0.9");
        assertEquals("Query failed: HTTP 500", translator.translate("查询失败: HTTP 500"));
    }

    @Test
    void dynamicTemplateFillsVariables() {
        LangContext.set("en");
        assertEquals(
                "Material on line 3 does not exist (materialId=9); please select it again",
                translator.translate("第3行物料不存在(materialId=9)，请重新选择物料"));
    }

    @Test
    void dynamicTemplateKeepsBusinessName() {
        LangContext.set("en");
        assertEquals(
                "The quantity of [螺丝] on line 2 must be greater than 0",
                translator.translate("第2行[螺丝]数量必须大于0"));
    }

    @Test
    void unknownMessageStaysChinese() {
        LangContext.set("en");
        assertEquals("未收录的中文消息", translator.translate("未收录的中文消息"));
    }

    @Test
    void fieldLabelFallsBackToTextPack() {
        LangContext.set("en");
        assertEquals("Qty", translator.translateField("数量"));
        assertEquals("Unknown Label", translator.translateField("Unknown Label"));
    }

    @Test
    void requiredStarIsPreservedOnTranslatedHeader() {
        LangContext.set("en");
        assertEquals("Material Name*", translator.translateField("物料名称*"));
    }
}
