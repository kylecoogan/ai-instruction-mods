# AI Instruction Mods

This marketplace holds optional Claude Code plugins for the [AI Instruction System](https://github.com/kylecoogan/ai-instruction-system). Each plugin has its own source directory so claude.ai can sync the skills package separately.

## Install usage-pace

[usage-pace](plugins/usage-pace) shows your 5-hour and weekly usage in the status line and warns when you are ahead of pace. Run `/pace` to check your usage.

If you installed the old copy locally, run `claude plugin uninstall usage-pace@instruction-library` first. For an account install, remove the old copy in **Customize > Plugins** on claude.ai.

```sh
claude plugin marketplace add kylecoogan/ai-instruction-mods
claude plugin install usage-pace@ai-instruction-mods
```

To preview the plugin from this checkout for one session, run `claude --plugin-dir ./plugins/usage-pace`.
