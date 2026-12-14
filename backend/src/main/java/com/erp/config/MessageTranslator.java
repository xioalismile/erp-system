package com.erp.config;

import com.baomidou.mybatisplus.core.conditions.query.QueryWrapper;
import com.erp.system.entity.SysI18n;
import com.erp.system.mapper.SysI18nMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.util.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 后端动态文案翻译（显示层）。
 *
 * <p>数据源复用 sys_i18n（与前端同一份语言包）：</p>
 * <ul>
 *   <li>精确命中：text.&lt;完整中文&gt; → 译文；</li>
 *   <li>前缀 + 明细：text.&lt;前缀&gt; + 原文分隔符与明细（如「查询状态失败: HTTP 500」）；</li>
 *   <li>动态模板：语言包里以 {0}{1}… 标记变量的整句，编译成「字面量 + 通配」正则，
 *       覆盖「第 3 行物料不存在(materialId=9)」「物料[螺丝]库存不足」这类随数据变化的消息；</li>
 *   <li>都未命中则原样返回中文，绝不因翻译失败改变业务语义或抛错。</li>
 * </ul>
 * 语言取自 {@link LangContext}；中文请求直接返回原文，零开销。
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class MessageTranslator {

    private final SysI18nMapper i18nMapper;

    private static final long CACHE_TTL_MS = 60_000L;
    private static final Pattern CJK = Pattern.compile("[\\u4e00-\\u9fa5]");
    private static final Pattern PLACEHOLDER = Pattern.compile("\\{\\d+}");

    private volatile Map<String, String> cache = Collections.emptyMap();
    private volatile List<TemplatePattern> templates = Collections.emptyList();
    private volatile String cacheLang = "";
    private volatile long cacheAt = 0L;

    @jakarta.annotation.PostConstruct
    void registerToStaticUtils() {
        // 静态工具（RequestWarningUtils）无 Spring 注入点，启动时一次性接线
        RequestWarningUtils.setTranslator(this::translate);
    }

    public String translate(String message) {
        if (message == null || message.isBlank()) return message;
        if (!CJK.matcher(message).find()) return message;
        if (LangContext.isChinese()) return message;
        String lang = LangContext.current();
        try {
            Map<String, String> pack = pack(lang);

            String exact = pack.get("text." + message);
            if (exact != null) return exact;

            // 多条校验消息合并（"客户不能为空；物料不能为空"）：逐条翻译后重连
            if (message.contains("；")) {
                String[] parts = message.split("；");
                List<String> translated = new ArrayList<>(parts.length);
                for (String part : parts) {
                    String p = part.trim();
                    if (!p.isEmpty()) translated.add(translate(p));
                }
                if (!translated.isEmpty()) return String.join("; ", translated);
            }

            // 前缀 + 明细：只译前缀，明细保持原值（明细里仍有中文时递归翻译）
            int idx = firstSeparator(message);
            if (idx > 0) {
                String head = message.substring(0, idx).trim();
                String tail = message.substring(idx + 1).trim();
                String headTr = pack.get("text." + head);
                if (headTr == null) headTr = pack.get("text." + head + ":");
                if (headTr == null) headTr = pack.get("text." + head + "：");
                if (headTr == null) headTr = pack.get("text." + head + ": ");
                if (headTr != null) {
                    String tailTr = CJK.matcher(tail).find() ? translate(tail) : tail;
                    return tailTr.isEmpty() ? headTr : headTr + ": " + tailTr;
                }
            }

            // 动态模板：字面量最长（最具体）的优先
            for (TemplatePattern tp : templates) {
                Matcher m = tp.pattern.matcher(message);
                if (!m.matches()) continue;
                String tplTr = pack.get(tp.key);
                if (tplTr == null) continue;
                String out = tplTr;
                // 从高位往低位替换，避免 {1} 误伤 {10}
                for (int i = m.groupCount() - 1; i >= 0; i--) {
                    String v = m.group(i + 1);
                    out = out.replace("{" + i + "}", v == null ? "" : v);
                }
                return out;
            }
        } catch (Exception e) {
            log.debug("[i18n] 动态文案翻译跳过: {}", e.getMessage());
        }
        return message;
    }

    /** 字段/列标题翻译（导出表头、后端生成的标签）：field.* → text.* → 原文；保留必填 * 标记 */
    public String translateField(String label) {
        if (label == null || label.isBlank()) return label;
        String raw = label.trim();
        boolean required = raw.endsWith("*");
        String core = required ? raw.substring(0, raw.length() - 1).trim() : raw;
        if (!CJK.matcher(core).find()) return label;
        if (LangContext.isChinese()) return label;
        String translated = null;
        try {
            Map<String, String> pack = pack(LangContext.current());
            translated = pack.get("field." + core);
            if (translated == null) translated = pack.get("text." + core);
        } catch (Exception e) {
            log.debug("[i18n] 字段标题翻译跳过: {}", e.getMessage());
        }
        if (translated == null) return label;
        return required ? translated + "*" : translated;
    }

    private Map<String, String> pack(String lang) {
        long now = System.currentTimeMillis();
        if (lang.equals(cacheLang) && now - cacheAt < CACHE_TTL_MS) return cache;
        synchronized (this) {
            if (lang.equals(cacheLang) && System.currentTimeMillis() - cacheAt < CACHE_TTL_MS) return cache;
            Map<String, String> map = new HashMap<>(16384);
            List<SysI18n> rows = i18nMapper.selectList(new QueryWrapper<SysI18n>()
                    .eq("lang", lang)
                    .and(w -> w.likeRight("i18n_key", "text.").or().likeRight("i18n_key", "field.")));
            for (SysI18n r : rows) {
                if (r.getI18nKey() != null && r.getText() != null && !r.getText().isEmpty()) {
                    map.put(r.getI18nKey(), r.getText());
                }
            }
            cache = Collections.unmodifiableMap(map);
            templates = compileTemplates(map);
            cacheLang = lang;
            cacheAt = System.currentTimeMillis();
            return cache;
        }
    }

    /** 把含 {0}{1}… 的整句译文键编译为通配正则；字面量越长越优先 */
    private static List<TemplatePattern> compileTemplates(Map<String, String> pack) {
        List<TemplatePattern> list = new ArrayList<>();
        for (String key : pack.keySet()) {
            if (!key.startsWith("text.") || !PLACEHOLDER.matcher(key).find()) continue;
            String zh = key.substring(5);
            if (!CJK.matcher(zh).find()) continue;
            List<String> literals = new ArrayList<>();
            StringBuilder regex = new StringBuilder("^");
            Matcher m = PLACEHOLDER.matcher(zh);
            int last = 0;
            while (m.find()) {
                String lit = zh.substring(last, m.start());
                literals.add(lit);
                regex.append(Pattern.quote(lit)).append("(.+?)");
                last = m.end();
            }
            String tail = zh.substring(last);
            literals.add(tail);
            regex.append(Pattern.quote(tail)).append("$");
            int literalLen = literals.stream().mapToInt(String::length).sum();
            if (literalLen < 4) continue;
            try {
                list.add(new TemplatePattern(key, Pattern.compile(regex.toString()), literalLen));
            } catch (Exception ignored) {
                // 非法模板跳过
            }
        }
        list.sort((a, b) -> Integer.compare(b.literalLen, a.literalLen));
        return Collections.unmodifiableList(list);
    }

    private static int firstSeparator(String s) {
        int a = s.indexOf('：');
        int b = s.indexOf(": ");
        if (a < 0 && b < 0) return -1;
        if (a >= 0 && b >= 0) return Math.min(a, b);
        return a >= 0 ? a : b;
    }

    private record TemplatePattern(String key, Pattern pattern, int literalLen) {
    }
}
