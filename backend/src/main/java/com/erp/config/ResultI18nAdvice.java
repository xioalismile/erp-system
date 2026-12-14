package com.erp.config;

import com.erp.common.Result;
import lombok.RequiredArgsConstructor;
import org.springframework.core.MethodParameter;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.http.MediaType;
import org.springframework.http.converter.HttpMessageConverter;
import org.springframework.http.server.ServerHttpRequest;
import org.springframework.http.server.ServerHttpResponse;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.servlet.mvc.method.annotation.ResponseBodyAdvice;

/**
 * 统一 Result 响应出口翻译：所有 /api 返回的 message（成功提示、业务异常、参数校验）
 * 按请求语言输出。只改 message 文本，不改 code/data。
 */
@Order(Ordered.LOWEST_PRECEDENCE)
@RestControllerAdvice
@RequiredArgsConstructor
public class ResultI18nAdvice implements ResponseBodyAdvice<Object> {

    private final MessageTranslator messageTranslator;

    @Override
    public boolean supports(MethodParameter returnType, Class<? extends HttpMessageConverter<?>> converterType) {
        return Result.class.isAssignableFrom(returnType.getParameterType());
    }

    @Override
    public Object beforeBodyWrite(Object body, MethodParameter returnType, MediaType selectedContentType,
                                  Class<? extends HttpMessageConverter<?>> selectedConverterType,
                                  ServerHttpRequest request, ServerHttpResponse response) {
        if (body instanceof Result<?> result && result.getMessage() != null) {
            try {
                result.setMessage(messageTranslator.translate(result.getMessage()));
            } catch (Exception ignored) {
                // 翻译失败保持原文，绝不影响接口结果
            }
        }
        return body;
    }
}
