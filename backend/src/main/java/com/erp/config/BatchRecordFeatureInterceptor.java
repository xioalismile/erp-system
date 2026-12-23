package com.erp.config;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.HandlerInterceptor;

import java.io.IOException;

/**
 * 批记录功能总开关（2026-12-23，按客户开放范围）。
 *
 * <p>erp.features.batch-record-enabled=false（环境变量 ERP_BATCH_RECORD_ENABLED=false）时，
 * 所有 ERP 内置批记录相关接口统一返回“该功能未开放”，防止菜单隐藏后仍可通过接口直接访问。
 * 默认 true：旧部署与其它客户行为完全不变。</p>
 *
 * <p>同时拦截的还有独立批记录系统在小程序 H5 的代理路径不由本服务处理；
 * 独立批记录服务（batch-record-system）由部署侧决定是否启动。</p>
 */
@Component
@RequiredArgsConstructor
public class BatchRecordFeatureInterceptor implements HandlerInterceptor {

    private final MessageTranslator messageTranslator;

    @Value("${erp.features.batch-record-enabled:true}")
    private boolean batchRecordEnabled;

    @Override
    public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) throws IOException {
        if (batchRecordEnabled) return true;
        String msg = messageTranslator.translate("该功能未开放");
        if (msg == null || msg.isBlank()) msg = "该功能未开放";
        String out = msg.replace("\\", "\\\\").replace("\"", "\\\"");
        response.setStatus(HttpServletResponse.SC_OK);
        response.setContentType("application/json;charset=UTF-8");
        response.setCharacterEncoding("UTF-8");
        response.getWriter().write("{\"code\":404,\"message\":\"" + out + "\",\"data\":null}");
        return false;
    }
}
