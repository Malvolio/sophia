import { ImageRequestId } from "@shared/images";
import { Context, Effect } from "effect";
import type { ImageNumber } from "@shared/images";

export interface ImageResult {
  readonly status: "displayed" | "closed" | "failed" | "superseded";
  readonly image_number: ImageNumber;
}
export interface DisplayedImage {
  readonly requestId: ImageRequestId;
  readonly number: Exclude<ImageNumber, 0>;
  readonly url: string;
  readonly status: "loading" | "displayed" | "failed";
}
export class ImagePresenter extends Context.Service<ImagePresenter, {
  readonly show: (number: ImageNumber) => Effect.Effect<ImageResult>;
}>()("ImagePresenter") {}
