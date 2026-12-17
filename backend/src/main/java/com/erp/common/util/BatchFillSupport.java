package com.erp.common.util;

import java.util.Collection;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Function;

/**
 * 列表/详情显示字段批量回填辅助：按主键集合一次查出关联实体建立 Map，替代逐行 getById 的 N+1。
 * 口径：查不到或 ID 为空时保持原值不动（与原先逐条回填的“查到才赋值”一致）。
 */
public final class BatchFillSupport {

    private BatchFillSupport() {}

    /** 收集行集合中非空的 ID（去重） */
    public static <T, K> Set<K> ids(Collection<T> rows, Function<T, K> idGetter) {
        if (rows == null || rows.isEmpty()) return Collections.emptySet();
        Set<K> ids = new HashSet<>();
        for (T row : rows) {
            if (row == null) continue;
            K id = idGetter.apply(row);
            if (id != null) ids.add(id);
        }
        return ids;
    }

    /** 按 ID 集合加载实体并转为 Map（idGetter 取实体主键） */
    public static <K, V> Map<K, V> mapByIds(Collection<K> ids,
                                            Function<Collection<K>, Collection<V>> loader,
                                            Function<V, K> idGetter) {
        if (ids == null || ids.isEmpty()) return Collections.emptyMap();
        Collection<V> list = loader.apply(ids);
        if (list == null || list.isEmpty()) return Collections.emptyMap();
        Map<K, V> map = new HashMap<>();
        for (V v : list) {
            if (v == null) continue;
            K id = idGetter.apply(v);
            if (id != null) map.putIfAbsent(id, v);
        }
        return map;
    }

    /** 按单个实体 ID 取值（Map 查不到返回 null） */
    public static <K, V> V get(Map<K, V> map, K id) {
        return (map == null || id == null) ? null : map.get(id);
    }

    /** 列表为空判断 */
    public static boolean isEmpty(List<?> list) {
        return list == null || list.isEmpty();
    }
}
