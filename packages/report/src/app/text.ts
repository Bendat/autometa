import { isTextMediaType } from "../model/text-type.js";
import type { Attachment } from "../model/types.js";

/**
 * The text of an attachment. A text-typed body written as base64 (`attach(buffer, "application/json")`)
 * is decoded as UTF-8; a binary one, or bytes that are not UTF-8, stay as they are for the image and
 * download handling.
 */
export const textOf = (attachment: Attachment): string => {
  if (!attachment.base64 || !isTextMediaType(attachment.mediaType)) {
    return attachment.body;
  }
  try {
    const binary = atob(attachment.body);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return attachment.body;
  }
};
