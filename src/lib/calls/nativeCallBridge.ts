import { Capacitor, registerPlugin } from "@capacitor/core";

export interface NativeCallPermissions {
  camera: boolean;
  microphone: boolean;
}

export interface AcceptedNativeCall {
  call_id: string;
  conversation_id: string;
  video: boolean;
  caller_name?: string;
}

interface VeyraCallBridgePlugin {
  isAvailable(): Promise<{ available: boolean; foreground: boolean; nativeCallActive: boolean }>;
  checkPermissions(): Promise<NativeCallPermissions>;
  requestPermissions(options: { scope: "microphone" | "camera" | "both" }): Promise<NativeCallPermissions>;
  consumeAcceptedCall(): Promise<AcceptedNativeCall | null>;
  setOngoingCall(info: { call: { title: string; video: boolean } }): Promise<void>;
  clearOngoingCall(): Promise<void>;
  dismissNativeCall(): Promise<void>;
}

const bridge = registerPlugin<VeyraCallBridgePlugin>("VeyraCallBridge");

export function nativeCallBridgeSupported(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";
}

export async function nativeCallBridgeAvailable(): Promise<{ foreground: boolean; nativeCallActive: boolean } | null> {
  if (!nativeCallBridgeSupported()) return null;
  try {
    const info = await bridge.isAvailable();
    return { foreground: !!info.foreground, nativeCallActive: !!info.nativeCallActive };
  } catch {
    return null;
  }
}

export async function checkNativeCallPermissions(): Promise<NativeCallPermissions | null> {
  if (!nativeCallBridgeSupported()) return null;
  try {
    return await bridge.checkPermissions();
  } catch {
    return null;
  }
}

export type CallMediaScope = "microphone" | "camera" | "both";

export async function requestNativeCallPermissions(scope: CallMediaScope = "both"): Promise<NativeCallPermissions | null> {
  if (!nativeCallBridgeSupported()) return null;
  try {
    return await bridge.requestPermissions({ scope });
  } catch {
    return null;
  }
}

// Ensures the needed runtime permissions are granted on Android before
// WebRTC capture starts. Voice calls only request the microphone; video adds
// the camera. Returns null on non-Android.
export async function ensureCallMediaPermissions(scope: CallMediaScope = "both"): Promise<NativeCallPermissions | null> {
  const current = await checkNativeCallPermissions();
  if (!current) return null;
  const needMic = scope !== "camera";
  const needCam = scope !== "microphone";
  const micOk = !needMic || current.microphone;
  const camOk = !needCam || current.camera;
  if (micOk && camOk) return current;
  return requestNativeCallPermissions(scope);
}

export async function consumeAcceptedNativeCall(): Promise<AcceptedNativeCall | null> {
  if (!nativeCallBridgeSupported()) return null;
  try {
    return await bridge.consumeAcceptedCall();
  } catch {
    return null;
  }
}

export async function setNativeOngoingCall(title: string, video: boolean): Promise<void> {
  if (!nativeCallBridgeSupported()) return;
  try {
    await bridge.setOngoingCall({ call: { title, video } });
  } catch { void 0; }
}

export async function clearNativeOngoingCall(): Promise<void> {
  if (!nativeCallBridgeSupported()) return;
  try {
    await bridge.clearOngoingCall();
  } catch { void 0; }
}

export async function dismissNativeCallRing(): Promise<void> {
  if (!nativeCallBridgeSupported()) return;
  try {
    await bridge.dismissNativeCall();
  } catch { void 0; }
}
