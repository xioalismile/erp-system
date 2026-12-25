package com.erp.tenant;

import jakarta.servlet.Filter;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.ServletRequest;
import jakarta.servlet.ServletResponse;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import lombok.RequiredArgsConstructor;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;

import java.io.IOException;

/**
 * 租户上下文过滤器（多租户隔离的地基 · 第一道）
 *
 * ============ 为什么必须是 Filter（2026-09-20 线上实测定位）============
 * 原先由 TenantInterceptor 负责"按 JWT 的 tenantId 切换数据源"，注册在 WebMvcConfig 里声明 order(0)，
 * AuthInterceptor 在另一个配置类里声明 order(1)，期望"先切库、后鉴权"。线上实测却是鉴权先跑：
 *   AuthInterceptor   : 当前租户库=null      → 角色查询落主库，取到别人的角色 SALES_REP（越权判定错误）
 *   TenantInterceptor : 切换后库=erp_tenant_sc_wudong
 * → 租户管理员被判为普通用户（建/删用户 403），切库前的一切查询都跑在主库上，隔离形同虚设。
 *
 * 处置：把租户上下文的建立下沉到 Servlet Filter（规范保证早于 DispatcherServlet，也就早于所有 Interceptor），
 * 清理放在 finally；同时在 AuthInterceptor 里再调用一次解析器做**双保险**（见 TenantContextResolver），
 * 使得"鉴权发生时租户上下文一定正确"不再依赖任何执行顺序。
 *
 * ============ 客户到期阻断（2026-11-09 新增）============
 * 需求：客户到期日期到了必须停止服务，不能继续登录、也不能靠旧会话继续使用。
 * 解析器在切库时顺带判定到期并打请求标记，本过滤器读标记后直接返回 403（先于一切拦截器），
 * 这样"已登录的会话跨过到期时刻"同样立即失效。
 * 放行清单只保留"无法判断所属客户/运维必需"的入口：登录、退出、选公司、公司列表、公开接口、
 * License 状态、构建信息，以及平台管理（超管要给到期客户续费，否则到期后无人能续）。
 *
 * ============ 租户上下文强制（2026-12-04 多租户隔离修复）============
 * 登录接口发放的令牌不含 tenantId，前端必须先调 /api/tenant/select 换成租户令牌。
 * 此前这类"未选公司"的令牌可直接调用业务接口，解析器拿不到 tenantId 时静默回退默认库 erp_db，
 * 导致租户用户能读写默认租户的数据（8cloud 实测：订单落到 erp_db）。
 * 现在：带 Bearer 令牌但无法建立租户上下文时，业务接口直接 403，不再回退默认库。
 * 登录/选公司/平台管理/公开接口等本就无租户身份的入口不受影响。
 */
@Component
@RequiredArgsConstructor
@Order(Ordered.HIGHEST_PRECEDENCE + 10)
public class TenantContextFilter implements Filter {

    private final TenantContextResolver tenantContextResolver;
    private final com.erp.config.MessageTranslator messageTranslator;

    @Override
    public void doFilter(ServletRequest request, ServletResponse response, FilterChain chain)
            throws IOException, ServletException {
        HttpServletRequest httpRequest = (HttpServletRequest) request;
        try {
            tenantContextResolver.resolve(httpRequest);
            if (Boolean.TRUE.equals(httpRequest.getAttribute(TenantContextResolver.TENANT_EXPIRED_ATTR))
                    && !isExpiryExempt(httpRequest.getRequestURI())) {
                writeExpired((HttpServletResponse) response, httpRequest);
                return;
            }
            if (requiresTenantContext(httpRequest) && hasBearerToken(httpRequest)
                    && TenantContextHolder.getTenantDbName() == null) {
                if (Boolean.TRUE.equals(httpRequest.getAttribute(TenantContextResolver.LOGIN_INVALID_ATTR))) {
                    writeFailure((HttpServletResponse) response, HttpServletResponse.SC_UNAUTHORIZED, "LOGIN_INVALID",
                            translateForRequest("登录已过期或未登录，请重新登录", httpRequest));
                } else {
                    writeTenantRequired((HttpServletResponse) response, httpRequest);
                }
                return;
            }
            chain.doFilter(request, response);
        } finally {
            // 必须在 finally 清理：否则线程池复用会让下一个请求带上别人的租户上下文（越权）
            TenantContextHolder.clear();
        }
    }

    /** 到期不阻断的入口（登录阶段还没有客户身份；平台管理必须保留续费通道） */
    private boolean isExpiryExempt(String path) {
        if (path == null) {
            return false;
        }
        return path.contains("/api/auth/login")
                || path.contains("/api/auth/wx-login")
                || path.contains("/api/auth/logout")
                || path.contains("/api/tenant/select")
                || path.contains("/api/tenant/my")
                || path.contains("/api/ai/public")
                || path.startsWith("/api/public/")
                || path.startsWith("/api/license")
                || path.startsWith("/api/sys-config/public")
                || path.startsWith("/api/system/i18n/package")
                || path.startsWith("/api/system/build-info")
                || path.startsWith("/api/kai-standalone/")
                || path.startsWith("/api/admin/");
    }

    /** 业务接口（/api/**）必须有租户上下文；登录/选公司/平台管理/公开接口除外 */
    private boolean requiresTenantContext(HttpServletRequest request) {
        if ("OPTIONS".equalsIgnoreCase(request.getMethod())) {
            return false;
        }
        String path = request.getRequestURI();
        return path != null && path.startsWith("/api/") && !isTenantContextExempt(path);
    }

    /**
     * 免租户上下文入口（与 AuthInterceptor 的公开/账号级接口口径对齐）：
     * - 登录/退出/微信登录：本来就没有公司身份（账号级）；
     * - /api/tenant/**：查我的公司列表、选公司；
     * - /api/admin/**、/api/license、公开配置、语言包、构建信息、小楷独立版：平台级/公开只读；
     * 其余 /api/auth/userinfo、/api/auth/perm-version 及全部业务接口都必须有公司上下文
     * （userinfo 查的是租户库角色/菜单，无租户时会落到默认库串数据）。
     */
    private boolean isTenantContextExempt(String path) {
        return path.startsWith("/api/auth/login")
                || path.startsWith("/api/auth/wx-login")
                || path.startsWith("/api/auth/logout")
                || path.startsWith("/api/tenant/")
                || path.startsWith("/api/admin/")
                || path.startsWith("/api/public/")
                || path.startsWith("/api/ai/public")
                || path.startsWith("/api/license")
                || path.startsWith("/api/sys-config/public")
                || path.startsWith("/api/system/i18n/package")
                || path.startsWith("/api/system/build-info")
                || path.startsWith("/api/kai-standalone/");
    }

    private boolean hasBearerToken(HttpServletRequest request) {
        String header = request.getHeader("Authorization");
        return header != null && header.startsWith("Bearer ");
    }

    private void writeTenantRequired(HttpServletResponse response, HttpServletRequest request) throws IOException {
        writeFailure(response, HttpServletResponse.SC_FORBIDDEN, "TENANT_REQUIRED",
                translateForRequest("请先选择公司后再继续操作", request));
    }

    private void writeExpired(HttpServletResponse response, HttpServletRequest request) throws IOException {
        writeFailure(response, HttpServletResponse.SC_FORBIDDEN, "TENANT_EXPIRED",
                translateForRequest("您所在的公司已到期，请联系管理员续费", request));
    }

    private void writeFailure(HttpServletResponse response, int status, String reason, String message) throws IOException {
        String out = message == null ? "" : message.replace("\\", "\\\\").replace("\"", "\\\"");
        response.setStatus(status);
        response.setContentType("application/json;charset=UTF-8");
        response.setCharacterEncoding("UTF-8");
        response.getWriter().write("{\"code\":" + status + ",\"reason\":\"" + reason + "\",\"message\":\"" + out + "\",\"data\":null}");
    }

    /** Filter 阶段尚未经过 LangInterceptor，按请求头临时建立语言上下文后翻译 */
    private String translateForRequest(String text, HttpServletRequest request) {
        String lang = request.getHeader(com.erp.config.LangInterceptor.HEADER);
        String previous = com.erp.config.LangContext.get();
        com.erp.config.LangContext.set(lang);
        try {
            String out = messageTranslator.translate(text);
            return (out == null || out.isBlank()) ? text : out;
        } finally {
            if (previous == null) com.erp.config.LangContext.clear();
            else com.erp.config.LangContext.set(previous);
        }
    }
}
