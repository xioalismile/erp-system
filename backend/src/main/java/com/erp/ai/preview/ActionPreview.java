package com.erp.ai.preview;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 写操作确认卡通用预览结构。
 *
 * <p>结构：{title, warning, source, total, truncated, blocks[]}；
 * block.type = table / kv / diff / text。字段值均为服务端查库后格式化好的展示文本，
 * 前端只做通用渲染，不再按业务类型写特判。
 */
public final class ActionPreview {

    private ActionPreview() {
    }

    public static Map<String, Object> build(String title, String warning, int total, boolean truncated,
                                            List<Map<String, Object>> blocks) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("title", title == null ? "" : title);
        out.put("warning", warning == null ? "" : warning);
        out.put("source", "server");
        out.put("total", total);
        out.put("truncated", truncated);
        out.put("blocks", blocks == null ? new ArrayList<>() : blocks);
        return out;
    }

    public static Map<String, Object> column(String key, String label, int width) {
        Map<String, Object> col = new LinkedHashMap<>();
        col.put("key", key);
        col.put("label", label);
        if (width > 0) col.put("width", width);
        return col;
    }

    public static Map<String, Object> table(String title, List<Map<String, Object>> columns,
                                             List<Map<String, Object>> rows) {
        Map<String, Object> block = new LinkedHashMap<>();
        block.put("type", "table");
        block.put("title", title == null ? "" : title);
        block.put("columns", columns == null ? new ArrayList<>() : columns);
        block.put("rows", rows == null ? new ArrayList<>() : rows);
        return block;
    }

    public static Map<String, Object> kv(String title, List<Map<String, Object>> items) {
        Map<String, Object> block = new LinkedHashMap<>();
        block.put("type", "kv");
        block.put("title", title == null ? "" : title);
        block.put("items", items == null ? new ArrayList<>() : items);
        return block;
    }

    public static Map<String, Object> item(String label, Object value) {
        Map<String, Object> item = new LinkedHashMap<>();
        item.put("label", label == null ? "" : label);
        item.put("value", value == null ? "" : String.valueOf(value));
        return item;
    }

    public static List<Map<String, Object>> diffColumns() {
        List<Map<String, Object>> cols = new ArrayList<>();
        cols.add(column("field", "字段", 140));
        cols.add(column("before", "修改前", 220));
        cols.add(column("after", "修改后", 220));
        return cols;
    }

    public static Map<String, Object> diff(String title, List<Map<String, Object>> rows) {
        Map<String, Object> block = new LinkedHashMap<>();
        block.put("type", "table");
        block.put("title", title == null ? "" : title);
        block.put("columns", diffColumns());
        block.put("rows", rows == null ? new ArrayList<>() : rows);
        block.put("diff", true);
        return block;
    }

    public static Map<String, Object> text(String title, String text) {
        Map<String, Object> block = new LinkedHashMap<>();
        block.put("type", "text");
        block.put("title", title == null ? "" : title);
        block.put("text", text == null ? "" : text);
        return block;
    }
}
