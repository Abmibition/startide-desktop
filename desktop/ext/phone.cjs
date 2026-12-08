const { PhoneLink } = require('../phone/link.cjs');
const { definitions } = require('../phone/requests.cjs');

module.exports = {
  id: '__phone__',
  name: '手机',
  create(deps, options) {
    if (!deps.vault || !deps.data) return {};
    const link = new PhoneLink(deps, options);
    return {
      tools: () => link.online() ? definitions : link.pairedIds().length ? definitions.filter(d => d.name === 'phone_capture') : [],
      decision: name => definitions.some(d => d.name === name) ? 'allow' : 'deny',
      call: (name, args, ctx) => link.requests.call(name, args, ctx),
      note: () => '需要看现象才请手机拍摄。请人操作时合并步骤，说明位置、预期结果和通电或电机的安全提醒；收到做不了的原因后调整计划。',
      handlers: () => link.handlers(),
      close: () => link.queue(() => link.stop()),
      onEvent: (event, value) => link.onEvent(event, value),
    };
  },
};
