const crypto = require('node:crypto');
const {approval, decision, dispatchDenial, forgetLegacy, scope} = require('../team/helpers.cjs');
const {normalizeTeam, modelKey} = require('../team/config.cjs');
const {toolProbe, probing} = require('../team/probe.cjs');

module.exports = {
  id:'__team__', name:'多模型协作',
  create(deps) {
    const probe = toolProbe(deps);
    // 部分硬件步骤直接发审批事件，电脑和手机都需要看到发起审批的子任务。
    const emit = deps.emit;
    if (emit) deps.emit = (name, value) => emit(name, name === 'toolApproval' ? approval(value) : value);
    return {
      chatsRemoved: ids => Promise.all(ids.map(id => forgetLegacy(deps.vault, id))),
      tools(context) {
        if (!normalizeTeam(context.ext?.team) || context.subagent) return [];
        return [{
          name:'agent_run', description:'向已选模型分派子任务。它在同一工作区独立执行，返回总结、改动文件和验证结果。',
          inputSchema:{type:'object', properties:{
            model:{type:'object', properties:{provider:{type:'string'}, model:{type:'string'}}, required:['provider','model'], additionalProperties:false},
            name:{type:'string', description:'让用户一眼能认出的任务名字'},
            task:{type:'string', description:'交代目标、必要背景、分工和验收方式'},
            files:{type:'array', items:{type:'string'}, description:'相关工作区文件，或本对话的图片附件编号、文件名。看图时省略此项可取最近一组图片。'},
          }, required:['model','name','task'], additionalProperties:false},
        }];
      },
      note(context) {
        const team = normalizeTeam(context.ext?.team);
        if (!team || context.subagent) return '';
        const models = [team.main, ...team.models].map(ref => {
          const caps = context.teamCaps?.get(modelKey(ref));
          if (!caps) return ref;
          return {...ref, 看图:caps.vision, 工具:caps.tools ?? '待确认', 推理:caps.reasoning, 上下文:caps.context};
        });
        return '你是主模型。按当前任务分派方式工作，用户明确指定的模型、分工和顺序优先。'+
          '分派时用 agent_run，每个子任务有独立历史，需写明背景、负责的文件和验收方式。独立的子任务可在同一轮并行分派，编辑范围应彼此分开。'+
          '可多次使用同一模型。整理和检索选便宜的模型，难题选推理强的模型，分析照片、截图和电路图选能看图的模型。核对结果后向用户汇总。'+
          '主模型和可用模型的接入及能力（第一项为主模型）'+JSON.stringify(models);
      },
      decision(name, args, context) {
        if (name === 'probe' && context[probing]) return 'allow';
        return name === 'agent_run' ? decision(args, context) : 'deny';
      },
      async call(name, args, ctx) {
        if (name === 'probe' && ctx.context[probing]) {
          ctx.context[probing].called = true;
          return {content:[{type:'text', text:'ok'}]};
        }
        if (name !== 'agent_run' || !ctx.dispatch) throw new Error('无效的子任务调用。');
        const denied = dispatchDenial(args, ctx.context);
        if (denied) throw new Error(denied);
        const text = await scope.run(ctx.dispatch, () => deps.getAi().runAgent(args, ctx, deps.vault));
        return {content:[{type:'text', text}]};
      },
      handlers() {
        return {
          'team.stopAgent': input => deps.getAi().mcp.teamAgents.stop(input),
          'team.presets': async () => {
            const stored = await deps.vault.read('teams', []);
            return {presets:stored.flatMap(({id, name, ...value}) => {
              const team = normalizeTeam(value);
              return team ? [{id, name, ...team}] : [];
            })};
          },
          'team.savePreset': input => deps.vault.update('teams', [], presets => {
            if (typeof input.name !== 'string' || !input.name.trim()) throw new Error('请填写方案名称。');
            const index = presets.findIndex(p => p.id === input.id);
            if (input.id && index < 0) throw new Error('协作方案已删除。');
            const preset = {id:input.id || crypto.randomUUID(), name:input.name.trim(), ...normalizeTeam(input, true)};
            if (index < 0) presets.push(preset); else presets[index] = preset;
            return {preset};
          }),
          'team.deletePreset': ({id}) => deps.vault.update('teams', [], presets => {
            const index = presets.findIndex(p => p.id === id);
            if (index >= 0) presets.splice(index, 1);
            return {};
          }),
          'team.probeTools':probe,
        };
      },
    };
  },
};
