package com.erp.config;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.HandlerInterceptor;

/**
 * 读取请求语言并写入 LangContext。
 * 优先级：X-Lang（前端语言切换器显式传递）→ Accept-Language（浏览器/第三方调用）。
 * 只影响显示层文案，不参与任何业务取值。
 */
@Slf4j
@Component
public class LangInterceptor implements HandlerInterceptor {

    public static final String HEADER = "X-Lang";

    @Override
    public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) {
        String lang = request.getHeader(HEADER);
        if (lang == null || lang.isBlank()) lang = request.getHeader("Accept-Language");
        try {
            LangContext.set(lang);
        } catch (Exception e) {
            LangContext.set(LangContext.DEFAULT_LANG);
        }
        return true;
    }

    @Override
    public void afterCompletion(HttpServletRequest request, HttpServletResponse response, Object handler, Exception ex) {
        LangContext.clear();
    }
}
