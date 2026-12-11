import { useCallback, useEffect, useState } from "react";
import {
  zineSoundEngine,
  type PlaySoundOptions,
  type ZineSoundEvent,
} from "./zineSoundEngine";

export interface UseZineSoundResult {
  isMuted: boolean;
  toggleMute: () => void;
  play: (event: ZineSoundEvent, opts?: PlaySoundOptions) => void;
  unlock: () => void;
}

export function useZineSound(): UseZineSoundResult {
  const [isMuted, setIsMuted] = useState<boolean>(() => zineSoundEngine.isMuted());

  useEffect(() => {
    setIsMuted(zineSoundEngine.isMuted());
    return zineSoundEngine.subscribe(setIsMuted);
  }, []);

  const toggleMute = useCallback(() => {
    zineSoundEngine.toggleMute();
  }, []);

  const play = useCallback((event: ZineSoundEvent, opts?: PlaySoundOptions) => {
    zineSoundEngine.play(event, opts);
  }, []);

  const unlock = useCallback(() => {
    zineSoundEngine.unlock();
  }, []);

  return {
    isMuted,
    toggleMute,
    play,
    unlock,
  };
}
