package com.erp.config;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.core.env.Environment;
import org.springframework.stereotype.Component;

import java.util.ArrayList;
import java.util.List;

/**
 * 同机多实例隔离自检（2026-12-23）。
 *
 * <p>背景：三家公司共用一台服务器时，同一台机器上跑三套 ERP 实例
 * （各自独立后端端口 + 平台库 + 业务库 + 上传目录 + Redis 库 + JWT 密钥 + 实例ID）。
 * 只要有一项仍用默认值，两家公司就可能串数据/串附件/串缓存。</p>
 *
 * <p>启动行为：</p>
 * <ul>
 *   <li>每次启动固定打印一条 [实例隔离] 日志：实例ID、业务库、平台库、上传目录、Redis 库、JWT 密钥来源、知识库目录，供部署核对；</li>
 *   <li>ERP_STRICT_ISOLATION=true 时，ERP_INSTANCE_ID / ERP_UPLOAD_PATH / ERP_REDIS_DATABASE /
 *       （ERP_JWT_SECRET 或 ERP_JWT_SECRET_FILE）必须显式配置，缺任意一项直接拒绝启动并列出缺失项。</li>
 * </ul>
 * <p>默认 ERP_STRICT_ISOLATION=false：旧部署（未配这些项）行为完全不变。</p>
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class InstanceIsolationGuard implements ApplicationRunner {

    private final Environment env;

    @Value("${erp.instance-id:}")
    private String instanceId;

    @Value("${erp.strict-isolation:false}")
    private boolean strictIsolation;

    @Value("${erp.upload.path:}")
    private String uploadPath;

    @Value("${erp.knowledge-dir:}")
    private String knowledgeDir;

    @Override
    public void run(ApplicationArguments args) {
        String dbUrl = env.getProperty("ERP_DB_URL", env.getProperty("spring.datasource.url", ""));
        String platformUrl = env.getProperty("ERP_PLATFORM_DB_URL", env.getProperty("erp.datasource.platform.url", ""));
        String redisDb = env.getProperty("ERP_REDIS_DATABASE", env.getProperty("spring.redis.database", "0"));
        String jwtSecret = env.getProperty("ERP_JWT_SECRET", "");
        String jwtSecretFile = env.getProperty("ERP_JWT_SECRET_FILE", "");

        log.info("[实例隔离] instanceId={} db={} platformDb={} uploadPath={} redisDatabase={} jwtSource={} knowledgeDir={} strictIsolation={}",
                blank(instanceId) ? "(未配置)" : instanceId,
                maskUrl(dbUrl),
                maskUrl(platformUrl),
                uploadPath,
                redisDb,
                !blank(jwtSecret) ? "env:ERP_JWT_SECRET" : ("file:" + (blank(jwtSecretFile) ? "(默认工作目录)" : jwtSecretFile)),
                knowledgeDir,
                strictIsolation);

        if (!strictIsolation) {
            return;
        }

        List<String> missing = new ArrayList<>();
        if (blank(env.getProperty("ERP_INSTANCE_ID"))) missing.add("ERP_INSTANCE_ID");
        if (blank(env.getProperty("ERP_UPLOAD_PATH"))) missing.add("ERP_UPLOAD_PATH");
        if (blank(env.getProperty("ERP_REDIS_DATABASE"))) missing.add("ERP_REDIS_DATABASE");
        if (blank(jwtSecret) && blank(env.getProperty("ERP_JWT_SECRET_FILE"))) {
            missing.add("ERP_JWT_SECRET 或 ERP_JWT_SECRET_FILE");
        }
        if (!missing.isEmpty()) {
            String msg = "[实例隔离] 严格模式拒绝启动，以下实例级配置未显式设置: " + String.join(", ", missing);
            log.error(msg);
            throw new IllegalStateException(msg);
        }
        log.info("[实例隔离] 严格模式检查通过");
    }

    private static boolean blank(String s) {
        return s == null || s.isBlank();
    }

    private static String maskUrl(String url) {
        if (url == null) return "";
        return url.replaceAll("(?i)(password=)[^&;]+", "$1***");
    }
}
