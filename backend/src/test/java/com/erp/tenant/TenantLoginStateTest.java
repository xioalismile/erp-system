package com.erp.tenant;
import com.erp.auth.util.JwtUtil;
import com.erp.config.MessageTranslator;
import io.jsonwebtoken.ExpiredJwtException;
import io.jsonwebtoken.MalformedJwtException;
import jakarta.servlet.FilterChain;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class TenantLoginStateTest {
    final JwtUtil jwt=mock(JwtUtil.class);
    final TenantContextResolver resolver=new TenantContextResolver(jwt,mock(JdbcTemplate.class), mock(TenantRoutingDataSource.class));
    final TenantContextFilter filter=new TenantContextFilter(resolver,mock(MessageTranslator.class));
    final FilterChain chain=mock(FilterChain.class);
    final MockHttpServletRequest req=new MockHttpServletRequest("GET","/api/finance/receipts");
    final MockHttpServletResponse res=new MockHttpServletResponse();
    void check(int status,String message) throws Exception {
        req.addHeader("Authorization","Bearer synthetic");
        filter.doFilter(req,res,chain);
        assertNull(TenantContextHolder.getTenantDbName());
        assertNull(TenantContextHolder.getTenantId());
        assertEquals(status,res.getStatus());
        if(status==200) verify(chain).doFilter(req,res);
        else {
            verifyNoInteractions(chain);
            assertTrue(res.getContentAsString().contains("\"code\":"+status));
            assertTrue(res.getContentAsString().contains(message));
        }
    }
    @Test void expiredLogin() throws Exception {
        when(jwt.parseTenantId("synthetic")).thenThrow(new ExpiredJwtException(null,null,"expired"));
        check(401,"登录已过期");
    }
    @Test void invalidLogin() throws Exception {
        when(jwt.parseTenantId("synthetic")).thenThrow(new MalformedJwtException("bad"));
        check(401,"重新登录");
    }
    @Test void tenantNotSelected() throws Exception {check(403,"选择公司");}
    @Test void tenantNotResolved() throws Exception {when(jwt.parseTenantId("synthetic")).thenReturn(12L);check(403,"租户上下文");}
    @Test void expiredContractIsDifferent() throws Exception {
        req.setAttribute(TenantContextResolver.TENANT_EXPIRED_ATTR,Boolean.TRUE); check(403,"到期");
    }
    @Test void tenantSelectionIsExempt() throws Exception {req.setRequestURI("/api/tenant/select");check(200,"");}
    @Test void resolvedAndCleared() throws Exception {TenantContextHolder.setTenantId(42L);TenantContextHolder.setTenantDbName("synthetic");check(200,"");}
}
