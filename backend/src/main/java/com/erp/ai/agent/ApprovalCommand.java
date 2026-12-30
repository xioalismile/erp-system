package com.erp.ai.agent;

import com.erp.approval.service.ApprovalBillTypes;
import java.util.*;
import java.util.regex.Pattern;

/** 仅识别明确开启并指定单人的命令。其他表达仍由对话工具处理。 */
record ApprovalCommand(String type, String person) {
    static final String TOOL = "setting_approval_assign";
    private static final String START = "(?:开启|打开|启用)";
    private static final String PREFIX = "(?:小楷[，,]?)?(?:请)?(?:帮我|给我)?";
    private static final Pattern PERSON = Pattern.compile(
            "(?:(?:把|将)?(?:审批人|审核人)(?:设置成|设置为|指定为|设为|设成|换成|改为|改成|是|为|[:：])|(?:由|交给|让))"
            + "[ 　]*([一-龥A-Za-z0-9_.·-]{1,40}?)(?:来)?(?:审批|审核)?$");

    static ApprovalCommand parse(String input, List<Map<String,Object>> history) {
        String text = clean(input);
        if (text.isEmpty() || text.length()>160 || text.matches(".*(不要|取消|关闭|停用|或者|并且|会签|多级|然后再|是否|如果|能否|怎么|如何|吗|么|？|[?]).*"))
            return null;
        var match = PERSON.matcher(text);
        if (!match.find()) return null;
        String person = match.group(1);
        if (person.matches(".*(和|以及|还有|同时|再把|并|分别|自己|本人|同事|主管|领导|谁).*")) return null;
        String before = text.substring(0,match.start()).replaceFirst("[，,。；;]?(?:并|然后|再)?$","");
        if (before.matches(PREFIX)) {
            if (history==null || !text.matches(".*(审批人|审核人|审批|审核).*")) return null;
            before = "";
            for (int j=history.size()-1;j>=0;j--) {
                var msg = history.get(j);
                if ("user".equals(msg.get("role"))) {
                    if (msg.get("content") instanceof String s) before = clean(s);
                    break;
                }
            }
        }
        if (before.isEmpty() || before.length()>80) return null;
        String request = before.strip().replaceFirst("^"+PREFIX,"");
        for (var entry : ApprovalBillTypes.LABELS.entrySet()) {
            String bill = Pattern.quote(entry.getValue());
            String approval = "(?:的)?(?:审批|审核)(?:流程|开关)?";
            if (request.matches(START+"(?:对|给)?"+bill+approval)
                    || request.matches("(?:对|为|给|把|将)?"+bill+START+approval)
                    || request.matches("(?:把|将)?"+bill+approval+START))
                return new ApprovalCommand(entry.getKey(),person);
        }
        return null;
    }

    private static String clean(String input) {
        return input==null ? "" : input.strip().replaceAll("[ 　]*([，,；;])[ 　]*","$1").replaceFirst("[。！!]$","");
    }
}
