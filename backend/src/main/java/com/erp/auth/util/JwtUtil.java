package com.erp.auth.util;

import io.jsonwebtoken.Claims;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import javax.crypto.SecretKey;
import java.nio.charset.StandardCharsets;
import java.util.Date;

@Component
public class JwtUtil {

    /** 密钥统一由 JwtSecretProvider 解析（环境变量 > 密钥文件 > 自动生成），避免多处取值不一致 */
    private final JwtSecretProvider secretProvider;

    private final long expiration;

    /**
     * 本实例标识（erp.instance-id / ERP_INSTANCE_ID）。
     * 同机多实例部署时每个实例配不同值（如 company-a/b/c）并写进令牌；
     * 校验不匹配即 401，避免某天密钥配成一样/令牌被复制时 A 实例令牌进 B 实例。
     * 留空 = 不启用该校验（保持旧部署行为）。
     */
    private final String instanceId;

    public JwtUtil(JwtSecretProvider secretProvider,
                   @Value("${erp.jwt.expiration}") long expiration,
                   @Value("${erp.instance-id:}") String instanceId) {
        this.secretProvider = secretProvider;
        this.expiration = expiration;
        this.instanceId = instanceId;
    }

    private SecretKey getKey() {
        return Keys.hmacShaKeyFor(secretProvider.getSecret().getBytes(StandardCharsets.UTF_8));
    }

    private io.jsonwebtoken.JwtBuilder withInstance(io.jsonwebtoken.JwtBuilder builder) {
        if (instanceId != null && !instanceId.isBlank()) {
            builder.claim("instanceId", instanceId);
        }
        return builder;
    }

    public String generateToken(Long userId, String username) {
        return withInstance(Jwts.builder()
                .subject(String.valueOf(userId))
                .claim("username", username))
                .issuedAt(new Date())
                .expiration(new Date(System.currentTimeMillis() + expiration))
                .signWith(getKey())
                .compact();
    }

    /**
     * 登录后的账号令牌：sub=平台账号 ID，access=本次校验通过的公司列表
     * （accountId/tenantId/tenantUserId/tenantCode/tenantName/adminInTenant）。
     * 一个登录可能命中多个平台账号（同名不同公司），选择公司时以 access 为准。
     */
    public String generateAccountToken(Long primaryAccountId, String username, java.util.List<java.util.Map<String, Object>> access) {
        return withInstance(Jwts.builder()
                .subject(String.valueOf(primaryAccountId))
                .claim("username", username)
                .claim("access", access))
                .issuedAt(new Date())
                .expiration(new Date(System.currentTimeMillis() + expiration))
                .signWith(getKey())
                .compact();
    }

    @SuppressWarnings("unchecked")
    public java.util.List<java.util.Map<String, Object>> parseAccess(String token) {
        try {
            Claims claims = Jwts.parser().verifyWith(getKey()).build().parseSignedClaims(token).getPayload();
            Object access = claims.get("access");
            return access instanceof java.util.List<?> list
                    ? (java.util.List<java.util.Map<String, Object>>) list : java.util.List.of();
        } catch (Exception e) {
            return java.util.List.of();
        }
    }

    public String generateTokenWithTenant(Long userId, String username, Long tenantId) {
        return generateTenantToken(userId, username, tenantId, null);
    }

    /**
     * 租户令牌：sub=公司内用户 ID（业务外键用），tenantId=当前公司；
     * accountId=该用户所属的平台账号 ID（切换公司时按它查成员关系，防止把公司内用户 ID 误当平台账号 ID）。
     */
    public String generateTenantToken(Long userId, String username, Long tenantId, Long accountId) {
        io.jsonwebtoken.JwtBuilder builder = Jwts.builder()
                .subject(String.valueOf(userId))
                .claim("username", username)
                .claim("tenantId", tenantId);
        if (accountId != null) {
            builder.claim("accountId", accountId);
        }
        return withInstance(builder)
                .issuedAt(new Date())
                .expiration(new Date(System.currentTimeMillis() + expiration))
                .signWith(getKey())
                .compact();
    }

    /**
     * 小楷独立版 token（FEAT-KAI-STANDALONE-001）：
     * 带 scope=kai-standalone 标记，与主系统 token 严格隔离——
     * 独立 token 只能访问 /api/kai-standalone/**，访问主系统一律 401（AuthInterceptor 拦）。
     */
    public String generateKaiToken(Long userId, String username) {
        return withInstance(Jwts.builder()
                .subject(String.valueOf(userId))
                .claim("username", username)
                .claim("scope", "kai-standalone"))
                .issuedAt(new Date())
                .expiration(new Date(System.currentTimeMillis() + expiration))
                .signWith(getKey())
                .compact();
    }

    /**
     * 令牌是否属于本实例。
     * 本实例未配置 instance-id → 一律放行（保持旧行为）；
     * 已配置 → 令牌必须带同名 instanceId（升级前签发的旧令牌会因此 401，需重新登录一次）。
     * 令牌签名非法时抛出 JwtException，由调用方按 401 处理。
     */
    public boolean isInstanceTokenMatch(String token) {
        if (instanceId == null || instanceId.isBlank()) return true;
        Claims claims = Jwts.parser().verifyWith(getKey()).build().parseSignedClaims(token).getPayload();
        return instanceId.equals(claims.get("instanceId", String.class));
    }

    /** 读 token 的 scope 标记；主系统 token 无该 claim，返回 null。 */
    public String parseScope(String token) {
        Claims claims = Jwts.parser().verifyWith(getKey()).build().parseSignedClaims(token).getPayload();
        return claims.get("scope", String.class);
    }

    public Long parseUserId(String token) {
        Claims claims = Jwts.parser().verifyWith(getKey()).build().parseSignedClaims(token).getPayload();
        return Long.parseLong(claims.getSubject());
    }

    public String parseUsername(String token) {
        Claims claims = Jwts.parser().verifyWith(getKey()).build().parseSignedClaims(token).getPayload();
        return claims.get("username", String.class);
    }

    public Long parseTenantId(String token) {
        Claims claims = Jwts.parser().verifyWith(getKey()).build().parseSignedClaims(token).getPayload();
        Object tenantId = claims.get("tenantId");
        if (tenantId == null) {
            return null;
        }
        if (tenantId instanceof Number) {
            return ((Number) tenantId).longValue();
        }
        return Long.parseLong(tenantId.toString());
    }

    /** 读租户令牌里的平台账号 ID（accountId claim）；账号令牌/历史令牌返回 null */
    public Long parseAccountId(String token) {
        try {
            Claims claims = Jwts.parser().verifyWith(getKey()).build().parseSignedClaims(token).getPayload();
            Object v = claims.get("accountId");
            if (v == null) return null;
            if (v instanceof Number n) return n.longValue();
            return Long.parseLong(v.toString());
        } catch (Exception e) {
            return null;
        }
    }
}
