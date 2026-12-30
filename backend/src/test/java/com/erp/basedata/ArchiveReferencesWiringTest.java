package com.erp.basedata;

import com.erp.basedata.support.ArchiveReferences;
import org.junit.jupiter.api.Test;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.jdbc.core.JdbcTemplate;

import java.util.List;

import static org.mockito.Mockito.*;

/** 与 TenantDataSourceConfig 的三个同类型 bean 一致，不实际连接数据库。 */
class ArchiveReferencesWiringTest {
    @Test void checksUseTheCurrentTenantEvenWithThreeJdbcTemplates() {
        var tenant = mock(JdbcTemplate.class);
        var direct = mock(JdbcTemplate.class);
        var platform = mock(JdbcTemplate.class);
        try (var context = new AnnotationConfigApplicationContext()) {
            context.registerBean("businessJdbcTemplate", JdbcTemplate.class, () -> direct);
            context.registerBean("platformJdbcTemplate", JdbcTemplate.class, () -> platform);
            context.registerBean("jdbcTemplate", JdbcTemplate.class, () -> tenant);
            context.register(ArchiveReferences.class);
            context.refresh();
            when(tenant.queryForList(contains("unit_of_measure"), eq(String.class), eq(17L)))
                    .thenReturn(List.of("启用"));
            context.getBean(ArchiveReferences.class).checkAssignment(ArchiveReferences.Kind.UNIT, 17L, null);
            verify(tenant).queryForList(contains("unit_of_measure"), eq(String.class), eq(17L));
            verifyNoInteractions(direct, platform);
        }
    }
}
