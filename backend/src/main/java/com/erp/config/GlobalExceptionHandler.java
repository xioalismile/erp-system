package com.erp.config;

import com.erp.common.Result;
import lombok.extern.slf4j.Slf4j;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.validation.BindException;
import org.springframework.validation.FieldError;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.MissingServletRequestParameterException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;

import jakarta.validation.ConstraintViolation;
import jakarta.validation.ConstraintViolationException;
import java.sql.SQLException;
import java.util.stream.Collectors;

@Slf4j
@RestControllerAdvice
public class GlobalExceptionHandler {

    /** 统一兜底文案：面向业务用户，不暴露技术细节 */
    private static final String DEFAULT_USER_ERROR = "操作未成功，请稍后重试；如仍失败请联系管理员";
    private static final String SYSTEM_BUSY_ERROR = "系统繁忙，操作未成功，请稍后重试；如仍失败请联系管理员";

    /** 夹带技术细节的异常消息清洗：只保留异常前的业务前缀；原文只进日志，不返回前端 */
    public static String toUserMessage(String raw, String fallback) {
        if (raw == null || raw.isBlank()) return fallback;
        String t = raw.trim();
        // 去掉 Java 类型名等括号技术片段（保留中文括注）
        t = t.replaceAll("\\[[A-Z][A-Za-z0-9_$.]{1,40}\\]", "").trim();
        // 中文前缀 + 英文尾巴（如 "触发采集失败: Connection refused"）：只保留中文前缀，英文细节进日志
        for (int i = t.length() - 1; i >= 0; i--) {
            char c = t.charAt(i);
            if (c == ':' || c == '：') {
                String tail = t.substring(i + 1).trim();
                String head = t.substring(0, i).trim();
                if (head.length() >= 2 && containsCjk(head) && tail.matches("^[A-Za-z][A-Za-z0-9 _.,'()/\\-]{2,}$")) {
                    t = head;
                }
                break;
            }
        }
        String[] techMarkers = {
                "java.", "javax.", "jakarta.", "org.springframework", "org.postgresql",
                "com.erp.", "PSQLException", "SQLException", "DataIntegrityViolationException",
                "Exception:", "ERROR:", "Detail:", "BadSqlGrammar", "PreparedStatementCallback",
                "syntax error", "duplicate key", "null value", "violates ", "column \"",
                "relation \"", "错误:", "关系 \"", "字段 \"", "违反", "语法错误",
                "Request failed with status code", "Cannot ", "Failed to ", "Network Error"
        };
        int cut = -1;
        for (String m : techMarkers) {
            int i = t.indexOf(m);
            if (i >= 0 && (cut < 0 || i < cut)) cut = i;
        }
        if (cut >= 0) {
            String head = t.substring(0, cut).trim();
            head = head.replaceAll("[（(：:;；,，\\-\\s]+$", "").trim();
            if (head.length() >= 2 && containsCjk(head)) return head + "，请稍后重试";
            return fallback;
        }
        if (!containsCjk(t)) return fallback;
        return t;
    }

    private static boolean containsCjk(String s) {
        if (s == null) return false;
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c >= 0x4E00 && c <= 0x9FFF) return true;
        }
        return false;
    }

    @ExceptionHandler(BusinessException.class)
    public Result<?> handleBusiness(BusinessException e) {
        String raw = e.getMessage();
        String userMsg = toUserMessage(raw, DEFAULT_USER_ERROR);
        log.warn("业务异常: {}", raw);
        return Result.error(e.getCode(), userMsg);
    }

    /**
     * 参数校验失败 ( @Valid / @Validated )
     */
    @ExceptionHandler(MethodArgumentNotValidException.class)
    public Result<?> handleValidation(MethodArgumentNotValidException e) {
        String msg = e.getBindingResult().getFieldErrors().stream()
                .map(FieldError::getDefaultMessage)
                .collect(Collectors.joining("；"));
        log.warn("参数校验失败: {}", msg);
        return Result.error(400, toUserMessage(msg, "提交内容有误，请检查填写项后重试"));
    }

    @ExceptionHandler(BindException.class)
    public Result<?> handleBind(BindException e) {
        String msg = e.getBindingResult().getFieldErrors().stream()
                .map(FieldError::getDefaultMessage)
                .collect(Collectors.joining("；"));
        log.warn("参数绑定失败: {}", msg);
        return Result.error(400, toUserMessage(msg, "提交内容有误，请检查填写项后重试"));
    }

    @ExceptionHandler(ConstraintViolationException.class)
    public Result<?> handleConstraintViolation(ConstraintViolationException e) {
        String msg = e.getConstraintViolations().stream()
                .map(ConstraintViolation::getMessage)
                .collect(Collectors.joining("；"));
        log.warn("约束校验失败: {}", msg);
        return Result.error(400, toUserMessage(msg, "提交内容有误，请检查填写项后重试"));
    }

    /**
     * 请求体缺失或JSON格式错误
     */
    @ExceptionHandler(HttpMessageNotReadableException.class)
    public Result<?> handleNotReadable(HttpMessageNotReadableException e) {
        log.warn("请求体解析失败: {}", e.getMessage());
        return Result.error(400, "提交的数据格式有误，请检查后重试");
    }

    /**
     * 缺少必填请求参数
     */
    @ExceptionHandler(MissingServletRequestParameterException.class)
    public Result<?> handleMissingParam(MissingServletRequestParameterException e) {
        log.warn("缺少请求参数: {}", e.getParameterName());
        return Result.error(400, "必填项缺失，请完善后再提交");
    }

    /**
     * 参数类型不匹配
     */
    @ExceptionHandler(MethodArgumentTypeMismatchException.class)
    public Result<?> handleTypeMismatch(MethodArgumentTypeMismatchException e) {
        log.warn("参数类型不匹配: {}", e.getMessage());
        // 类型名/入参值属技术细节，只进日志，不返回给用户
        return Result.error(400, "填写格式不正确，请检查后重试");
    }

    /**
     * 数据库完整性约束违反（外键、唯一键、非空约束等）
     */
    @ExceptionHandler(DataIntegrityViolationException.class)
    public Result<?> handleDataIntegrity(DataIntegrityViolationException e) {
        String rootMsg = getRootMessage(e);
        log.warn("数据完整性约束违反: {}", rootMsg);
        String tip = friendlyDataError(e);
        return Result.error(400, tip != null ? tip : "保存失败，请检查填写内容是否完整后重试");
    }

    /**
     * 数据库完整性约束错误 → 用户看得懂的中文提示（2026-09-21 抽出为公共方法）。
     * 供本处理器与"导入逐行落库"等自行捕获异常的链路复用；返回 null 表示无法判定，由调用方兜底。
     * 同时兼容 PostgreSQL 的英文与中文报错文案（121 生产库 lc_messages 为中文）。
     */
    public static String friendlyDataError(Throwable e) {
        String rootMsg = getRootMessage(e);
        if (rootMsg == null) {
            return null;
        }
        if (rootMsg.contains("null") || rootMsg.contains("NOT NULL") || rootMsg.contains("非空约束")) {
            return "必填项未填写完整，请检查后重新提交";
        }
        if (rootMsg.contains("duplicate") || rootMsg.contains("Duplicate") || rootMsg.contains("unique")
                || rootMsg.contains("Unique") || rootMsg.contains("唯一约束") || rootMsg.contains("重复键")) {
            return "数据重复：该记录已存在（编码或名称冲突），请修改后重试";
        }
        if (rootMsg.contains("foreign key") || rootMsg.contains("foreign_key")
                || rootMsg.contains("referenced") || rootMsg.contains("外键约束")) {
            return "关联的数据不存在，请检查关联项后重试";
        }
        return null;
    }

    private static String truncate(String s, int max) {
        if (s == null) return "";
        if (s.length() <= max) return s;
        return s.substring(0, max) + "...";
    }

    private static String extractColumn(String msg) {
        if (msg == null) return null;
        java.util.regex.Pattern p1 = java.util.regex.Pattern.compile("column \"([^\"]+)\"");
        java.util.regex.Matcher m1 = p1.matcher(msg);
        if (m1.find()) return m1.group(1);
        // 中文文案：字段 "currency_id" 的 null 值违反非空约束
        java.util.regex.Pattern p1c = java.util.regex.Pattern.compile("字段 \"([^\"]+)\"");
        java.util.regex.Matcher m1c = p1c.matcher(msg);
        if (m1c.find()) return m1c.group(1);
        java.util.regex.Pattern p2 = java.util.regex.Pattern.compile("Key \\(([^)]+)\\)");
        java.util.regex.Matcher m2 = p2.matcher(msg);
        if (m2.find()) return m2.group(1);
        // 中文文案：详细：键值对(assigned_sales_id)=(0)没有在表"employee"中出现
        java.util.regex.Pattern p2c = java.util.regex.Pattern.compile("键值对\\s*\\(([^)]+)\\)");
        java.util.regex.Matcher m2c = p2c.matcher(msg);
        if (m2c.find()) return m2c.group(1);
        return null;
    }

    private static String extractReferencedTable(String msg) {
        if (msg == null) return null;
        java.util.regex.Pattern p = java.util.regex.Pattern.compile("in table \"([^\"]+)\"");
        java.util.regex.Matcher m = p.matcher(msg);
        String last = null;
        while (m.find()) last = m.group(1);
        if (last != null) return last;
        // 中文文案：没有在表"employee"中出现
        java.util.regex.Pattern pc = java.util.regex.Pattern.compile("在表\\s*\"([^\"]+)\"");
        java.util.regex.Matcher mc = pc.matcher(msg);
        while (mc.find()) last = mc.group(1);
        return last;
    }

    private static String extractFkValue(String msg) {
        if (msg == null) return null;
        java.util.regex.Pattern p = java.util.regex.Pattern.compile("=\\(([^)]+)\\)");
        java.util.regex.Matcher m = p.matcher(msg);
        if (m.find()) return m.group(1);
        return null;
    }

    /**
     * SQL异常
     */
    @ExceptionHandler(SQLException.class)
    public Result<?> handleSql(SQLException e) {
        log.error("SQL异常: SQLState={}, errorCode={}", e.getSQLState(), e.getErrorCode(), e);
        String msg = e.getMessage();
        if (msg != null && msg.contains("null value")) {
            return Result.error(400, "必填项未填写完整，请检查后重新提交");
        }
        if (msg != null && (msg.contains("duplicate key") || msg.contains("unique constraint"))) {
            return Result.error(400, "数据重复：该记录已存在（编码或名称冲突），请修改后重试");
        }
        return Result.error(400, DEFAULT_USER_ERROR);
    }

    /**
     * 非法参数
     */
    @ExceptionHandler(IllegalArgumentException.class)
    public Result<?> handleIllegalArg(IllegalArgumentException e) {
        log.warn("非法参数: {}", e.getMessage());
        return Result.error(400, toUserMessage(e.getMessage(), "输入内容不正确，请检查后重试"));
    }

    /**
     * 空指针异常
     */
    @ExceptionHandler(NullPointerException.class)
    public Result<?> handleNullPointer(NullPointerException e) {
        log.error("空指针异常", e);
        return Result.error(400, "操作未成功，请检查填写内容是否完整后重试");
    }

    /**
     * 其他未捕获异常 - 保留原始错误消息给前端（不带堆栈），避免用笼统的"关联数据不存在"掩盖真实原因
     */
    @ExceptionHandler(Exception.class)
    public Result<?> handleException(Exception e) {
        log.error("系统异常", e);
        // 未知异常的技术信息只进日志；返回给用户的是清洗后的业务可读文案（纯技术内容统一兜底）
        String userMsg = toUserMessage(e.getMessage(), SYSTEM_BUSY_ERROR);
        if (userMsg.contains("不存在") || userMsg.contains("未找到") || userMsg.contains("不足")
                || userMsg.contains("为空") || userMsg.contains("必填")) {
            return Result.error(400, userMsg);
        }
        return Result.error(500, userMsg);
    }

    /**
     * 提取异常链最底层的错误消息
     */
    private static String getRootMessage(Throwable e) {
        Throwable current = e;
        while (current.getCause() != null && current.getCause() != current) {
            current = current.getCause();
        }
        return current.getMessage() != null ? current.getMessage() : e.getMessage();
    }
}
