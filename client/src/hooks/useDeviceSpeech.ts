import { useEffect, useSyncExternalStore } from 'react';
import { deviceSpeechStore, releaseDeviceModel, selectDeviceModel } from '../lib/deviceSpeech';

/** The on-device speech models' state (downloading, ready…), shared by every component. */
export function useDeviceSpeech() {
  return useSyncExternalStore(deviceSpeechStore.subscribe, deviceSpeechStore.get);
}

/**
 * Loads the on-device models the person picked (if already downloaded) and frees them when
 * they pick something else.
 */
export function useDeviceSpeechSync(listenModel: string | null, speak: boolean): void {
  useEffect(() => {
    if (listenModel) void selectDeviceModel('listen', listenModel);
    else void releaseDeviceModel('listen');
  }, [listenModel]);
  useEffect(() => {
    if (speak) void selectDeviceModel('speak', 'kokoro');
    else void releaseDeviceModel('speak');
  }, [speak]);
}
