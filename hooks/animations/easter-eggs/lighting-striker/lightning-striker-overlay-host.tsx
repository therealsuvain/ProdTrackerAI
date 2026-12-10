import React, {
  forwardRef,
  memo,
  useCallback,
  useImperativeHandle,
  useRef,
} from "react";

import {
  useLightningStrikerAnimation,
  type LightningStrikerAudioOptions,
  type LightningStrikerCanvasRef,
  type LightningStrikerStartOptions,
} from "./use-lightning-striker-animation";
import { LIGHTNING_STRIKER_TUNING } from "./lightning-config-nv1";
import { useDirectedLightningChain } from "./directed-lightning/directed-lightning-chain";

// const LIGHTNING_STRIKER_AUDIO_SOURCES: LightningStrikerAudioOptions = {
//   strike: require("@/assets/easter-eggs/lighting-strike/thunder-clap-512544.mp3"),
//   thunder: require("@/assets/easter-eggs/lighting-strike/thunder-rumble-321631.mp3"),
// };

// export type LightningStrikerOverlayHostHandle = {
//   start: (options?: LightningStrikerStartOptions) => Promise<boolean>;
//   cancel: () => void;
// };

// type LightningStrikerOverlayHostProps = {
//   canvasRef: LightningStrikerCanvasRef;
// };

// /**
//  * Keeps lightning/rain controller state local to this overlay component.
//  * GlobalSearchScreen can trigger/cancel the effect imperatively without
//  * re-rendering its entire search UI when strike/rain state changes.
//  *
//  * memo() also prevents unrelated GlobalSearchScreen updates from needlessly
//  * re-rendering this host while its stable canvas ref remains unchanged.
//  */
// export const LightningStrikerOverlayHost = memo(
//   forwardRef<
//     LightningStrikerOverlayHostHandle,
//     LightningStrikerOverlayHostProps
//   >(function LightningStrikerOverlayHost({ canvasRef }, ref) {
//     const controller = useLightningStrikerAnimation(
//       LIGHTNING_STRIKER_AUDIO_SOURCES,
//     );

//     useImperativeHandle(
//       ref,
//       () => ({
//         start: (options) => controller.start(canvasRef, options),
//         cancel: controller.cancel,
//       }),
//       [canvasRef, controller.start, controller.cancel],
//     );

//     return <>{controller.overlayLayer}</>;
//   }),
// );

const LIGHTNING_STRIKER_AUDIO_SOURCES: LightningStrikerAudioOptions = {
  strike: require("@/assets/easter-eggs/lighting-strike/thunder-clap-512544.mp3"),
  thunder: require("@/assets/easter-eggs/lighting-strike/thunder-rumble-321631.mp3"),
};

export type LightningStrikerHostStartOptions = Omit<
  LightningStrikerStartOptions,
  "specialEvent"
> & {
  specialEvent?: LightningStrikerStartOptions["specialEvent"] | "chainStrike";
};

export type LightningStrikerOverlayHostHandle = {
  start: (options?: LightningStrikerHostStartOptions) => Promise<boolean>;
  cancel: () => void;
};

type LightningStrikerOverlayHostProps = {
  canvasRef: LightningStrikerCanvasRef;
};

/**
 * Keeps both lightning controllers local to this overlay component. The
 * existing controller remains responsible for ordinary lightning, rain and
 * power-cut events. Only the rare chain-strike outcome is routed to the
 * separate directed sequence controller.
 */
export const LightningStrikerOverlayHost = memo(
  forwardRef<
    LightningStrikerOverlayHostHandle,
    LightningStrikerOverlayHostProps
  >(function LightningStrikerOverlayHost({ canvasRef }, ref) {
    const controller = useLightningStrikerAnimation(
      LIGHTNING_STRIKER_AUDIO_SOURCES,
    );
    const directedChain = useDirectedLightningChain(
      canvasRef,
      LIGHTNING_STRIKER_AUDIO_SOURCES,
    );
    const startRequestRef = useRef(0);

    const start = useCallback(
      async (options?: LightningStrikerHostStartOptions) => {
        // Never let a pending chain selection fall through into ordinary
        // lightning after the host has been cancelled or another chain starts.
        if (directedChain.isRunning()) return false;
        const requestId = ++startRequestRef.current;
        const specialEvent = options?.specialEvent;
        const chainConfig = LIGHTNING_STRIKER_TUNING.specialEvents.chainStrike;
        const forceChain = specialEvent === "chainStrike";
        const maySelectChain =
          specialEvent === undefined || specialEvent === "random";
        const selectChain =
          forceChain ||
          (maySelectChain &&
            chainConfig.enabled &&
            Math.random() < Math.max(0, Math.min(1, chainConfig.chance)));

        if (selectChain) {
          const started = await directedChain.start(
            "easter-egg:lightning_strike",
          );
          if (requestId !== startRequestRef.current) return false;
          if (started) {
            options?.onFinished?.();
            return true;
          }
          if (forceChain) {
            options?.onFinished?.();
            return false;
          }
        }

        // The chain event is intercepted above. The original lightning hook
        // receives only its existing event options and remains unchanged.
        return controller.start(
          canvasRef,
          options as LightningStrikerStartOptions | undefined,
        );
      },
      [
        canvasRef,
        controller.start,
        directedChain.start,
        directedChain.isRunning,
      ],
    );

    const cancel = useCallback(() => {
      startRequestRef.current += 1;
      controller.cancel();
      directedChain.cancel();
    }, [controller.cancel, directedChain.cancel]);

    useImperativeHandle(ref, () => ({ start, cancel }), [start, cancel]);

    return (
      <>
        {controller.overlayLayer}
        {directedChain.overlayLayer}
      </>
    );
  }),
);

LightningStrikerOverlayHost.displayName = "LightningStrikerOverlayHost";
