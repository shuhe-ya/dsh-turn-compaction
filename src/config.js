import Schema from '@deepseek-ai/schemastery';

/** Declarative configuration only; the profile's config editor owns persistence. */
export const Config = Schema.object({
  rules: Schema.array(Schema.object({
    provider: Schema.string().required()
      .description('供应商／线路标识：与 DSH 的 provider ID 完全一致，不是中转站网址或显示名称。'),
    model: Schema.string().default('*')
      .description('模型标识：填写精确 model ID；仅 * 表示该线路全部模型，不支持部分通配。'),
    enabled: Schema.boolean().default(false)
      .description('手动启用这条轮次规则；请依据中转站说明设置，插件不自动探测。'),
    triggerTurns: Schema.number().step(1).min(2).default(90)
      .description('达到多少次已提交模型回复后，在下一次模型请求前压缩；默认 90。'),
    retainTurns: Schema.number().step(1).min(0).default(6)
      .description('至少保留多少次近期模型回复；必须小于触发次数。工具配对可能需要多保留一些。'),
  })).default([]).description('线路规则：默认空列表，不干预任何线路。精确模型规则优先于同线路 * 规则。'),
}).description('按你指定的线路／模型启用轮次压缩，不修改原有模型连接或上下文压缩策略。');
