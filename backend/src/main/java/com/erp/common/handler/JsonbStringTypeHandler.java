package com.erp.common.handler;

import org.apache.ibatis.type.BaseTypeHandler;
import org.apache.ibatis.type.JdbcType;

import java.sql.CallableStatement;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Types;

/**
 * PostgreSQL jsonb 列 ↔ Java String（JSON 文本）映射。
 *
 * 为什么需要：业务的 ext_data 快照列按设计是 jsonb，但实体字段是 String（JSON 文本，
 * 由自定义字段同步维护）。PG 驱动默认按 varchar 绑定参数，写 jsonb 列会报
 * "字段 ext_data 的类型为 jsonb, 但表达式的类型为 character varying"。
 * 用 Types.OTHER 让服务端按 unknown 参数接收，由 PostgreSQL 隐式转为 jsonb。
 *
 * 现有 JacksonTypeHandler 只适用于「对象 ↔ jsonb」；String 字段用它会被二次序列化
 * （写进去变成 JSON 字符串字面量，->>'key' 取不到值），所以单列显式挂本 handler。
 */
public class JsonbStringTypeHandler extends BaseTypeHandler<String> {

    @Override
    public void setNonNullParameter(PreparedStatement ps, int i, String parameter, JdbcType jdbcType) throws SQLException {
        ps.setObject(i, parameter, Types.OTHER);
    }

    @Override
    public String getNullableResult(ResultSet rs, String columnName) throws SQLException {
        return rs.getString(columnName);
    }

    @Override
    public String getNullableResult(ResultSet rs, int columnIndex) throws SQLException {
        return rs.getString(columnIndex);
    }

    @Override
    public String getNullableResult(CallableStatement cs, int columnIndex) throws SQLException {
        return cs.getString(columnIndex);
    }
}
