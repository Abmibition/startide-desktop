// 工具组 __media__（录屏与摄像头）—— 插槽占位，尚未实现。
// 设计：startide/设计/StarTide-互通-多模型协作-自动调试-设计.md 第一章 1.7.2「视频和声音的其他来源」
// 要做的：screen_record / camera_capture / audio_capture，以及视频逐帧分析；录制期间界面要有明显提示；
// 屏幕录制只在打开电脑操作的任务里提供，摄像头和录音只在本任务明确授权后提供。
// 接口约定见 desktop/extensions.cjs 顶部注释。未实现前 tools() 返回 []，对现有对话没有任何影响。
module.exports = {
  id: '__media__',
  name: '录屏与摄像头',
  create(deps) {
    return {
      tools(context) {
        return [];
      },
    };
  },
};
