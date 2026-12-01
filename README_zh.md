# C4ISR

面向 [Paseo](https://paseo.sh) 的 Agent 观测插件：在一台主机上看会话结果、时间线、用量与 Token、定时运行，以及可选的智能分析和每轮小结。

## 如何安装

```bash
paseo plugin add git:ip2a/c4isr
```

装完用 `paseo plugin ls` 确认 id 为 `c4isr` 且状态 `running`。

## 工作流说明

会话按工作流分列（`shared/workflow.ts` 的 `workflowLane`）：执行中、待我处理、暂存箱、归档。

- **待我处理**：需要你处理的会话——阻塞的提问、计划待批、审批、异常或额度停止，或有没看过的新回复。原地打转、可能卡住等二级原因照常显示。
- **一轮结束的结果**叫新回复（还没看）或有回复（已看过）；「打开/未查看」只是已读信号，不算工作流状态。
- **首页范围**：未处理（执行中或待我处理）/ 已处理（暂存及归档）；筛选里的「暂存箱」指工作流栏位，不再是结果回执。
- 排序里的「最近活动」按最后活动时间排。

## 许可

MIT。详见 [LICENSE](LICENSE) 与 [NOTICE](NOTICE)。

本项目参考并基于 [Agent Observatory（agent-observatory）](https://github.com/zhjiang22/paseo-plugins) 二次开发。感谢原作者与社区的贡献。
