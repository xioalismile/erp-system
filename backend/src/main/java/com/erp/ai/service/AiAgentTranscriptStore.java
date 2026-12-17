package com.erp.ai.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 小楷 Agent 完整消息轨迹存储（按 DeepSeek/OpenAI chat messages 原样保存与回放）。
 *
 * <p>与 {@link AiChatHistoryStore}（仅用于前端历史会话展示的 user/assistant 文本）分开：
 * 本表按真实 Agent 消息顺序保存 system/user/assistant/tool 的完整结构，
 * 包括 assistant 的 reasoning_content、tool_calls，tool 的 tool_call_id/content，
 * 下一轮请求原样回传给模型，保证多轮工具调用上下文不丢失。
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class AiAgentTranscriptStore {

    private final JdbcTemplate jdbcTemplate;
    private final Set<String> ensured = ConcurrentHashMap.newKeySet();
    private final ObjectMapper mapper = new ObjectMapper();

    private static final String DDL = """
            CREATE TABLE IF NOT EXISTS ai_agent_transcript (
                id                BIGSERIAL PRIMARY KEY,
                session_id        VARCHAR(128) NOT NULL,
                user_id           BIGINT,
                role              VARCHAR(16)  NOT NULL,
                content           TEXT,
                reasoning_content TEXT,
                tool_calls        TEXT,
                tool_call_id      VARCHAR(128),
                name              VARCHAR(128),
                message_json      TEXT,
                attachments_json  TEXT,
                created_at        TIMESTAMP    DEFAULT CURRENT_TIMESTAMP
            )
            """;

    private static final String IDX =
            "CREATE INDEX IF NOT EXISTS idx_ai_agent_transcript_sess ON ai_agent_transcript(session_id, user_id, id)";

    /** 追加一条模型消息（完整结构）；attachmentsJson 仅用于 user 消息保存本轮附件元数据。 */
    public void appendMessage(String sessionId, Long userId, Map<String, Object> message, String attachmentsJson) {
        if (sessionId == null || sessionId.isBlank() || message == null) return;
        try {
            ensureTable();
            String role = message.get("role") == null ? "" : String.valueOf(message.get("role"));
            Object contentObj = message.get("content");
            String content = contentObj == null ? null
                    : (contentObj instanceof String s ? s : mapper.writeValueAsString(contentObj));
            String reasoning = message.get("reasoning_content") == null ? null
                    : String.valueOf(message.get("reasoning_content"));
            String toolCalls = message.get("tool_calls") == null ? null : mapper.writeValueAsString(message.get("tool_calls"));
            String toolCallId = message.get("tool_call_id") == null ? null : String.valueOf(message.get("tool_call_id"));
            String name = message.get("name") == null ? null : String.valueOf(message.get("name"));
            String json = mapper.writeValueAsString(message);
            jdbcTemplate.update("""
                            INSERT INTO ai_agent_transcript
                            (session_id, user_id, role, content, reasoning_content, tool_calls, tool_call_id, name, message_json, attachments_json)
                            VALUES (?,?,?,?,?,?,?,?,?,?)
                            """,
                    sessionId, userId, role, content, reasoning, toolCalls, toolCallId, name, json,
                    attachmentsJson == null || attachmentsJson.isBlank() ? null : attachmentsJson);
        } catch (Exception e) {
            log.warn("[AI轨迹] 写入消息失败 session={} role={}: {}", sessionId, message.get("role"), e.getMessage());
        }
    }

    /** 追加一条纯文本 assistant 消息（如确认执行结果/取消事实）。 */
    public void appendAssistantText(String sessionId, Long userId, String content) {
        Map<String, Object> msg = new LinkedHashMap<>();
        msg.put("role", "assistant");
        msg.put("content", content == null ? "" : content);
        appendMessage(sessionId, userId, msg, null);
    }

    /** 读取该会话完整消息轨迹（按写入顺序）。解析失败的行按列字段回退重建。 */
    @SuppressWarnings("unchecked")
    public List<Map<String, Object>> loadMessages(String sessionId, Long userId) {
        List<Map<String, Object>> out = new ArrayList<>();
        if (sessionId == null || sessionId.isBlank()) return out;
        try {
            ensureTable();
            String sql = userId == null
                    ? "SELECT role, content, reasoning_content, tool_calls, tool_call_id, name, message_json " +
                      "FROM ai_agent_transcript WHERE session_id = ? ORDER BY id ASC LIMIT 4000"
                    : "SELECT role, content, reasoning_content, tool_calls, tool_call_id, name, message_json " +
                      "FROM ai_agent_transcript WHERE session_id = ? AND user_id = ? ORDER BY id ASC LIMIT 4000";
            org.springframework.jdbc.core.RowCallbackHandler handler = rs -> {
                Map<String, Object> msg = null;
                String json = rs.getString("message_json");
                if (json != null && !json.isBlank()) {
                    try {
                        msg = mapper.readValue(json, LinkedHashMap.class);
                    } catch (Exception ignore) {
                        msg = null;
                    }
                }
                if (msg == null) {
                    msg = new LinkedHashMap<>();
                    msg.put("role", rs.getString("role"));
                    String content = rs.getString("content");
                    msg.put("content", content == null ? "" : content);
                    String rc = rs.getString("reasoning_content");
                    if (rc != null) msg.put("reasoning_content", rc);
                    String tc = rs.getString("tool_calls");
                    if (tc != null && !tc.isBlank()) {
                        try { msg.put("tool_calls", mapper.readValue(tc, List.class)); } catch (Exception ignore) {}
                    }
                    String tcid = rs.getString("tool_call_id");
                    if (tcid != null) msg.put("tool_call_id", tcid);
                    String name = rs.getString("name");
                    if (name != null) msg.put("name", name);
                }
                out.add(msg);
            };
            if (userId == null) jdbcTemplate.query(sql, handler, sessionId);
            else jdbcTemplate.query(sql, handler, sessionId, userId);
        } catch (Exception e) {
            log.warn("[AI轨迹] 读取消息失败 session={}: {}", sessionId, e.getMessage());
        }
        return out;
    }

    /** 读取本会话最近一次上传附件元数据（用于下一轮系统提示仍能识别“这份文件”）。 */
    @SuppressWarnings("unchecked")
    public Map<String, Object> loadLatestAttachments(String sessionId, Long userId) {
        if (sessionId == null || sessionId.isBlank()) return null;
        try {
            ensureTable();
            String sql = userId == null
                    ? "SELECT attachments_json FROM ai_agent_transcript WHERE session_id = ? AND attachments_json IS NOT NULL ORDER BY id DESC LIMIT 1"
                    : "SELECT attachments_json FROM ai_agent_transcript WHERE session_id = ? AND user_id = ? AND attachments_json IS NOT NULL ORDER BY id DESC LIMIT 1";
            List<String> rows = userId == null
                    ? jdbcTemplate.query(sql, (rs, i) -> rs.getString(1), sessionId)
                    : jdbcTemplate.query(sql, (rs, i) -> rs.getString(1), sessionId, userId);
            if (rows == null || rows.isEmpty() || rows.get(0) == null) return null;
            return mapper.readValue(rows.get(0), LinkedHashMap.class);
        } catch (Exception e) {
            log.warn("[AI轨迹] 读取附件元数据失败 session={}: {}", sessionId, e.getMessage());
            return null;
        }
    }

    public int deleteSession(Long userId, String sessionId) {
        if (userId == null || sessionId == null || sessionId.isBlank()) return 0;
        try {
            ensureTable();
            return jdbcTemplate.update(
                    "DELETE FROM ai_agent_transcript WHERE session_id = ? AND user_id = ?", sessionId, userId);
        } catch (Exception e) {
            log.warn("[AI轨迹] 删除会话失败 ({}): {}", sessionId, e.getMessage());
            return 0;
        }
    }

    private void ensureTable() {
        String db;
        try {
            db = jdbcTemplate.queryForObject("SELECT current_database()", String.class);
        } catch (Exception e) {
            db = "default";
        }
        if (db == null || db.isBlank()) db = "default";
        if (!ensured.add(db)) return;
        try {
            jdbcTemplate.execute(DDL);
            jdbcTemplate.execute(IDX);
        } catch (Exception e) {
            ensured.remove(db);
            throw e;
        }
    }
}
