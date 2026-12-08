// 轻量震动反馈；网页预览和不支持的设备上静默跳过
import {api,isAndroid} from './service';
// start=按下开始录音（中等）；tap=松手发送（轻）；tick=上滑越过/退回取消线（最轻的一下）
type Kind = 'tap' | 'start' | 'tick';
let mod: typeof import('@capacitor/haptics') | null = null;
const KEY = 'startide-haptics';
/** 震动反馈开关：没有这个键时按打开处理 */
export const hapticsOn = () => localStorage.getItem(KEY) !== 'off';
export function setHaptics(on: boolean) { localStorage.setItem(KEY, on ? 'on' : 'off'); if (on) buzz('tap', true); }
/** 全 App 的震动都走这里，关掉开关后一律不震（force 只给「刚打开开关」那一下用） */
export function buzz(kind: Kind = 'tap', force = false) {
  if (!isAndroid || (!force && !hapticsOn())) return;
  void (async () => {
    try {
      mod ??= await import('@capacitor/haptics');
      const {Haptics, ImpactStyle} = mod;
      if (kind === 'start') await Haptics.impact({style: ImpactStyle.Medium});
      else if (kind === 'tap') await Haptics.impact({style: ImpactStyle.Light});
      else await api.hapticTick();
    } catch { /* 没有震动马达或被系统关闭 */ }
  })();
}
