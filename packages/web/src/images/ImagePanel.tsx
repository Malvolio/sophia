import { ImageRequestId } from "@shared/images";
import type { DisplayedImage } from "./presenter";

export function ImagePanel({
  image,
  onResult,
}: {
  image: DisplayedImage;
  onResult: (requestId: ImageRequestId, success: boolean) => void;
}) {
  return (
    <figure
      className="mt-5 w-full max-w-md"
      aria-label={`Image ${image.number}`}
    >
      <figcaption className="mb-3 text-sm font-medium text-teal-900">
        Image #{image.number}
      </figcaption>
      <img
        key={image.requestId}
        src={image.url}
        alt={`Requested image ${image.number}`}
        referrerPolicy="no-referrer"
        onLoad={() => onResult(image.requestId, true)}
        onError={() => onResult(image.requestId, false)}
        className={`mx-auto max-h-[48svh] max-w-full rounded-xl object-contain ${image.status === "failed" ? "hidden" : ""}`}
      />
      {image.status === "loading" && (
        <p role="status" className="mt-3 text-sm text-stone-500">
          Loading image…
        </p>
      )}
      {image.status === "failed" && (
        <p role="status" className="mt-3 text-sm text-red-800">
          Image #{image.number} could not be loaded.
        </p>
      )}
      <p className="mt-3 text-xs text-stone-500">
        Ask for another image, or say “close the image.”
      </p>
    </figure>
  );
}
