package com.erp.config;

/**
 * 请求级语言上下文：由 LangInterceptor 根据 X-Lang / Accept-Language 写入，
 * 供后端动态文案（Result.message、异常消息、预警、导出表头）按当前语言输出。
 * 无上下文（定时任务、单测）时回落中文，保证行为与改造前一致。
 */
public final class LangContext {

    public static final String DEFAULT_LANG = "zh-CN";
    private static final ThreadLocal<String> HOLDER = new ThreadLocal<>();

    private LangContext() {
    }

    public static void set(String raw) {
        HOLDER.set(normalize(raw));
    }

    public static String get() {
        return HOLDER.get();
    }

    public static String current() {
        String lang = HOLDER.get();
        return (lang == null || lang.isBlank()) ? DEFAULT_LANG : lang;
    }

    public static boolean isChinese() {
        return current().toLowerCase().startsWith("zh");
    }

    public static void clear() {
        HOLDER.remove();
    }

    /** "en-US,en;q=0.9" / "en" / "zh-CN" → en-US / en / zh-CN */
    public static String normalize(String raw) {
        if (raw == null || raw.isBlank()) return DEFAULT_LANG;
        String first = raw.split(",")[0].trim();
        int semi = first.indexOf(';');
        if (semi > 0) first = first.substring(0, semi).trim();
        if (first.isEmpty() || "*".equals(first)) return DEFAULT_LANG;
        String[] parts = first.replace('_', '-').split("-");
        if (parts.length == 1) return parts[0].toLowerCase();
        return parts[0].toLowerCase() + "-" + parts[1].toUpperCase();
    }
}
