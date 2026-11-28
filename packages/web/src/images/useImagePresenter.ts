import { ImageRequestId } from "@shared/images";
import { Effect, Schema } from "effect";
import { useCallback, useMemo, useRef } from "react";
import { imageUrls, type ImageNumber } from "@shared/images";
import type { ViewState } from "@/consultation/connection";
import { ImagePresenter, type ImageResult } from "./presenter";

type UpdateState = (update: (state: ViewState) => ViewState) => void;
export function useImagePresenter(setState: UpdateState) {
  const pending = useRef<{
    id: ImageRequestId;
    complete: (status: ImageResult["status"]) => void;
  } | null>(null);
  const result = useCallback(
    (requestId: ImageRequestId, success: boolean) => {
      if (pending.current?.id !== requestId) return;
      const status = success ? "displayed" : "failed";
      setState((s) =>
        s.image?.requestId === requestId
          ? { ...s, image: { ...s.image, status } }
          : s,
      );
      pending.current.complete(status);
    },
    [setState],
  );
  const presenter = useMemo(
    (): typeof ImagePresenter.Service => ({
      show: (number: ImageNumber) =>
        Effect.callback<ImageResult>((resume) => {
          pending.current?.complete("superseded");
          if (number === 0) {
            setState((s) => ({ ...s, image: null }));
            resume(Effect.succeed({ status: "closed", image_number: 0 }));
            return;
          }
          const id = Schema.decodeUnknownSync(ImageRequestId)(crypto.randomUUID());
          pending.current = {
            id,
            complete: (status) => {
              if (pending.current?.id === id) pending.current = null;
              resume(Effect.succeed({ status, image_number: number }));
            },
          };
          setState((s) => ({
            ...s,
            image: {
              requestId: id,
              number,
              url: imageUrls[number - 1]!,
              status: "loading",
            },
          }));
          const timeout = setTimeout(() => result(id, false), 12_000);
          return Effect.sync(() => {
            clearTimeout(timeout);
            if (pending.current?.id === id) pending.current = null;
          });
        }),
    }),
    [result, setState],
  );
  return { presenter, result };
}
