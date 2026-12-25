package com.erp.permission.datascope;

import com.erp.common.scope.DataScopeResolver;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.HandlerInterceptor;

import java.util.List;

/**
 * 数据权限请求拦截器：
 * 1. 按请求路径设置当前受控对象，使各 Service 现有的 applyTo 自动叠加对象专属授权（指定部门/指定记录）；
 * 2. 对详情读取与单据写操作做单条记录范围校验（修改/删除/审核/反审核）。
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class DataScopeInterceptor implements HandlerInterceptor {

    private final DataScopeObjectRegistry registry;
    private final DataScopeGuard guard;

    @Override
    public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) {
        String path = request.getRequestURI();
        if (path == null || !path.startsWith("/api/")) return true;
        if ("OPTIONS".equalsIgnoreCase(request.getMethod())) return true;
        try {
            String objectCode = registry.resolveObjectByPath(path);
            if (objectCode == null) return true;

            String action = DataScopeObjectRegistry.ACTION_VIEW;
            Long recordId = null;
            String needAction = null;
            String method = request.getMethod();
            String prefix = registry.pathPrefixOf(objectCode);
            String rest = (prefix != null && path.startsWith(prefix)) ? path.substring(prefix.length()) : "";
            String[] rawSegs = rest.split("/");
            List<String> segs = new java.util.ArrayList<>();
            for (String s : rawSegs) if (s != null && !s.isBlank()) segs.add(s);

            if ("GET".equalsIgnoreCase(method)) {
                if (segs.size() == 1 && segs.get(0).matches("\\d+")) {
                    recordId = Long.valueOf(segs.get(0));
                    needAction = DataScopeObjectRegistry.ACTION_VIEW;
                }
            } else if ("DELETE".equalsIgnoreCase(method)) {
                if (segs.size() == 1 && segs.get(0).matches("\\d+")) {
                    recordId = Long.valueOf(segs.get(0));
                    needAction = DataScopeObjectRegistry.ACTION_DELETE;
                }
            } else if ("PUT".equalsIgnoreCase(method)) {
                if (segs.size() == 1 && segs.get(0).matches("\\d+")) {
                    recordId = Long.valueOf(segs.get(0));
                    needAction = DataScopeObjectRegistry.ACTION_EDIT;
                }
            } else if ("POST".equalsIgnoreCase(method)) {
                if (segs.size() == 2 && segs.get(1).matches("\\d+")) {
                    // enable/{id}、disable/{id}
                    recordId = Long.valueOf(segs.get(1));
                    needAction = DataScopeObjectRegistry.ACTION_EDIT;
                } else if (segs.size() == 2 && segs.get(0).matches("\\d+")) {
                    recordId = Long.valueOf(segs.get(0));
                    needAction = mapActionSegment(segs.get(1));
                }
            }

            DataScopeResolver.setCurrentObject(objectCode, action);
            if (needAction != null && recordId != null && !guard.isAdmin(request)) {
                if (!guard.canAccessRecord(request, objectCode, needAction, recordId)) {
                    String label = registry.labelOf(objectCode);
                    String actionLabel = actionLabel(needAction);
                    log.warn("[数据权限拦截] 拒绝 {} {}：user={}, object={}, action={}, id={}",
                            method, path, request.getAttribute("currentUsername"), objectCode, needAction, recordId);
                    writeDenied(response, label, actionLabel);
                    DataScopeResolver.clearCurrentObject();
                    return false;
                }
            }
            return true;
        } catch (Exception e) {
            log.warn("[数据权限拦截] 判定异常，放行: path={}, err={}", path, e.getMessage());
            return true;
        }
    }

    private String mapActionSegment(String seg) {
        if (seg == null) return null;
        if (seg.startsWith("push-to")) return DataScopeObjectRegistry.ACTION_EDIT;
        switch (seg) {
            case "submit":
                return DataScopeObjectRegistry.ACTION_EDIT;
            case "approve":
            case "audit":
            case "reject":
            case "close":
            case "close-order":
            case "void":
                return DataScopeObjectRegistry.ACTION_APPROVE;
            case "reverse-approve":
            case "unvoid":
            case "reopen":
                return DataScopeObjectRegistry.ACTION_UNAPPROVE;
            default:
                return null;
        }
    }

    private String actionLabel(String action) {
        switch (action) {
            case DataScopeObjectRegistry.ACTION_VIEW: return "查看";
            case DataScopeObjectRegistry.ACTION_EDIT: return "修改";
            case DataScopeObjectRegistry.ACTION_DELETE: return "删除";
            case DataScopeObjectRegistry.ACTION_APPROVE: return "审核";
            case DataScopeObjectRegistry.ACTION_UNAPPROVE: return "反审核";
            default: return action;
        }
    }

    private void writeDenied(HttpServletResponse response, String label, String actionLabel) {
        try {
            response.setStatus(403);
            response.setContentType("application/json;charset=UTF-8");
            String msg = "查看".equals(actionLabel)
                    ? "您没有查看该" + label + "的权限"
                    : "您没有权限操作该" + label;
            msg = msg.replace("\\", "\\\\").replace("\"", "\\\"");
            response.getWriter().write("{\"code\":403,\"message\":\"" + msg + "\",\"data\":null}");
            response.getWriter().flush();
        } catch (Exception e) {
            log.warn("[数据权限拦截] 写拒绝响应异常: {}", e.getMessage());
        }
    }

    @Override
    public void afterCompletion(HttpServletRequest request, HttpServletResponse response, Object handler, Exception ex) {
        DataScopeResolver.clearCurrentObject();
    }
}
