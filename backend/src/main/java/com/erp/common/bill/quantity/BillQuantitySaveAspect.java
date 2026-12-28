package com.erp.common.bill.quantity;

import lombok.extern.slf4j.Slf4j;
import org.aspectj.lang.JoinPoint;
import org.aspectj.lang.annotation.AfterReturning;
import org.aspectj.lang.annotation.Aspect;
import org.springframework.stereotype.Component;

/**
 * 所有单据「保存明细」入口的统一后置钩子：草稿/明细变化也实时重算上游源单的数量台账，
 * 避免只在审核时才更新（用户已定：草稿、待审核同样占用可下推数量）。
 */
@Slf4j
@Aspect
@Component
public class BillQuantitySaveAspect {

    @AfterReturning("execution(* com.erp..*.save*WithItems(..))")
    public void afterSaveWithItems(JoinPoint jp) {
        Object[] args = jp.getArgs();
        if (args == null || args.length == 0 || args[0] == null) return;
        BillQuantityHooks.afterSaveEntity(args[0]);
    }
}
