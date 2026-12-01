# C4ISR

A [Paseo](https://paseo.sh) agent observability plugin: view session results, timelines, usage and tokens, scheduled runs, plus optional smart analysis and turn summaries — from one host.

## Install

```bash
paseo plugin add git:ip2a/c4isr
```

After install, run `paseo plugin ls` and confirm id is `c4isr` with status `running`.

## Workflow terms

Sessions split into workflow lanes (`workflowLane` in `shared/workflow.ts`): Running, Needs me, Holding box, and Archive.

- **Needs me**: sessions that need you — blocking questions, plans awaiting approval, approvals, failures or quota stops, or a new reply you have not seen. Second-level reasons (looping, maybe stuck) show as before.
- **A finished turn's result** is a new reply (unseen) or replied (seen); opened/unviewed is only a read signal, not a workflow state.
- **Home scope**: Unprocessed (running or needs attention) / Processed (held and archived); the "Holding box" filter means workflow placement, not the result receipt.
- The "recent activity" sort orders by last activity.

## License

MIT. See [LICENSE](LICENSE) and [NOTICE](NOTICE).

This project is based on [Agent Observatory (agent-observatory)](https://github.com/zhjiang22/paseo-plugins). Thanks to the original authors and community for their contributions.
