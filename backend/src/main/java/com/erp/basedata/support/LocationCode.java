package com.erp.basedata.support;

import com.baomidou.mybatisplus.core.toolkit.IdWorker;
import com.erp.basedata.entity.Location;
import java.util.Locale;

/** 货位没有用户编号规则。新建时保留已有货架标签，空码使用系统内部号。 */
public final class LocationCode {
    private LocationCode() {}

    public static void assignIfMissing(Location location) {
        location.setBinCode(valueOrGenerate(location.getBinCode()));
    }

    public static String valueOrGenerate(String code) {
        if (code != null && !code.isBlank()) return code;
        return "HW" + Long.toString(IdWorker.getId(), 36).toUpperCase(Locale.ROOT);
    }
}
