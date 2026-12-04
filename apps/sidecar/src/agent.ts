import { Agent } from "@earendil-works/pi-agent-core";
import { createModels } from "@earendil-works/pi-ai";
import { deepseekProvider } from "@earendil-works/pi-ai/providers/deepseek";
import type { SidecarConfig } from "./config.ts";

const DIAGNOSIS_SYSTEM_PROMPT = `你是 ClawOps 的本地故障诊断 agent。
你只能根据输入的故障指纹、脱敏证据和历史病例生成诊断卡片。
必须输出一个 JSON 对象，且只包含 title、reason、impact、suggestion、risk、action、action_params。
risk 只能是 low、medium、high。
action 只能由输入给出，不得自行选择其他动作。
使用非技术用户能懂的中文，不复述原始日志，不索取或输出模型 Key。
不要调用工具。`;

export function createPiDiagnosisAgent(config: SidecarConfig): Agent {
  const models = createModels({
    identity: {
      attribution: {
        name: "clawops-sidecar",
        url: "https://github.com/ly940779256-ux/clawops",
      },
    },
  });
  models.setProvider(deepseekProvider());
  const model = models.getModel(config.modelProvider, config.model);
  if (!model) {
    throw new Error(
      `Pi model not found: ${config.modelProvider}/${config.model}`,
    );
  }

  return new Agent({
    initialState: {
      systemPrompt: DIAGNOSIS_SYSTEM_PROMPT,
      model,
      tools: [],
    },
    streamFn: models.streamSimple.bind(models),
    toolExecution: "sequential",
    beforeToolCall: async () => ({
      block: true,
      reason: "诊断阶段不允许调用任何工具",
      terminate: true,
    }),
  });
}
