import { Schema } from "effect";

export const ImageRequestId = Schema.String.check(Schema.isUUID()).pipe(Schema.brand("ImageRequestId"));
export type ImageRequestId = typeof ImageRequestId.Type;

export const imageUrls = [
  "https://images.unsplash.com/photo-1560087637-bf797bc7796a?w=900&auto=format&fit=crop&q=60&ixlib=rb-4.1.0&ixid=M3wxMjA3fDB8MHxzZWFyY2h8MjB8fHdvbWFufGVufDB8fDB8fHww",
  "https://plus.unsplash.com/premium_photo-1670071482073-fb719283af88?w=900&auto=format&fit=crop&q=60&ixlib=rb-4.1.0&ixid=M3wxMjA3fDB8MHxzZWFyY2h8MTd8fHdvbWFufGVufDB8fDB8fHww",
  "https://images.unsplash.com/photo-1627161683077-e34782c24d81?w=900&auto=format&fit=crop&q=60&ixlib=rb-4.1.0&ixid=M3wxMjA3fDB8MHxzZWFyY2h8MTh8fHdvbWFufGVufDB8fDB8fHww",
  "https://images.unsplash.com/photo-1589156191108-c762ff4b96ab?w=900&auto=format&fit=crop&q=60&ixlib=rb-4.1.0&ixid=M3wxMjA3fDB8MHxzZWFyY2h8MTV8fHdvbWFufGVufDB8fDB8fHww",
  "https://images.unsplash.com/photo-1544717305-2782549b5136?q=80&w=1287&auto=format&fit=crop&ixlib=rb-4.1.0&ixid=M3wxMjA3fDB8MHxwaG90by1wYWdlfHx8fGVufDB8fHx8fA%3D%3D",
] as const;
export const ImageNumber = Schema.Literals([0, 1, 2, 3, 4, 5]);
export const ShowImageArguments = Schema.Struct({ image_number: ImageNumber });
export type ImageNumber = typeof ImageNumber.Type;
export const showImageTool = {
  type: "function",
  name: "show_image",
  description: "Display one of the five supplied test images by number (1–5). Use 0 to close the displayed image. This does not analyze the image.",
  parameters: { ...Schema.toJsonSchemaDocument(ShowImageArguments).schema, additionalProperties: false },
  strict: true,
} as const;
