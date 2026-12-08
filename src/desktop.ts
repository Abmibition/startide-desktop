// 必须最先执行：?demo=1 时在这里装上模拟的电脑版宿主
import "./demoHost";
import type { StarTideBridge } from "./service";
import type { SpeechEvent } from "./speech";
export interface DesktopHost {
  platform: string;
  /** 浏览器演示里模拟的宿主（demoHost.ts） */
  demo?: boolean;
  appearance?: unknown;
  invoke<T = void>(method: string, input?: unknown): Promise<T>;
  listen(event: string, callback: (event: any) => void): () => void;
  pathForFile?(file: File): string;
}
declare global {
  interface Window {
    startideDesktop?: DesktopHost;
  }
}
export const desktop = window.startideDesktop;
export async function openExternal(url: string) {
  if (desktop) await desktop.invoke("desktop.openExternal", { url });
  else window.open(url, "_blank", "noopener,noreferrer");
}
export async function shareFile(uri: string, title: string) {
  if (desktop) {
    await desktop.invoke("desktop.shareFile", { uri });
    return;
  }
  const { Share } = await import("@capacitor/share");
  await Share.share({ files: [uri], dialogTitle: title });
}
export async function saveText(name: string, text: string, extension = ".md") {
  if (!desktop) throw new Error("请在桌面版中保存文件。");
  const { uri } = await desktop.invoke<{ uri: string }>("exportText", {
    name,
    text,
    extension,
  });
  return desktop.invoke<{ saved: boolean }>("desktop.saveFile", {
    uri,
    name: name + extension,
  });
}
type Recording = {
  id: string;
  cancelled: boolean;
  released: boolean;
  stream?: MediaStream;
  context?: AudioContext;
  node?: AudioWorkletNode;
  flushed?: () => void;
  resolve: (r: { text: string }) => void;
  reject: (error: Error) => void;
  chunks: Float32Array[];
  length: number;
};
export function desktopApi(): StarTideBridge {
  const host = desktop!;
  const speechListeners = new Set<(event: SpeechEvent) => void>();
  let recording: Recording | undefined;
  const speech = (event: SpeechEvent) =>
    speechListeners.forEach((listener) => listener(event));
  function closeMic(session: Recording) {
    session.node?.disconnect();
    session.node?.port.close();
    session.stream?.getTracks().forEach((track) => track.stop());
    void session.context?.close();
  }
  async function stop(id: string) {
    const session = recording;
    if (!session || session.id !== id || session.released) return;
    session.released = true;
    // 录音初始化尚未完成时，初始化路径会在获取设备后继续完成停止。
    if (!session.node) return;
    await finish(session);
  }
  async function finish(session: Recording) {
    if (recording !== session) return;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 300);
      session.flushed = () => {
        clearTimeout(timer);
        resolve();
      };
      session.node?.port.postMessage("flush");
    });
    if (session.cancelled || recording !== session) return;
    closeMic(session);
    speech({ id: session.id, state: "processing" });
    const samples = new Float32Array(session.length);
    let offset = 0;
    for (const part of session.chunks) {
      samples.set(part, offset);
      offset += part.length;
    }
    try {
      const result = await host.invoke<{ text: string }>(
        "desktop.decodeSpeech",
        { samples },
      );
      if (!session.cancelled) session.resolve(result);
    } catch (error) {
      if (!session.cancelled)
        session.reject(
          error instanceof Error ? error : new Error(String(error)),
        );
    } finally {
      if (recording === session) recording = undefined;
    }
  }
  async function recognize({ id }: { id: string }): Promise<{ text: string }> {
    if (recording) throw new Error("另一段录音正在处理中。");
    return new Promise((resolve, reject) => {
      const session: Recording = {
        id,
        cancelled: false,
        released: false,
        resolve,
        reject,
        chunks: [],
        length: 0,
      };
      recording = session;
      void (async () => {
        try {
          await host.invoke("prepareSpeech");
          if (session.cancelled) return;
          session.stream = await navigator.mediaDevices.getUserMedia({
            audio: {
              channelCount: 1,
              echoCancellation: true,
              noiseSuppression: true,
            },
            video: false,
          });
          if (session.cancelled) {
            closeMic(session);
            return;
          }
          session.context = new AudioContext({ sampleRate: 16000 });
          await session.context.audioWorklet.addModule("/recorder-worklet.js");
          if (session.cancelled) {
            closeMic(session);
            return;
          }
          session.node = new AudioWorkletNode(
            session.context,
            "startide-recorder",
            { processorOptions: { targetRate: 16000 } },
          );
          const source = session.context.createMediaStreamSource(
            session.stream,
          );
          source.connect(session.node);
          session.node.connect(session.context.destination);
          session.node.port.onmessage = (event) => {
            if (event.data?.flushed) {
              session.flushed?.();
              return;
            }
            if (session.cancelled || recording !== session) return;
            const chunk = event.data as Float32Array;
            const remaining = 16000 * 300 - session.length;
            const part = chunk.slice(0, remaining);
            session.chunks.push(part);
            session.length += part.length;
            let power = 0;
            for (const value of part) power += value * value;
            speech({
              id,
              state: "level",
              level: Math.min(
                1,
                Math.sqrt(power / Math.max(1, part.length)) * 5.5,
              ),
            });
            if (session.length >= 16000 * 300) {
              speech({ id, state: "limit" });
              void stop(id);
            }
          };
          await session.context.resume();
          speech({ id, state: "recording" });
          if (session.released) await finish(session);
        } catch (error) {
          closeMic(session);
          if (recording === session) recording = undefined;
          if (!session.cancelled)
            reject(error instanceof Error ? error : new Error(String(error)));
        }
      })();
    });
  }
  const custom = {
    addListener: async (event: string, listener: (event: any) => void) => {
      if (event === "speech") {
        speechListeners.add(listener);
        return {
          remove: async () => {
            speechListeners.delete(listener);
          },
        };
      }
      const remove = host.listen(event, listener);
      return { remove: async () => remove() };
    },
    recognize,
    stopRecognition: async ({ id }: { id: string }) => stop(id),
    cancelRecognition: async ({ id }: { id: string }) => {
      const session = recording;
      if (session?.id === id) {
        session.cancelled = true;
        closeMic(session);
        recording = undefined;
        session.reject(new Error("已取消语音输入"));
      }
    },
  };
  return new Proxy(custom, {
    get(target, key) {
      if (key in target) return target[key as keyof typeof target];
      return (input?: unknown) => host.invoke(String(key), input);
    },
  }) as unknown as StarTideBridge;
}
